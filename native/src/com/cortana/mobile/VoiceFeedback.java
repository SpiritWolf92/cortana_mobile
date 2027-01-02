package com.cortana.mobile;

/** Process-local display telemetry only. Never stores text, recordings or credentials. */
public final class VoiceFeedback {
    private static String state = "idle";
    private static double level = 0;
    private static String route = "none";
    private static int httpCode = 0;
    private static long measuredAt = 0;
    private VoiceFeedback() {}
    public static synchronized void state(String mode) {
        state = mode.equals("listen") ? "listening" : mode.equals("think") ? "thinking" :
                mode.equals("speak") ? "speaking" : "idle";
        level = 0;
        measuredAt = 0;
    }
    public static synchronized void peak(String expected, int peak) {
        if (!state.equals(expected)) return;
        level = Math.max(0, Math.min(1, peak / 32768.0));
        measuredAt = System.nanoTime();
    }
    public static int pcmPeak(byte[] bytes, int offset, int length) {
        int peak = 0;
        int end = Math.min(bytes.length, offset + length);
        for (int i = Math.max(0, offset); i + 1 < end; i += 2)
            peak = Math.max(peak, Math.abs((int)(short)((bytes[i] & 255) | (bytes[i+1] << 8))));
        return peak;
    }
    /** Code-only route stages; no URL, tokens, speech or user data. */
    public static synchronized void route(String stage, int code) {
        route = stage.replaceAll("[^a-z_]", "");
        httpCode = code;
    }
    public static synchronized String json() {
        double fresh = measuredAt != 0 && System.nanoTime() - measuredAt < 250000000L ? level : 0;
        return "{\"state\":\"" + state + "\",\"level\":" + fresh + ",\"route\":\"" + route + "\",\"httpCode\":" + httpCode + "}";
    }
}
