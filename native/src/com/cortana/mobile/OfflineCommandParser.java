package com.cortana.mobile;

import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONObject;

/**
 * Strict deterministic single-step parser for offline Android device commands.
 * Produces typed Protocol v1 action payloads matching ActionRouter's allowlist,
 * plus clarification prompts when a reminder lacks a time (never guesses).
 * Returns null for ambiguous, multi-step, unsupported, or general-brain requests.
 */
public class OfflineCommandParser {
    private static final Set<String> ALLOWED_APPS = new HashSet<>(
        Arrays.asList("clock", "calendar", "calculator", "settings", "music", "spotify")
    );

    private static final Map<String, Integer> NUMBER_WORDS = new HashMap<>();
    private static final Map<String, Integer> TENS_WORDS = new HashMap<>();
    static {
        NUMBER_WORDS.put("zero", 0);
        NUMBER_WORDS.put("one", 1);
        NUMBER_WORDS.put("a", 1);
        NUMBER_WORDS.put("an", 1);
        NUMBER_WORDS.put("two", 2);
        NUMBER_WORDS.put("three", 3);
        NUMBER_WORDS.put("four", 4);
        NUMBER_WORDS.put("five", 5);
        NUMBER_WORDS.put("six", 6);
        NUMBER_WORDS.put("seven", 7);
        NUMBER_WORDS.put("eight", 8);
        NUMBER_WORDS.put("nine", 9);
        NUMBER_WORDS.put("ten", 10);
        NUMBER_WORDS.put("eleven", 11);
        NUMBER_WORDS.put("twelve", 12);
        NUMBER_WORDS.put("thirteen", 13);
        NUMBER_WORDS.put("fourteen", 14);
        NUMBER_WORDS.put("fifteen", 15);
        NUMBER_WORDS.put("sixteen", 16);
        NUMBER_WORDS.put("seventeen", 17);
        NUMBER_WORDS.put("eighteen", 18);
        NUMBER_WORDS.put("nineteen", 19);
        TENS_WORDS.put("twenty", 20);
        TENS_WORDS.put("thirty", 30);
        TENS_WORDS.put("forty", 40);
        TENS_WORDS.put("fifty", 50);
        TENS_WORDS.put("sixty", 60);
        TENS_WORDS.put("seventy", 70);
        TENS_WORDS.put("eighty", 80);
        TENS_WORDS.put("ninety", 90);
    }

    private static final String DUR_NUM =
        "(?:\\d+|half\\s+(?:an?\\s+)?|quarter\\s+(?:of\\s+an?\\s+)?|a|an|"
        + "(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\\s-]+(?:one|two|three|four|five|six|seven|eight|nine))?|"
        + "zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)";

