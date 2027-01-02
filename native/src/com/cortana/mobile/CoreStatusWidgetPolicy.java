package com.cortana.mobile;

/** Only the authenticated explicit readiness field can establish a ready Core. */
public final class CoreStatusWidgetPolicy {
    private CoreStatusWidgetPolicy() {}
    public static String classify(int httpCode, Object ready) { return classify(httpCode,ready,null); }
    public static String classify(int httpCode, Object ready, Object state) {
        if (httpCode == 401 || httpCode == 403) return "AUTH REQUIRED";
        if (httpCode != 200) return "UNKNOWN";
        if (Boolean.TRUE.equals(ready)) return "READY";
        if (Boolean.FALSE.equals(ready)) return "initializing".equals(state)||"warming".equals(state)?"INITIALIZING":"NOT READY";
        return "UNKNOWN";
    }
    public static boolean allowed(String s) {
        return "READY".equals(s) || "INITIALIZING".equals(s) || "OFFLINE".equals(s)
            || "NOT READY".equals(s) || "UNKNOWN".equals(s) || "AUTH REQUIRED".equals(s);
    }
    public static int color(String s) {
        if ("READY".equals(s)) return 0xff69f0d5;
        if ("INITIALIZING".equals(s)||"NOT READY".equals(s)) return 0xffffca55;
        if ("OFFLINE".equals(s) || "AUTH REQUIRED".equals(s)) return 0xffff7777;
        return 0xff9ac0d0;
    }
}
