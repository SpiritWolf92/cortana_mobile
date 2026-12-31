package com.cortana.mobile;

import android.content.Context;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import java.util.Locale;
import java.util.Set;

/**
 * Offline-only local confirmation feedback (uses Android TTS ONLY if an offline local voice
 * is installed; otherwise plays a crisp audible cue tone). Never triggers cloud TTS.
 */
public class OfflineFeedback {
    private final Context context;
    private TextToSpeech tts;
    private volatile boolean ttsReady = false;
    private volatile boolean hasOfflineVoice = false;

    public OfflineFeedback(Context context) {
        this.context = context.getApplicationContext();
        initOfflineTts();
    }

    private void initOfflineTts() {
        try {
            tts = new TextToSpeech(context, status -> {
                if (status != TextToSpeech.SUCCESS || tts == null) {
                    ttsReady = false;
                    return;
                }
                int lang = tts.setLanguage(Locale.US);
                if (lang == TextToSpeech.LANG_MISSING_DATA || lang == TextToSpeech.LANG_NOT_SUPPORTED) {
                    hasOfflineVoice = false;
                    ttsReady = false;
                    return;
                }
                // Pick strictly non-network voice only
                boolean foundLocal = false;
                Set<Voice> voices = tts.getVoices();
                if (voices != null) {
                    for (Voice v : voices) {
                        if (v != null && Locale.US.getLanguage().equals(v.getLocale().getLanguage())
                                && !v.isNetworkConnectionRequired()) {
                            tts.setVoice(v);
                            foundLocal = true;
                            break;
                        }
                    }
                }
                hasOfflineVoice = foundLocal;
                ttsReady = foundLocal;
            });
        } catch (Throwable t) {
            tts = null;
            ttsReady = false;
            hasOfflineVoice = false;
        }
    }

    public void confirm(String message, boolean success) {
        confirm(message, success, true, true);
    }

    public void confirm(String message, boolean success, boolean playChime, boolean speakText) {
        if (playChime) {
            playCue(success);
        }
        if (speakText && ttsReady && hasOfflineVoice && tts != null && message != null && !message.trim().isEmpty()) {
            try {
                tts.speak(message.trim(), TextToSpeech.QUEUE_FLUSH, null, "cortana_offline_fb");
            } catch (Exception ignored) {}
        }
    }

    public static void playCue(boolean success) {
        try {
            ToneGenerator tg = new ToneGenerator(AudioManager.STREAM_NOTIFICATION, 60);
            tg.startTone(success ? ToneGenerator.TONE_PROP_ACK : ToneGenerator.TONE_PROP_NACK, success ? 120 : 180);
            new Thread(() -> {
                try { Thread.sleep(240); } catch (InterruptedException ignored) {}
                try { tg.release(); } catch (Exception ignored) {}
            }, "CortanaOfflineCue").start();
        } catch (Exception ignored) {}
    }

    public void release() {
        if (tts != null) {
            try { tts.stop(); } catch (Exception ignored) {}
            try { tts.shutdown(); } catch (Exception ignored) {}
            tts = null;
        }
        ttsReady = false;
    }
}
