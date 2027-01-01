package com.cortana.mobile;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
/** Strict video or playlist share links only; strips tracking and rejects arbitrary hosts/paths. */
public final class YouTubeLink {
    private static final Pattern SHORT=Pattern.compile("^https://youtu\\.be/([A-Za-z0-9_-]{11})(?:[?#][^\\s]*)?$");
    private static final Pattern WATCH=Pattern.compile("^https://(?:www\\.|m\\.)?youtube\\.com/watch\\?(?:[^#\\s]*&)?v=([A-Za-z0-9_-]{11})(?:[&#][^\\s]*)?$");
    private static final Pattern PLAYLIST=Pattern.compile("^https://(?:www\\.|m\\.)?youtube\\.com/playlist\\?list=([A-Za-z0-9_-]{10,100})(?:[&#][^\\s]*)?$");
    public static String normalize(String input){
        if(input==null)return "";String s=input.trim();Matcher m=SHORT.matcher(s);
        if(m.matches())return "https://www.youtube.com/watch?v="+m.group(1);
        m=WATCH.matcher(s);if(m.matches())return "https://www.youtube.com/watch?v="+m.group(1);
        m=PLAYLIST.matcher(s);return m.matches()?"https://www.youtube.com/playlist?list="+m.group(1):"";
    }
}