    private static final Pattern MULTI_STEP_RE = Pattern.compile("\\b(and then|then also|after that|and also)\\b");
    private static final Pattern TIMER_RE = Pattern.compile(
        "^set\\s+(?:a\\s+)?timer\\s+(?:for\\s+)?(" + DUR_NUM + ")\\s*(second|seconds|sec|secs|minute|minutes|min|mins|hour|hours|hr|hrs)(?:\\s+(?:for|called|named|to)\\s+(.+))?$"
    );
    // Accepts 13:10, 13-10, 13.10, 13 10, 1310, 630 pm, 11.39 AM, 7 o'clock pm.
    // Tightly scoped STT alias: "set [a/an] along" ONLY when structured as a valid alarm command with a valid time.
    private static final Pattern ALARM_RE = Pattern.compile(
        "^(?:set\\s+(?:an?\\s+)?(?:alarm|along)|alarm)\\s+(?:for|at)\\s*(?:(\\d{3,4})|(\\d{1,2})(?:\\s*[:.\\-\\s]\\s*(\\d{2}))?(?:\\s*(?:o['’]?clock))?)\\s*(am|pm|a\\.m\\.|p\\.m\\.)?$"
    );
    // Bare "alarm 08:00" without preposition
    private static final Pattern ALARM_SHORT_RE = Pattern.compile(
        "^alarm\\s+(?:(\\d{3,4})|(\\d{1,2})(?:\\s*[:.\\-\\s]\\s*(\\d{2}))?(?:\\s*(?:o['’]?clock))?)\\s*(am|pm|a\\.m\\.|p\\.m\\.)?$"
    );
    // Contextual reminder -> labeled timer ("Remind me in 30 minutes to check dinner", "Remind me in five minutes to say hello")
    private static final Pattern REMINDER_IN_RE = Pattern.compile(
        "^remind\\s+me\\s+in\\s+(" + DUR_NUM + ")\\s*(second|seconds|sec|secs|minute|minutes|min|mins|hour|hours|hr|hrs|day|days)\\s+to\\s+(.+)$"
    );
    // Contextual reminder -> labeled single alarm ("Remind me tomorrow at 08:00 to call Frank")
    private static final Pattern REMINDER_AT_RE = Pattern.compile(
        "^remind\\s+me\\s+(?:(today|tomorrow)\\s+)?at\\s*(?:(\\d{3,4})|(\\d{1,2})(?:\\s*[:.\\-\\s]\\s*(\\d{2}))?(?:\\s*(?:o['’]?clock))?)\\s*(am|pm|a\\.m\\.|p\\.m\\.)?(?:\\s+to\\s+(.+))?$"
    );
    // Missing-time reminder ("Remind me tomorrow", "Remind me tomorrow to call Frank") -> ask for time, never guess
    private static final Pattern REMINDER_NO_TIME_RE = Pattern.compile(
        "^remind\\s+me\\s+(tomorrow|today)(?:\\s+to\\s+(.+))?$"
    );
    private static final Pattern FLASHLIGHT_RE = Pattern.compile(
        "^(?:(?:turn|switch)\\s+(?:(?:the|my)\\s+)?flashlight\\s+(on|off)|(?:turn|switch)\\s+(on|off)\\s+(?:(?:the|my)\\s+)?flashlight)$"
    );
    private static final Pattern VOLUME_RE = Pattern.compile(
        "^set\\s+(?:the\\s+)?(?:media\\s+)?volume\\s+(?:to\\s+)?(\\d{1,3})\\s*(?:%|percent)?$"
    );
    private static final Pattern DND_RE = Pattern.compile(
        "^(?:turn\\s+(?:the\\s+)?do\\s+not\\s+disturb\\s+(on|off)|turn\\s+(on|off)\\s+(?:the\\s+)?do\\s+not\\s+disturb|turn\\s+dnd\\s+(on|off))$"
    );
    private static final Pattern APP_OPEN_RE = Pattern.compile("^open\\s+(?:the\\s+)?([a-z]+)(?:\\s+app)?$");

    public static class ParsedCommand {
        public final String action;
        public final JSONObject arguments;
        public final String confirmationText;
        String executionSpeech;
        String executionReply; // Local executor sets actual result, never inferred.

        public ParsedCommand(String action, JSONObject arguments, String confirmationText) {
            this.action = action;
            this.arguments = arguments;
            this.confirmationText = confirmationText;
        }
    }

    public static String formatClock(int hour, int minute, boolean is24Hour) {
        if (is24Hour) {
            return String.format(Locale.US, "%02d:%02d", hour, minute);
        }
        String ampm = hour >= 12 ? "PM" : "AM";
        int h12 = hour % 12;
        if (h12 == 0) h12 = 12;
        return String.format(Locale.US, "%d:%02d %s", h12, minute, ampm);
    }

    public static ParsedCommand parse(String rawTranscript) {
        return parse(rawTranscript, true);
    }

