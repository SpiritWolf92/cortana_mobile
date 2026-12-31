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
 * Produces typed Protocol v1 action payloads matching ActionRouter's 7-action allowlist.
 * Returns null for ambiguous, multi-step, unsupported, or general-brain requests.
 */
public class OfflineCommandParser {
    private static final Set<String> ALLOWED_APPS = new HashSet<>(
        Arrays.asList("clock", "calendar", "calculator", "settings", "music", "spotify")
    );

    private static final Pattern MULTI_STEP_RE = Pattern.compile("\\b(and then|then also|after that|and also)\\b");
    private static final Pattern TIMER_RE = Pattern.compile(
        "^set\\s+(?:a\\s+)?timer\\s+(?:for\\s+)?(\\d+)\\s*(second|seconds|sec|secs|minute|minutes|min|mins|hour|hours|hr|hrs)$"
    );
    private static final Pattern ALARM_RE = Pattern.compile(
        "^(?:set\\s+(?:an?\\s+)?alarm|alarm)\\s+(?:for|at)?\\s*(?:(\\d{3,4})|(\\d{1,2})(?:\\s*[:.\\s]\\s*(\\d{2}))?(?:\\s*(?:o['’]?clock))?)\\s*(am|pm|a\\.m\\.|p\\.m\\.)?$"
    );
    private static final Pattern REMINDER_RE = Pattern.compile(
        "^remind\\s+me\\s+in\\s+(\\d+)\\s*(second|seconds|sec|secs|minute|minutes|min|mins|hour|hours|hr|hrs|day|days)\\s+to\\s+(.+)$"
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

    public static ParsedCommand parse(String rawTranscript) {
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
                JSONObject args = new JSONObject();
                args.put("seconds", sec);
                return new ParsedCommand("timer.set", args, "Timer set for " + val + " " + tm.group(2) + ".");
            }

            Matcher am = ALARM_RE.matcher(s);
            if (am.matches()) {
                int hour;
                int minute;
                String compact = am.group(1);
                String mer = am.group(4);
                if (compact != null) {
                    if (compact.length() == 3) {
                        hour = Integer.parseInt(compact.substring(0, 1));
                        minute = Integer.parseInt(compact.substring(1, 3));
                    } else {
                        hour = Integer.parseInt(compact.substring(0, 2));
                        minute = Integer.parseInt(compact.substring(2, 4));
                    }
                } else {
                    hour = Integer.parseInt(am.group(2));
                    minute = am.group(3) != null ? Integer.parseInt(am.group(3)) : 0;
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
                JSONObject args = new JSONObject();
                args.put("hour", hour);
                args.put("minute", minute);
                return new ParsedCommand(
                    "alarm.set",
                    args,
                    String.format(Locale.US, "Alarm set for %02d:%02d.", hour, minute)
                );
            }

            Matcher rm = REMINDER_RE.matcher(s);
            if (rm.matches()) {
                int val = Integer.parseInt(rm.group(1));
                int sec = val * unitMultiplier(rm.group(2));
                String text = rm.group(3).trim();
                if (sec < 60 || sec > 604800 || text.isEmpty() || text.length() > 160) return null;
                JSONObject args = new JSONObject();
                args.put("seconds", sec);
                args.put("text", text);
                return new ParsedCommand("reminder.set", args, "Reminder set: " + text);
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

    private static int unitMultiplier(String unit) {
        if (unit.startsWith("day")) return 86400;
        if (unit.startsWith("hour") || unit.startsWith("hr")) return 3600;
        if (unit.startsWith("min")) return 60;
        return 1;
    }
}
