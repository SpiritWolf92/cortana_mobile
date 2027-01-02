"""Regression tests for Project Cortana Mobile v0.3.7 — Stability & Reliability."""
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
WORKFLOW = (ROOT / ".github/workflows/build-apk.yml").read_text(encoding="utf-8")
PARSER = (ROOT / "native/src/com/cortana/mobile/OfflineCommandParser.java").read_text(encoding="utf-8")
WAKE = (ROOT / "native/src/com/cortana/mobile/WakeWordDetector.java").read_text(encoding="utf-8")
APP_JS = (ROOT / "www/js/app.js").read_text(encoding="utf-8")
STYLE_CSS = (ROOT / "www/css/style.css").read_text(encoding="utf-8")
INDEX_HTML = (ROOT / "www/index.html").read_text(encoding="utf-8")
UPDATER_JS = (ROOT / "www/js/updater.js").read_text(encoding="utf-8")


class TestMobileV037(unittest.TestCase):
    def test_version_bump_037(self):
        version = re.search(r'const APP_VERSION = "(0\.3\.\d+)";', UPDATER_JS).group(1)
        self.assertGreaterEqual(int(version.rsplit(".",1)[1]),7)
        self.assertIn(">v" + version + "-show<", INDEX_HTML)

    def test_pinned_whisper_model_preserved(self):
        self.assertIn("475bc7052ce299c007f6d5d5407ba8601f819a2867f6eecee510ed17df581542", WORKFLOW)
        self.assertIn("1a0408dd0b315e20c2f7a340476c56e5581e923f44e0dc38e9f7750640905efc", WORKFLOW)

    def test_widget_to_core_stream_parity_and_diagnostics(self):
        # Normalized base URL & SSE/NDJSON/JSON tolerant parsing
        self.assertIn("DeviceProtocolClient.normalizeBase(baseUrl)", WORKFLOW)
        self.assertIn('trimmed.startsWith("data:")', WORKFLOW)
        self.assertIn('"[DONE]".equals(payload)', WORKFLOW)
        self.assertIn("catch (org.json.JSONException je)", WORKFLOW)
        self.assertIn('optString("delta", "")', WORKFLOW)
        self.assertIn('optString("reply", "")', WORKFLOW)
        # Privacy-safe diagnostics exposed without suppressing errors
        self.assertIn("KEY_LAST_VOICE_ERR_STAGE", WORKFLOW)
        self.assertIn("KEY_LAST_VOICE_ERR_CODE", WORKFLOW)
        self.assertIn("KEY_LAST_VOICE_ERR_DETAIL", WORKFLOW)
        self.assertIn('out.put("lastVoiceErrorStage"', WORKFLOW)
        self.assertIn("classifyVoiceError(e)", WORKFLOW)
        self.assertIn("recordVoiceDiag(", WORKFLOW)

    def test_wake_word_reliability_and_stickiness(self):
        self.assertIn("return keepWake ? START_STICKY : START_NOT_STICKY;", WORKFLOW)
        self.assertIn("if (!wakeWord.isRunning())", WORKFLOW)
        self.assertIn("CortanaWakeResume", WORKFLOW)
        self.assertIn("readFailures = 0;", WAKE)
        self.assertIn("quietChunks = 0;", WAKE)
        # Preserve mute precedence & echo cooldown
        self.assertIn("ECHO_COOLDOWN_MS", WAKE)
        self.assertIn("muted.get()", WAKE)

    def test_spoken_duration_parsing(self):
        self.assertIn("parseDurationSeconds(", PARSER)
        self.assertIn("parseSpokenOrDigitInt(", PARSER)
        self.assertIn('NUMBER_WORDS.put("five", 5);', PARSER)
        self.assertIn('TENS_WORDS.put("twenty", 20);', PARSER)
        self.assertIn("half", PARSER)
        self.assertIn("quarter", PARSER)
        # Preserve scoped "set along" alias and missing-time clarification
        self.assertIn("alarm|along", PARSER)
        self.assertIn("reminder.ask_time", PARSER)
        self.assertIn("13-10", PARSER)

    def test_swipe_to_delete_schedule_cards(self):
        self.assertIn(".schedule-swipe-wrap", STYLE_CSS)
        self.assertIn(".schedule-swipe-delete", STYLE_CSS)
        self.assertIn("touch-action: pan-y;", STYLE_CSS)
        self.assertIn("wrapSwipeCard(", APP_JS)
        self.assertIn('window.confirm("Delete "+label+"?")', APP_JS)
        self.assertIn("wb?.cancelTimer?.(r.id)", APP_JS)
        self.assertIn("wb?.cancelAlarm?.(a.id)", APP_JS)

    def test_android_back_navigation(self):
        self.assertIn("OnBackPressedCallback", WORKFLOW)
        self.assertIn("window.CortanaBackHandler", WORKFLOW)
        self.assertIn("moveTaskToBack(true)", WORKFLOW)
        self.assertIn("window.CortanaBackHandler = function ()", APP_JS)
        for overlay in ("chats-backdrop", "settings-backdrop", "update-backdrop", "prefs-backdrop", "alarms-backdrop"):
            self.assertIn(overlay, APP_JS)


if __name__ == "__main__":
    unittest.main()
