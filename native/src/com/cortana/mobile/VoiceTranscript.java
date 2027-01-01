package com.cortana.mobile;

import java.util.regex.Pattern;

/** Suppress complete non-speech ASR annotations, not ordinary utterances. */
public final class VoiceTranscript {
    private VoiceTranscript() {}
    private static final Pattern NOISE = Pattern.compile(
        "(?i)(?:\\s|[.,!?;:])*[\\[(]\\s*(?:background noise|noise|silence|music|applause|clicking|buzzing|breathing|coughing|laughter|inaudible|unintelligible|static|no speech)\\s*[\\])](?:\\s|[.,!?;:])*"
    );
    public static boolean isNoiseOnly(String text) {
        if (text == null || text.trim().isEmpty()) return false;
        java.util.regex.Matcher m = NOISE.matcher(text);
        int end = 0; boolean found = false;
        while (m.find()) {
            if (m.start() != end) return false;
            end = m.end(); found = true;
        }
        return found && end == text.length();
    }
}
