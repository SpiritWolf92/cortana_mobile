package com.cortana.mobile;

import android.content.Context;
import com.k2fsa.sherpa.onnx.FeatureConfig;
import com.k2fsa.sherpa.onnx.OfflineModelConfig;
import com.k2fsa.sherpa.onnx.OfflineRecognizer;
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OfflineStream;
import com.k2fsa.sherpa.onnx.OfflineWhisperModelConfig;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;

/**
 * Lightweight, 100% on-device offline speech recognizer reusing the bundled Sherpa-ONNX AAR
 * (Whisper tiny.en int8 ONNX model in assets/asr/). Never sends microphone audio to the cloud.
 */
public class OfflineSttEngine {
    private static final String MODEL_DIR = "asr";
    private final Context context;
    private OfflineRecognizer recognizer;
    private static volatile OfflineSttEngine shared;
    private volatile String warmStatus = "idle";
    private final Object warmLock = new Object();

    // Application-process ownership: one recognizer serializes widget and in-app
    // decoding. Warmup only initializes existing model assets, never opens a mic.
    public static synchronized OfflineSttEngine shared(Context context) {
        if (shared == null) shared = new OfflineSttEngine(context);
        return shared;
    }

    public static String peekWarmStatus() { OfflineSttEngine current=shared; return current==null?"idle":current.getWarmStatus(); }

    private void reportWarmStatus(String status) {
        if(status.equals(warmStatus))return;
        warmStatus=status;
        if(this==shared)try { CoreStatusWidget.refreshLocalState(context); } catch(Throwable ignored) {}
    }

    public void warmAsync() {
        synchronized (this.warmLock) {
        if ("ready".equals(warmStatus) || "warming".equals(warmStatus)) return;
        reportWarmStatus("warming");
        try {
            new Thread(() -> {
                reportWarmStatus(ensureInitialized() ? "ready" : "unavailable");
            }, "CortanaTerminalWarm").start();
        } catch (Throwable ignored) { reportWarmStatus("unavailable"); }
        }
    }

    public String getWarmStatus() { return warmStatus; }

    public OfflineSttEngine(Context context) {
        this.context = context.getApplicationContext();
    }

    private synchronized boolean ensureInitialized() {
        if (recognizer != null) { reportWarmStatus("ready"); return true; }
        try {
            OfflineWhisperModelConfig whisper = new OfflineWhisperModelConfig();
            whisper.setEncoder(MODEL_DIR + "/encoder.int8.onnx");
            whisper.setDecoder(MODEL_DIR + "/decoder.int8.onnx");
            whisper.setLanguage("en");
            whisper.setTask("transcribe");

            OfflineModelConfig modelConfig = new OfflineModelConfig();
            modelConfig.setWhisper(whisper);
            modelConfig.setTokens(MODEL_DIR + "/tokens.txt");
            modelConfig.setNumThreads(2);
            modelConfig.setDebug(false);
            modelConfig.setProvider("cpu");

            OfflineRecognizerConfig config = new OfflineRecognizerConfig();
            config.setFeatConfig(new FeatureConfig(16000, 80, 0.0f));
            config.setModelConfig(modelConfig);

            recognizer = new OfflineRecognizer(context.getAssets(), config);
            reportWarmStatus("ready");
            return true;
        } catch (Throwable t) {
            recognizer = null;
            reportWarmStatus("unavailable");
            return false;
        }
    }

    public synchronized String transcribeWav(byte[] wav) {
        if (wav == null || wav.length <= 44) return "";
        if (!ensureInitialized()) return "";

        int rate = 16000;
        int dataOffset = 44;
        int dataLen = wav.length - 44;
        int pos = 12;
        while (pos + 8 <= wav.length) {
            String id = new String(wav, pos, 4, StandardCharsets.US_ASCII);
            int size = ByteBuffer.wrap(wav, pos + 4, 4).order(ByteOrder.LITTLE_ENDIAN).getInt();
            if ("fmt ".equals(id) && pos + 24 <= wav.length) {
                rate = ByteBuffer.wrap(wav, pos + 12, 4).order(ByteOrder.LITTLE_ENDIAN).getInt();
            } else if ("data".equals(id)) {
                dataOffset = pos + 8;
                dataLen = Math.min(size, wav.length - dataOffset);
                break;
            }
            pos += 8 + size + (size & 1);
        }
        int numSamples = dataLen / 2;
        if (numSamples <= 0) return "";
        float[] samples = new float[numSamples];
        ByteBuffer bb = ByteBuffer.wrap(wav, dataOffset, dataLen).order(ByteOrder.LITTLE_ENDIAN);
        for (int i = 0; i < numSamples; i++) {
            samples[i] = bb.getShort() / 32768.0f;
        }

        OfflineStream stream = null;
        try {
            stream = recognizer.createStream();
            stream.acceptWaveform(samples, rate);
            recognizer.decode(stream);
            String text = recognizer.getResult(stream).getText();
            return text == null ? "" : text.trim();
        } catch (Throwable t) {
            return "";
        } finally {
            if (stream != null) {
                try { stream.release(); } catch (Exception ignored) {}
            }
        }
    }

    public synchronized void release() {
        reportWarmStatus("idle");
        if (recognizer != null) {
            try { recognizer.release(); } catch (Exception ignored) {}
            recognizer = null;
        }
    }
}