    public static ParsedCommand parse(String rawTranscript, boolean is24Hour) {
        if (rawTranscript == null) return null;
        String s = rawTranscript.toLowerCase(Locale.US)
            .replaceAll("[,;]", " ")
            .replaceAll("\\b([ap])\\.\\s*m\\.?(?=\\s|$|[!?])", "$1m")
            .replaceAll("[.,!?]+$", "")
            .replaceAll("\\s+", " ")
            .trim();
        if (s.isEmpty()) return null;

        // Strip optional polite prefix/suffix
        s = s.replaceAll("^please\\s+", "").replaceAll("\\s+please$", "").trim();
        if (s.isEmpty()) return null;

        // Reject chained / multi-step utterances
        if (MULTI_STEP_RE.matcher(s).find()) return null;

        try {
            // Only explicit device-local or UTC time requests. Never steal geographic queries.
            String q=s.replaceAll("^(?:can|could|would) you\\s+", "");
            String prefix="(?:what(?:'s| is) (?:the )?|tell me (?:the )?|give me (?:the )?)?";
            boolean utc=q.matches(prefix+"(?:current )?(?:utc|zulu|universal) time(?: now| right now)?")
                ||q.matches("(?:what time is it|what(?:'s| is) the time) (?:in )?(?:utc|zulu)(?: now| right now)?");
            boolean military=q.matches(prefix+"(?:current )?(?:military|24[ -]hour) time(?: now| right now)?")
                ||q.matches("(?:what time is it|what(?:'s| is) the time) in (?:military|24[ -]hour) (?:time|format)");
            boolean local=q.matches("(?:what time is it|what(?:'s| is) (?:the )?(?:current |local )?time|tell me (?:the )?(?:current |local )?time|give me (?:the )?(?:current |local )?time|current time|local time)(?: here| locally| right now| now)?");
            if(utc||military||local)return new ParsedCommand("time.local",new JSONObject().put("format",utc?"utc":military?"military":is24Hour?"24":"12"),"");
            String v="(?:(?:the|my) )?(?:(?:media|music|speaker) )?volume";
            if(q.matches("(?:(?:turn|bring|put|set) "+v+" up|(?:turn|bring|put) up "+v+"|(?:raise|increase) "+v+"|volume up|louder|make it louder)"))
                return new ParsedCommand("volume.adjust",new JSONObject().put("direction",1),"");
            if(q.matches("(?:(?:turn|bring|put|set) "+v+" down|(?:turn|bring|put) down "+v+"|(?:lower|decrease|reduce) "+v+"|volume down|quieter|make it quieter)"))
                return new ParsedCommand("volume.adjust",new JSONObject().put("direction",-1),"");
            if(q.matches("(?:mute(?: "+v+"| (?:the )?(?:audio|sound|media))?|silence "+v+")"))
                return new ParsedCommand("volume.mute",new JSONObject().put("muted",true),"");
            if(q.matches("unmute(?: "+v+"| (?:the )?(?:audio|sound|media))?"))
                return new ParsedCommand("volume.mute",new JSONObject().put("muted",false),"");
            if(q.matches("(?:what(?:'s| is) "+v+"|what is "+v+" set to|tell me "+v+"|current "+v+")"))
                return new ParsedCommand("volume.get",new JSONObject(),"");
            Matcher vs=Pattern.compile("^(?:set|change|adjust|turn) "+v+"(?: to)? (.+?)(?: ?(?:%|percent))?$").matcher(q);
            if(vs.matches()) {
                String raw=vs.group(1).trim();
                int pct=raw.matches("(?:one |a )?hundred")?100:parseSpokenOrDigitInt(raw);
                if(pct<0||pct>100)return raw.matches("-?\\d+")?new ParsedCommand("volume.invalid",new JSONObject(),""):null;
                return new ParsedCommand("volume.set",new JSONObject().put("percent",pct),"Media volume set to "+pct+" percent.");
            }
            // Strict local-only skip. Generic skip requests require a unique repeating alarm.
            Matcher skip=Pattern.compile("^skip\\s+(?:the\\s+|my\\s+)?(?:next\\s+)?alarm(?:\\s+(?:called|named|for|at)\\s+(.+))?$").matcher(s);
            Matcher named=Pattern.compile("^skip\\s+(?:the\\s+|my\\s+)?(?:next\\s+)?(.{1,80})\\s+alarm$").matcher(s);
            if(skip.matches()||named.matches()){
                String target=skip.matches()?skip.group(1):named.group(1);
                if(target==null)target="";
                JSONObject args=new JSONObject().put("target",target.trim());
                return new ParsedCommand("alarm.skip_next",args,"Skipped the next alarm occurrence.");
            }

            Matcher tm = TIMER_RE.matcher(s);
            if (tm.matches()) {
                int sec = parseDurationSeconds(tm.group(1), tm.group(2));
                if (sec < 1 || sec > 86400) return null;
                String label = tm.group(3) != null ? tm.group(3).trim() : "";
                if (label.length() > 80) label = label.substring(0, 80);
                JSONObject args = new JSONObject();
                args.put("seconds", sec);
                if (!label.isEmpty()) args.put("label", label);
                String durLabel = formatDurationPhrase(sec, tm.group(1), tm.group(2));
                String confirm = label.isEmpty()
                    ? "Timer set for " + durLabel + "."
                    : "Timer set for " + durLabel + ": " + label + ".";
                return new ParsedCommand("timer.set", args, confirm);
            }

            Matcher am = ALARM_RE.matcher(s);
            if (!am.matches()) am = ALARM_SHORT_RE.matcher(s);
            if (am.matches()) {
                int[] hm = parseTimeGroups(am.group(1), am.group(2), am.group(3), am.group(4));
                if (hm == null) return null;
                int hour = hm[0], minute = hm[1];
                JSONObject args = new JSONObject();
                args.put("hour", hour);
                args.put("minute", minute);
                return new ParsedCommand(
                    "alarm.set",
                    args,
                    "Alarm set for " + formatClock(hour, minute, is24Hour) + "."
                );
            }

            // Contextual reminder with relative duration -> labeled timer
            Matcher rm = REMINDER_IN_RE.matcher(s);
            if (rm.matches()) {
                int sec = parseDurationSeconds(rm.group(1), rm.group(2));
                String text = rm.group(3).trim();
                if (sec < 1 || sec > 604800 || text.isEmpty() || text.length() > 160) return null;
                if (sec <= 86400) {
                    JSONObject args = new JSONObject();
                    args.put("seconds", sec);
                    args.put("label", text);
                    String durLabel = formatDurationPhrase(sec, rm.group(1), rm.group(2));
                    return new ParsedCommand(
                        "timer.set",
                        args,
                        "Timer set for " + durLabel + " to " + text + "."
                    );
                }
                JSONObject args = new JSONObject();
                args.put("seconds", sec);
                args.put("text", text);
                return new ParsedCommand("reminder.set", args, "Reminder set: " + text);
            }

            // Contextual reminder with specific clock time -> labeled single alarm
            Matcher rat = REMINDER_AT_RE.matcher(s);
            if (rat.matches()) {
                String dayWord = rat.group(1);
                int[] hm = parseTimeGroups(rat.group(2), rat.group(3), rat.group(4), rat.group(5));
                if (hm == null) return null;
                int hour = hm[0], minute = hm[1];
                String label = rat.group(6) != null ? rat.group(6).trim() : "";
                if (label.length() > 80) label = label.substring(0, 80);
                int dayOffset = "tomorrow".equals(dayWord) ? 1 : 0;
                JSONObject args = new JSONObject();
                args.put("hour", hour);
                args.put("minute", minute);
                args.put("dayOffset", dayOffset);
                if (!label.isEmpty()) args.put("label", label);
                String dayText = dayOffset == 1 ? " tomorrow" : "";
                String confirm = label.isEmpty()
                    ? "Reminder alarm set for " + formatClock(hour, minute, is24Hour) + dayText + "."
                    : "Reminder alarm set for " + formatClock(hour, minute, is24Hour) + dayText + " to " + label + ".";
                return new ParsedCommand("alarm.set", args, confirm);
            }

            // Missing-time reminder -> ask for time, NEVER guess
            Matcher rnt = REMINDER_NO_TIME_RE.matcher(s);
            if (rnt.matches()) {
                String dayWord = rnt.group(1);
                String text = rnt.group(2) != null ? rnt.group(2).trim() : "";
                JSONObject args = new JSONObject();
                args.put("day", dayWord);
                if (!text.isEmpty()) args.put("label", text);
                String prompt = text.isEmpty()
                    ? "What time " + dayWord + " should I remind you?"
                    : "What time " + dayWord + " should I remind you to " + text + "?";
                return new ParsedCommand("reminder.ask_time", args, prompt);
            }

            Matcher fm = FLASHLIGHT_RE.matcher(s);
            if (fm.matches()) {
                String state = fm.group(1) != null ? fm.group(1) : fm.group(2);
                boolean enabled = "on".equals(state);
                JSONObject args = new JSONObject();
                args.put("enabled", enabled);
                return new ParsedCommand("flashlight.set", args, "Flashlight turned " + (enabled ? "on." : "off."));
            }

            Matcher vm = VOLUME_RE.matcher(s);
            if (vm.matches()) {
                int pct = Integer.parseInt(vm.group(1));
                if (pct < 0 || pct > 100) return null;
                JSONObject args = new JSONObject();
                args.put("percent", pct);
                return new ParsedCommand("volume.set", args, "Media volume set to " + pct + " percent.");
            }

            Matcher dm = DND_RE.matcher(s);
            if (dm.matches()) {
                String state = dm.group(1) != null ? dm.group(1) : (dm.group(2) != null ? dm.group(2) : dm.group(3));
                boolean enabled = "on".equals(state);
                JSONObject args = new JSONObject();
                args.put("enabled", enabled);
                return new ParsedCommand("dnd.set", args, "Do not disturb turned " + (enabled ? "on." : "off."));
            }

            Matcher op = APP_OPEN_RE.matcher(s);
            if (op.matches()) {
                String app = op.group(1);
                if (!ALLOWED_APPS.contains(app)) return null;
                JSONObject args = new JSONObject();
                args.put("app", app);
                return new ParsedCommand("app.open", args, "Opening " + app + ".");
            }
        } catch (Exception ignored) {
            return null;
        }
        return null;
    }

