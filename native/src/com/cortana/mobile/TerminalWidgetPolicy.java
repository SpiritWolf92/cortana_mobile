package com.cortana.mobile;

/** Readiness and conservative text sizing for the transparent native terminal. */
public final class TerminalWidgetPolicy {
    private TerminalWidgetPolicy() {}
    public static String localLabel(boolean fastPath,String warm,boolean micGranted,boolean muted) {
        if(!fastPath)return "LOCAL: SERVER FIRST";
        if(muted)return "LOCAL: MUTED";
        if(!micGranted)return "LOCAL: TEXT ONLY";
        if("ready".equals(warm))return "LOCAL: READY";
        if("warming".equals(warm))return "LOCAL: WARMING";
        if("unavailable".equals(warm))return "LOCAL: TEXT ONLY";
        return "LOCAL: NOT WARMED";
    }
    public static String coreLabel(String state) {
        if("READY".equals(state)||"INITIALIZING".equals(state)||"NOT READY".equals(state))return "CORE: CONNECTED";
        return "CORE: "+state;
    }
    /** Scale all lines together within host dimensions; host may still impose clipping. */
    public static float scale(int widthDp,int heightDp,float fontScale) {
        float w=widthDp>0?widthDp:180, h=heightDp>0?heightDp:110;
        float fs=Math.max(1f,fontScale);
        return Math.max(.30f,Math.min(1.35f,Math.min(w/(180f*fs),h/(112f*fs))));
    }
}
