package com.cortana.mobile;

/** Observed OS permission is not an app opt-in and never grants permission. */
public final class FullScreenAlarmPolicy {
    public static final String KEY_EVER_ALLOWED = "full_screen_alarm_observed_allowed";
    private FullScreenAlarmPolicy() {}
    public static boolean remember(boolean previouslyObserved, boolean managedByOs, boolean allowed) {
        return previouslyObserved || (managedByOs && allowed);
    }
    public static String status(boolean known, boolean allowed, boolean previouslyObserved) {
        if(!known) return "UNKNOWN";
        if(allowed) return "ALLOWED";
        return previouslyObserved ? "OS OFF · PREVIOUSLY ALLOWED" : "OS ACCESS OFF";
    }
}