    public static String localSpeechMessage(ParsedCommand cmd,String status){
        return cmd.executionSpeech!=null?cmd.executionSpeech:localResultMessage(cmd,status);
    }

    public static String localResultMessage(ParsedCommand cmd,String status){
        if(cmd.executionReply!=null)return cmd.executionReply;
        if("succeeded".equals(status))return cmd.confirmationText;
        if("alarm.skip_next".equals(cmd.action)){
            if("clarify".equals(status))return "Which repeating alarm should I skip? Say its exact label or time.";
            if("not_found".equals(status))return "No matching enabled repeating alarm was found.";
            if("already_skipped".equals(status))return "That alarm's next occurrence is already skipped.";
        }
        if("denied".equals(status)&&"timer.set".equals(cmd.action))return "Allow exact alarms and notifications in Settings first.";
        if("denied".equals(status))return "Permission denied for "+cmd.action+" on this phone.";
        return "Couldn't run "+cmd.action+" locally ("+status+").";
    }

    private static int parseDurationSeconds(String rawNum, String unit) {
        if (rawNum == null || unit == null) return -1;
        String n = rawNum.trim().toLowerCase(Locale.US);
        int mult = unitMultiplier(unit);
        if (n.startsWith("half")) {
            if (mult < 60) return -1;
            return mult / 2;
        }
        if (n.startsWith("quarter")) {
            if (mult < 60) return -1;
            return mult / 4;
        }
        int val = parseSpokenOrDigitInt(n);
        if (val < 1) return -1;
        return val > Integer.MAX_VALUE / mult ? -1 : val * mult;
    }

