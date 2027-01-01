package com.cortana.mobile;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.media.ToneGenerator;
import androidx.core.content.ContextCompat;
import com.k2fsa.sherpa.onnx.FeatureConfig;
import com.k2fsa.sherpa.onnx.KeywordSpotter;
import com.k2fsa.sherpa.onnx.KeywordSpotterConfig;
import com.k2fsa.sherpa.onnx.OnlineModelConfig;
import com.k2fsa.sherpa.onnx.OnlineStream;
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Real on-device "Hey Cortana" keyword spotter powered by Sherpa-ONNX KWS
 * (streaming GigaSpeech zipformer int8 ONNX model bundled in assets/kws/).
 * Zero cloud microphone streaming, zero placeholder RMS detector.
 */
public class WakeWordDetector {
    public interface Callback {
        void onWakeWordDetected(String phrase);
        void onStatusChanged(String status);
    }

    private static final int SAMPLE_RATE = 16000;
    private static final int CHUNK_SAMPLES = 1600; // 100 ms
    private static final long ECHO_COOLDOWN_MS = 700L;
    private static final String MODEL_DIR = "kws";

    private final Context context;
    private final Callback callback;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private final AtomicBoolean paused = new AtomicBoolean(false);
    private final AtomicBoolean muted = new AtomicBoolean(false);
    private volatile long suppressUntilMs = 0L;
    private volatile String lastStatus = "stopped";
    private volatile String lastError = "";
    private Thread thread;
    private volatile AudioRecord activeRecorder;
    private KeywordSpotter spotter;

    public WakeWordDetector(Context context, Callback callback) {
        this.context = context.getApplicationContext();
        this.callback = callback;
    }

    public boolean isRunning() {
        return running.get();
    }

    public String getStatus() {
        return lastStatus;
    }

    public String getLastError() {
        return lastError;
    }

    public void setMuted(boolean isMuted) {
        muted.set(isMuted);
        updateStatus(isMuted ? "muted" : (running.get() ? (paused.get() ? "paused" : "starting") : "stopped"));
    }

    public void setPausedForTurn(boolean isPaused) {
        paused.set(isPaused);
        if (!isPaused) {
            suppressUntilMs = System.currentTimeMillis() + ECHO_COOLDOWN_MS;
        }
        updateStatus(muted.get() ? "muted" : (running.get() ? (isPaused ? "paused" : "starting") : "stopped"));
    }

    public void suppressAfterPlayback() {
        suppressUntilMs = System.currentTimeMillis() + ECHO_COOLDOWN_MS;
    }

