import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]


class TestMobileV036(unittest.TestCase):
    def setUp(self):
        self.yml = (ROOT / ".github/workflows/build-apk.yml").read_text(encoding="utf-8")
        self.html = (ROOT / "www/index.html").read_text(encoding="utf-8")
        self.css = (ROOT / "www/css/style.css").read_text(encoding="utf-8")
        self.app = (ROOT / "www/js/app.js").read_text(encoding="utf-8")
        self.upd = (ROOT / "www/js/updater.js").read_text(encoding="utf-8")
        self.parser = (ROOT / "native/src/com/cortana/mobile/OfflineCommandParser.java").read_text(encoding="utf-8")
        self.store = (ROOT / "native/src/com/cortana/mobile/CortanaAlarmStore.java").read_text(encoding="utf-8")
        self.rem = (ROOT / "native/src/com/cortana/mobile/ReminderReceiver.java").read_text(encoding="utf-8")
        self.router = (ROOT / "native/src/com/cortana/mobile/ActionRouter.java").read_text(encoding="utf-8")
        self.alarm_act = (ROOT / "native/src/com/cortana/mobile/AlarmActivity.java").read_text(encoding="utf-8")
        self.wake = (ROOT / "native/src/com/cortana/mobile/WakeWordDetector.java").read_text(encoding="utf-8")

    def test_version_and_whisper_pinned(self):
        self.assertRegex(self.upd, r'const APP_VERSION = "0\.3\.\d+";')
        self.assertRegex(self.html, r'<span id="meta-app-version">v0\.3\.\d+-show</span>')
        self.assertIn('WHISPER_MODEL: "base.en"', self.yml)
        self.assertIn("475bc7052ce299c007f6d5d5407ba8601f819a2867f6eecee510ed17df581542", self.yml)
        self.assertIn("python3 tests/test_v036.py", self.yml)

    def test_settings_scroll_fix(self):
        self.assertIn("#prefs-backdrop > .sheet", self.css)
        self.assertIn("max-height: calc(100dvh", self.css)
        self.assertIn("overflow-y: auto;", self.css)
        self.assertIn("flex-shrink: 0;", self.css)
        self.assertIn("position: sticky;", self.css)

    def test_unified_scheduling_hub_and_fab(self):
        self.assertIn('id="btn-open-alarms" class="hud-tab" type="button">Schedule</button>', self.html)
        self.assertIn("SCHEDULE <small>// UNSC HUB</small>", self.html)
        self.assertIn('id="schedule-fab-menu"', self.html)
        self.assertIn('id="btn-fab-repeat"', self.html)
        self.assertIn('id="btn-fab-single"', self.html)
        self.assertIn('id="btn-fab-timer"', self.html)
        self.assertIn('id="timer-editor"', self.html)
        self.assertIn("scheduleLabeledTimer(", self.rem)
        self.assertIn("loadActiveArray(", self.rem)
        self.assertIn("public static synchronized boolean cancel(", self.rem)
        self.assertIn("saveTimerJson(", self.yml)
        self.assertIn("cancelTimer(", self.yml)
        self.assertIn("openTimerEditor(", self.app)

    def test_24h_12h_display_preference(self):
        self.assertIn('KEY_TIME_FORMAT_24H="time_format_24h"', self.store)
        self.assertIn("is24HourDisplay(", self.store)
        self.assertIn("CortanaAlarmStore.is24HourDisplay(AlarmActivity.this)", self.alarm_act)
        self.assertIn('id="toggle-time-24h" type="checkbox" checked', self.html)
        self.assertIn("set24HourDisplay(", self.yml)
        self.assertIn("set24HourDisplay(", self.app)

    def test_widget_false_error_and_wake_lifecycle(self):
        self.assertIn("localCommandCompletedThisTurn", self.yml)
        self.assertIn("if (isCancelled(myTurn) || dismissedThisTurn || localCommandCompletedThisTurn)", self.yml)
        self.assertIn("recordLastProcessExitReason()", self.yml)
        self.assertIn('boolean disableToggle = "mic_denied".equals(status);', self.yml)
        self.assertIn("REQUEST_IGNORE_BATTERY_OPTIMIZATIONS", self.yml)
        self.assertIn("chunksDecoded", self.wake)
        self.assertIn("wake_chunks_decoded", self.wake)
        self.assertIn('id="badge-perm-battery"', self.html)
        self.assertIn('id="meta-exit-reason"', self.html)

    def test_parser_rules_v036(self):
        alarm_re = re.compile(
            r"^(?:set\s+(?:an?\s+)?(?:alarm|along)|alarm)\s+(?:for|at)\s*(?:(\d{3,4})|(\d{1,2})(?:\s*[:.\-\s]\s*(\d{2}))?(?:\s*(?:o['’]?clock))?)\s*(am|pm|a\.m\.|p\.m\.)?$"
        )
        alarm_short_re = re.compile(
            r"^alarm\s+(?:(\d{3,4})|(\d{1,2})(?:\s*[:.\-\s]\s*(\d{2}))?(?:\s*(?:o['’]?clock))?)\s*(am|pm|a\.m\.|p\.m\.)?$"
        )
        rem_in_re = re.compile(
            r"^remind\s+me\s+in\s+(\d+)\s*(second|seconds|sec|secs|minute|minutes|min|mins|hour|hours|hr|hrs|day|days)\s+to\s+(.+)$"
        )
        rem_at_re = re.compile(
            r"^remind\s+me\s+(?:(today|tomorrow)\s+)?at\s*(?:(\d{3,4})|(\d{1,2})(?:\s*[:.\-\s]\s*(\d{2}))?(?:\s*(?:o['’]?clock))?)\s*(am|pm|a\.m\.|p\.m\.)?(?:\s+to\s+(.+))?$"
        )
        rem_no_time_re = re.compile(
            r"^remind\s+me\s+(tomorrow|today)(?:\s+to\s+(.+))?$"
        )

        def hm_from(compact, h, mi, mer):
            if compact:
                hour, minute = (int(compact[0]), int(compact[1:])) if len(compact) == 3 else (int(compact[:2]), int(compact[2:]))
            else:
                hour, minute = int(h), int(mi) if mi else 0
            if not (0 <= minute <= 59):
                return None
            if mer:
                if not (1 <= hour <= 12):
                    return None
                if hour == 12:
                    hour = 12 if mer.startswith("p") else 0
                elif mer.startswith("p"):
                    hour += 12
            elif not (0 <= hour <= 23):
                return None
            return (hour, minute)

        def parse(raw):
            s = raw.lower()
            s = re.sub(r"[,;]", " ", s)
            s = re.sub(r"\b([ap])\.\s*m\.?(?=\s|$|[!?])", r"\1m", s)
            s = re.sub(r"[.,!?]+$", "", s)
            s = re.sub(r"\s+", " ", s).strip()
            m = alarm_re.match(s) or alarm_short_re.match(s)
            if m:
                hm = hm_from(m.group(1), m.group(2), m.group(3), m.group(4))
                return ("alarm.set", hm) if hm else None
            m = rem_in_re.match(s)
            if m:
                return ("timer.set", int(m.group(1)), m.group(2), m.group(3).strip())
            m = rem_at_re.match(s)
            if m:
                hm = hm_from(m.group(2), m.group(3), m.group(4), m.group(5))
                if not hm:
                    return None
                return ("alarm.set", 1 if m.group(1) == "tomorrow" else 0, hm, (m.group(6) or "").strip())
            m = rem_no_time_re.match(s)
            if m:
                return ("reminder.ask_time", m.group(1), (m.group(2) or "").strip())
            return None

        self.assertEqual(parse("Set alarm for 13-10"), ("alarm.set", (13, 10)))
        self.assertEqual(parse("Set along for 13-10"), ("alarm.set", (13, 10)))
        self.assertEqual(parse("Set an along at 7:30 am"), ("alarm.set", (7, 30)))
        self.assertIsNone(parse("Walk along the beach at 13-10"))
        self.assertIsNone(parse("Set alarm for 25-00"))
        self.assertIsNone(parse("Set alarm for 13-99"))
        self.assertIsNone(parse("Set alarm for 13-10 PM"))
        self.assertEqual(
            parse("Remind me in 30 minutes to check dinner"),
            ("timer.set", 30, "minutes", "check dinner"),
        )
        self.assertEqual(
            parse("Remind me tomorrow at 08:00 to call Frank"),
            ("alarm.set", 1, (8, 0), "call frank"),
        )
        self.assertEqual(
            parse("Remind me tomorrow"),
            ("reminder.ask_time", "tomorrow", ""),
        )
        self.assertEqual(
            parse("Remind me tomorrow to call Frank"),
            ("reminder.ask_time", "tomorrow", "call frank"),
        )

    def test_java_brace_balance(self):
        def check(name, txt):
            token_re = re.compile(
                r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|//[^\n]*|/\*[\s\S]*?\*/'
            )
            c = token_re.sub(lambda m: '""' if m.group(0)[0] in ('"', "'") else "", txt)
            self.assertEqual(c.count("{"), c.count("}"), f"Unbalanced braces in {name}")

        check("OfflineCommandParser.java", self.parser)
        check("CortanaAlarmStore.java", self.store)
        check("ReminderReceiver.java", self.rem)
        check("ActionRouter.java", self.router)
        check("AlarmActivity.java", self.alarm_act)
        check("WakeWordDetector.java", self.wake)
        for marker in [
            "public class WidgetBridge {",
            "public class CortanaVoiceWidget extends AppWidgetProvider {",
            "public class CortanaOrbWidget extends AppWidgetProvider {",
            "public class CortanaVoiceService extends Service {",
        ]:
            s = self.yml.index(marker)
            e = self.yml.index('"""))', s)
            check(marker, self.yml[s:e])


if __name__ == "__main__":
    unittest.main()