    private static int parseSpokenOrDigitInt(String raw) {
        if (raw == null) return -1;
        String n = raw.trim().toLowerCase(Locale.US);
        if (n.matches("\\d+")) {
            try { return Integer.parseInt(n); } catch (NumberFormatException e) { return -1; }
        }
        if (NUMBER_WORDS.containsKey(n)) return NUMBER_WORDS.get(n);
        if (TENS_WORDS.containsKey(n)) return TENS_WORDS.get(n);
        String[] parts = n.split("[\\s-]+");
        if (parts.length == 2 && TENS_WORDS.containsKey(parts[0]) && NUMBER_WORDS.containsKey(parts[1])) {
            int ones = NUMBER_WORDS.get(parts[1]);
            if (ones >= 1 && ones <= 9) return TENS_WORDS.get(parts[0]) + ones;
        }
        return -1;
    }

    private static String formatDurationPhrase(int totalSeconds, String rawNum, String unit) {
        String n = rawNum != null ? rawNum.trim().toLowerCase(Locale.US) : "";
        if (n.startsWith("half") || n.startsWith("quarter")) {
            if (totalSeconds >= 3600 && totalSeconds % 3600 == 0) {
                int h = totalSeconds / 3600;
                return h + (h == 1 ? " hour" : " hours");
            }
            if (totalSeconds >= 60 && totalSeconds % 60 == 0) {
                int m = totalSeconds / 60;
                return m + (m == 1 ? " minute" : " minutes");
            }
            return totalSeconds + " seconds";
        }
        int val = parseSpokenOrDigitInt(n);
        return (val > 0 ? String.valueOf(val) : n) + " " + unit;
    }

    private static int[] parseTimeGroups(String compact, String hStr, String mStr, String mer) {
        int hour;
        int minute;
        if (compact != null) {
            if (compact.length() == 3) {
                hour = Integer.parseInt(compact.substring(0, 1));
                minute = Integer.parseInt(compact.substring(1, 3));
            } else {
                hour = Integer.parseInt(compact.substring(0, 2));
                minute = Integer.parseInt(compact.substring(2, 4));
            }
        } else {
            hour = Integer.parseInt(hStr);
            minute = mStr != null ? Integer.parseInt(mStr) : 0;
        }
        if (minute < 0 || minute > 59) return null;
        if (mer != null && !mer.isEmpty()) {
            boolean isPm = mer.startsWith("p");
            if (hour < 1 || hour > 12) return null;
            if (hour == 12) hour = isPm ? 12 : 0;
            else if (isPm) hour += 12;
        } else if (hour < 0 || hour > 23) {
            return null;
        }
        return new int[]{hour, minute};
    }

    private static int unitMultiplier(String unit) {
        if (unit.startsWith("day")) return 86400;
        if (unit.startsWith("hour") || unit.startsWith("hr")) return 3600;
        if (unit.startsWith("min")) return 60;
        return 1;
    }
}