    public synchronized boolean start() {
        if (running.get() && thread != null && thread.isAlive()) return true;
        if (thread != null && thread.isAlive()) return false;
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            lastError = "Microphone permission required";
            updateStatus("mic_denied");
            return false;
        }
        if (spotter == null) {
            if (!initSpotter()) {
                if (lastError == null || lastError.isEmpty()) {
                    lastError = "Wake-word model failed to initialize";
                }
                updateStatus("model_unavailable");
                return false;
            }
        }
        lastError = "";
        running.set(true);
        updateStatus(muted.get() ? "muted" : "starting");
        thread = new Thread(this::loop, "CortanaWakeWord");
        thread.setPriority(Thread.NORM_PRIORITY);
        thread.start();
        return true;
    }

    public synchronized void stop() {
        running.set(false);
        if (thread != null) {
            thread.interrupt();
            AudioRecord ar=activeRecorder;
            if(ar!=null){try{ar.stop();}catch(Exception ignored){}}
            if(thread!=Thread.currentThread())try{thread.join(800);}catch(InterruptedException e){Thread.currentThread().interrupt();}
            if(!thread.isAlive())thread=null;
        }
        updateStatus("stopped");
    }

    public synchronized void release() {
        stop();
        if (spotter != null && (thread==null || !thread.isAlive())) {
            try { spotter.release(); } catch (Exception ignored) {}
            spotter = null;
        }
    }

    private boolean initSpotter() {
        try {
            validateKeywordAssets();
            OnlineTransducerModelConfig transducer = new OnlineTransducerModelConfig();
            transducer.setEncoder(MODEL_DIR + "/encoder.int8.onnx");
            transducer.setDecoder(MODEL_DIR + "/decoder.int8.onnx");
            transducer.setJoiner(MODEL_DIR + "/joiner.int8.onnx");
            OnlineModelConfig modelConfig = new OnlineModelConfig();
            modelConfig.setTransducer(transducer);
            modelConfig.setTokens(MODEL_DIR + "/tokens.txt");
            modelConfig.setNumThreads(1);
            modelConfig.setDebug(false);
            modelConfig.setProvider("cpu");

            FeatureConfig featConfig = new FeatureConfig(SAMPLE_RATE, 80, 0.0f);

            KeywordSpotterConfig config = new KeywordSpotterConfig();
            config.setFeatConfig(featConfig);
            config.setModelConfig(modelConfig);
            config.setMaxActivePaths(4);
            config.setKeywordsFile(MODEL_DIR + "/keywords.txt");
            config.setKeywordsScore(1.5f);
            config.setKeywordsThreshold(0.20f);
            config.setNumTrailingBlanks(2);

            spotter = new KeywordSpotter(context.getAssets(), config);
            return true;
        } catch (Throwable t) {
            spotter = null;
            String msg = t.getMessage();
            lastError = t.getClass().getSimpleName() + (msg != null && !msg.isEmpty() ? ": " + msg : "");
            return false;
        }
    }

    private void validateKeywordAssets() throws java.io.IOException {
        java.util.Set<String> known = new java.util.HashSet<>();
        try (java.io.BufferedReader r = new java.io.BufferedReader(new java.io.InputStreamReader(
                context.getAssets().open(MODEL_DIR + "/tokens.txt"), java.nio.charset.StandardCharsets.UTF_8))) {
            String line;
            while ((line=r.readLine())!=null) {
                String[] pair=line.trim().split("\\s+");
                if(pair.length==2) known.add(pair[0]);
            }
        }
        try (java.io.BufferedReader r = new java.io.BufferedReader(new java.io.InputStreamReader(
                context.getAssets().open(MODEL_DIR + "/keywords.txt"), java.nio.charset.StandardCharsets.UTF_8))) {
            String line=r.readLine();
            if(line==null || r.readLine()!=null) throw new java.io.IOException("Invalid keyword count");
            String[] pieces=line.trim().split("\\s+");
            if(pieces.length<2 || !"@HEY_CORTANA".equals(pieces[pieces.length-1])) throw new java.io.IOException("Invalid keyword label");
            for(int i=0;i<pieces.length-1;i++) if(!known.contains(pieces[i]) || "<unk>".equals(pieces[i]))
                throw new java.io.IOException("Invalid keyword token");
        }
    }

    private void loop() {
        int minBuf = AudioRecord.getMinBufferSize(
            SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        );
        int bufSize = Math.max(minBuf, CHUNK_SAMPLES * 4);
        AudioRecord recorder = null;
        OnlineStream stream = null;
        short[] pcm = new short[CHUNK_SAMPLES];
        float[] samples = new float[CHUNK_SAMPLES];

        try {
            stream = spotter.createStream("");
            long lastDiagnostic=0;int readFailures=0;int quietChunks=0;long chunksDecoded=0;int initRetries=0;
            while (running.get() && !Thread.currentThread().isInterrupted()) {
                if (muted.get() || paused.get() || System.currentTimeMillis() < suppressUntilMs) {
                    if (recorder != null) {
                        try { recorder.stop(); } catch (Exception ignored) {}
                        try { recorder.release(); } catch (Exception ignored) {}
                        recorder = null;activeRecorder=null;
                        spotter.reset(stream);
                    }
                    try { Thread.sleep(150); } catch (InterruptedException e) { break; }
                    continue;
                }

                if (recorder == null) {
                    recorder = new AudioRecord(
                        MediaRecorder.AudioSource.VOICE_RECOGNITION,
                        SAMPLE_RATE,
                        AudioFormat.CHANNEL_IN_MONO,
                        AudioFormat.ENCODING_PCM_16BIT,
                        bufSize
                    );
                    if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
                        recorder.release();
                        recorder = null;
                        initRetries++;
                        updateStatus("mic_busy");
                        try { Thread.sleep(Math.min(2000L, 400L * initRetries)); } catch (InterruptedException e) { break; }
                        continue;
                    }
                    initRetries = 0;
                    readFailures = 0;
                    quietChunks = 0;
                    recorder.startRecording();
                    activeRecorder=recorder;
                    if(recorder.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING){
                        try{recorder.release();}catch(Exception ignored){}
                        recorder=null;activeRecorder=null;
                        updateStatus("mic_busy");
                        try { Thread.sleep(500); } catch (InterruptedException e) { break; }
                        continue;
                    }
                    lastError = "";
                    updateStatus("starting");
                }

                int read = recorder.read(pcm, 0, pcm.length);
                if (read <= 0) {
                    if(!running.get()||paused.get()||muted.get())continue;
                    if(++readFailures>=20){lastError="Microphone read failed ("+read+")";updateStatus("mic_busy");try{recorder.release();}catch(Exception ignored){}recorder=null;activeRecorder=null;readFailures=0;}
                    try { Thread.sleep(30); } catch (InterruptedException e) { break; }
                    continue;
                }
                readFailures=0;int peak=0;
                for (int i = 0; i < read; i++) {
                    samples[i] = pcm[i] / 32768.0f;
                    peak=Math.max(peak,Math.abs((int)pcm[i]));
                }
                quietChunks=peak<8?quietChunks+1:0;
                long now=android.os.SystemClock.elapsedRealtime();
                boolean silenced=false;
                if(android.os.Build.VERSION.SDK_INT>=29){
                    android.media.AudioRecordingConfiguration cfg=recorder.getActiveRecordingConfiguration();
                    silenced=cfg!=null&&cfg.isClientSilenced();
                }
                if(now-lastDiagnostic>1000){
                    lastDiagnostic=now;
                    int peakPct=Math.round(peak*100f/32768f);
                    String diag=silenced?"Android silenced microphone":quietChunks>=20?"No microphone signal":"Receiving audio · peak "+peakPct+"% · decoded "+chunksDecoded;
                    context.getSharedPreferences(WidgetBridge.PREFS_NAME,Context.MODE_PRIVATE).edit()
                        .putString("wake_input",diag).putLong("wake_input_time",now)
                        .putLong("wake_chunks_decoded",chunksDecoded)
                        .putInt("wake_last_peak_pct",peakPct).apply();
                    updateStatus(silenced?"mic_silenced":quietChunks>=20?"no_signal":"listening");
                }
                if(silenced)continue;
                float[] chunk = (read == samples.length) ? samples : java.util.Arrays.copyOf(samples, read);
                stream.acceptWaveform(chunk, SAMPLE_RATE);
                while (spotter.isReady(stream)) {
                    spotter.decode(stream);
                    chunksDecoded++;
                    String hit = spotter.getResult(stream).getKeyword();
                    if (hit != null && !hit.trim().isEmpty()) {
                        spotter.reset(stream);
                        if (!muted.get() && !paused.get() && System.currentTimeMillis() >= suppressUntilMs) {
                            paused.set(true);
                            // Release wake microphone BEFORE the command recorder starts.
                            if(recorder!=null){try{recorder.stop();}catch(Exception ignored){}try{recorder.release();}catch(Exception ignored){}recorder=null;activeRecorder=null;}
                            context.getSharedPreferences(WidgetBridge.PREFS_NAME,Context.MODE_PRIVATE).edit()
                                .putLong("wake_last_hit",System.currentTimeMillis()).apply();
                            updateStatus("triggered");
                            playActivationCue();
                            suppressUntilMs = System.currentTimeMillis() + ECHO_COOLDOWN_MS;
                            if (callback != null) callback.onWakeWordDetected(hit.trim());
                            break;
                        }
                    }
                }
            }
        } catch (Throwable t) {
            String msg = t.getMessage();
            lastError = t.getClass().getSimpleName() + (msg != null && !msg.isEmpty() ? ": " + msg : "");
            if(running.get())updateStatus("error");
        } finally {
            running.set(false);activeRecorder=null;
            if (recorder != null) {
                try { recorder.stop(); } catch (Exception ignored) {}
                try { recorder.release(); } catch (Exception ignored) {}
            }
            if (stream != null) {
                try { stream.release(); } catch (Exception ignored) {}
            }
        }
    }

    public static void playActivationCue() {
        try {
            ToneGenerator tg = new ToneGenerator(AudioManager.STREAM_NOTIFICATION, 55);
            tg.startTone(ToneGenerator.TONE_PROP_ACK, 120);
            new Thread(() -> {
                try { Thread.sleep(220); } catch (InterruptedException ignored) {}
                try { tg.release(); } catch (Exception ignored) {}
            }, "CortanaCueRelease").start();
        } catch (Exception ignored) {}
    }

    private void updateStatus(String s) {
        lastStatus = s;
        if (callback != null) callback.onStatusChanged(s);
    }
}
