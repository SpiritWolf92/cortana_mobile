package com.cortana.mobile;
import java.util.regex.*;
/** Only Spotify playlist and track share links, with harmless query/fragment removed. */
public final class SpotifyLink {
    private static final Pattern URI=Pattern.compile("^spotify:(playlist|track):([A-Za-z0-9]{22})$");
    private static final Pattern HTTPS=Pattern.compile("^https://open\\.spotify\\.com/(playlist|track)/([A-Za-z0-9]{22})(?:[?#][^\\s]*)?$");
    public static String normalize(String input){
        if(input==null)return "";
        String s=input.trim();
        Matcher m=URI.matcher(s);if(m.matches())return s;
        m=HTTPS.matcher(s);return m.matches()?"spotify:"+m.group(1)+":"+m.group(2):"";
    }
}
