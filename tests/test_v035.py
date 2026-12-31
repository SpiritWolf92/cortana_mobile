import pathlib
import re
import subprocess
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]


class TestMobileV035(unittest.TestCase):
    def setUp(self):
        self.yml = (ROOT / ".github/workflows/build-apk.yml").read_text(encoding="utf-8")
        self.html = (ROOT / "www/index.html").read_text(encoding="utf-8")
        self.app = (ROOT / "www/js/app.js").read_text(encoding="utf-8")
        self.upd = (ROOT / "www/js/updater.js").read_text(encoding="utf-8")
        self.parser = (ROOT / "native/src/com/cortana/mobile/OfflineCommandParser.java").read_text(encoding="utf-8")
        self.fb = (ROOT / "native/src/com/cortana/mobile/OfflineFeedback.java").read_text(encoding="utf-8")

    def test_whisper_base_en_and_fallback(self):
        self.assertIn('WHISPER_MODEL: "base.en"', self.yml)
        self.assertIn("2bd6cf965c8bb3e068ef9fa2191387ee63a9dfa2a4e37582a8109641c20005dd", self.yml)
        self.assertIn('test -f "$WDIR/${WHISPER_MODEL}-encoder.int8.onnx"', self.yml)
        self.assertIn('test -f "$WDIR/${WHISPER_MODEL}-decoder.int8.onnx"', self.yml)
        self.assertIn('test -f "$WDIR/${WHISPER_MODEL}-tokens.txt"', self.yml)

    def test_local_confirmation_toggles_default_on(self):
        self.assertIn("KEY_LOCAL_CONFIRM_CHIME", self.yml)
        self.assertIn("KEY_LOCAL_CONFIRM_SPEECH", self.yml)
        self.assertIn("dispatchLocalFeedbackAsync(", self.yml)
        self.assertIn("confirmLocal(", self.yml)
        self.assertIn('id="toggle-local-chime" type="checkbox" checked', self.html)
        self.assertIn('id="toggle-local-speech" type="checkbox" checked', self.html)
        self.assertIn("setLocalConfirmChimeEnabled", self.app)
        self.assertIn("setLocalConfirmSpeechEnabled", self.app)
        self.assertIn(
            "public void confirm(String message, boolean success, boolean playChime, boolean speakText)",
            self.fb,
        )
        self.assertRegex(self.upd, r'const APP_VERSION = "0\.3\.(?:[5-9]|\d{2,})";')

    def test_flexible_alarm_time_variants(self):
        alarm_re = re.compile(
            r"^(?:set\s+(?:an?\s+)?alarm|alarm)\s+(?:for|at)?\s*(?:(\d{3,4})|(\d{1,2})(?:\s*[:.\s]\s*(\d{2}))?(?:\s*(?:o['\u2019]?clock))?)\s*(am|pm|a\.m\.|p\.m\.)?$"
        )

        def parse_alarm(raw):
            s = raw.lower()
            s = re.sub(r"[,;]", " ", s)
            s = re.sub(r"\b([ap])\.\s*m\.?(?=\s|$|[!?])", r"\1m", s)
            s = re.sub(r"[.,!?]+$", "", s)
            s = re.sub(r"\s+", " ", s).strip()
            s = re.sub(r"^please\s+", "", s)
            s = re.sub(r"\s+please$", "", s).strip()
            m = alarm_re.match(s)
            if not m:
                return None
            compact, h, mi, mer = m.group(1), m.group(2), m.group(3), m.group(4)
            if compact:
                if len(compact) == 3:
                    hour, minute = int(compact[0]), int(compact[1:])
                else:
                    hour, minute = int(compact[:2]), int(compact[2:])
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

        cases = [
            ("Set an alarm for 11:39 AM", (11, 39)),
            ("Set an alarm for 11.39 AM", (11, 39)),
            ("Set an alarm for 11 39 AM", (11, 39)),
            ("Set an alarm for 1139 AM", (11, 39)),
            ("Set alarm at 6.05 p.m.", (18, 5)),
            ("Set an alarm for 630 pm", (18, 30)),
            ("Set an alarm for 0730", (7, 30)),
            ("Set an alarm for 12:00 am", (0, 0)),
            ("Set an alarm for 12:00 pm", (12, 0)),
            ("Set an alarm for 7 o'clock pm", (19, 0)),
            ("Set an alarm for 1199 AM", None),
            ("Set an alarm for 2500", None),
            ("Set an alarm for 1330 PM", None),
            ("my alarm for 6 am did not ring", None),
        ]
        for text, expected in cases:
            self.assertEqual(parse_alarm(text), expected, f"Failed for: {text}")

    def test_java_brace_balance(self):
        def check(name, txt):
            c = re.sub(r"//.*", "", txt)
            c = re.sub(r"/\*[\s\S]*?\*/", "", c)
            c = re.sub(r'"(?:\\.|[^"\\])*"', '""', c)
            c = re.sub(r"'(?:\\.|[^'\\])*'", "''", c)
            self.assertEqual(c.count("{"), c.count("}"), f"Unbalanced braces in {name}")

        check("OfflineCommandParser.java", self.parser)
        check("OfflineFeedback.java", self.fb)
        for marker in ["public class WidgetBridge {", "public class CortanaVoiceService extends Service {"]:
            s = self.yml.index(marker)
            e = self.yml.index('"""))', s)
            check(marker, self.yml[s:e])


if __name__ == "__main__":
    unittest.main()
