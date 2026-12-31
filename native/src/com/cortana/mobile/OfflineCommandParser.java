package com.cortana.mobile;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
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

    private static final Pattern MULTI_STEP_RE = Pattern.compile("\\b(and then|then also|after that|and also)\\b");
    private static final Pattern TIMER_RE = Pattern.compile(
        "^set\\s+(?:a\\s+)?timer\\s+(?:for\\s+)?(\\d+)\\s*(second|seconds|sec|secs|minute|minutes|min|mins|hour|hours|hr|hrs)(?:\\s+(?:for|called|named|to)\\s+(.+))?$"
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
    // Contextual reminder -> labeled timer ("Remind me in 30 minutes to check dinner")
    private static final Pattern REMINDER_IN_RE = Pattern.compile(
        "^remind\\s+me\\s+in\\s+(\\d+)\\s*(second|seconds|sec|secs|minute|minutes|min|mins|hour|hours|hr|hrs|day|days)\\s+to\\s+(.+)$"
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
        "^(?:turn\\s+(?:the\\s+)?flashlight\\s+(on|off)|turn\\s+(on|off)\\s+(?:the\\s+)?flashlight)$"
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
            Matcher tm = TIMER_RE.matcher(s);
            if (tm.matches()) {
                int val = Integer.parseInt(tm.group(1));
                int sec = val * unitMultiplier(tm.group(2));
                if (sec < 1 || sec > 86400) return null;
                String label = tm.group(3) != null ? tm.group(3).trim() : "";
                if (label.length() > 80) label = label.substring(0, 80);
                JSONObject args = new JSONObject();
                args.put("seconds", sec);
                if (!label.isEmpty()) args.put("label", label);
                String confirm = label.isEmpty()
                    ? "Timer set for " + val + " " + tm.group(2) + "."
                    : "Timer set for " + val + " " + tm.group(2) + ": " + label + ".";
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
                int val = Integer.parseInt(rm.group(1));
                int sec = val * unitMultiplier(rm.group(2));
                String text = rm.group(3).trim();
                if (sec < 1 || sec > 604800 || text.isEmpty() || text.length() > 160) return null;
                if (sec <= 86400) {
                    JSONObject args = new JSONObject();
                    args.put("seconds", sec);
                    args.put("label", text);
                    return new ParsedCommand(
                        "timer.set",
                        args,
                        "Timer set for " + val + " " + rm.group(2) + " to " + text + "."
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
