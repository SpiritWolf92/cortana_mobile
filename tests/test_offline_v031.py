#!/usr/bin/env python3
"""
Unit tests mirroring OfflineCommandParser.java + anti-duplication timeout semantics
for Cortana Mobile v0.3.1 (Offline Device Actions).
"""
import re
import unittest

ALLOWED_APPS = {"clock", "calendar", "calculator", "settings", "music"}
MULTI_STEP_RE = re.compile(r"\b(and then|then also|after that|and also)\b")
TIMER_RE = re.compile(
    r"^set\s+(?:a\s+)?timer\s+(?:for\s+)?(\d+)\s*(second|seconds|sec|secs|minute|minutes|min|mins|hour|hours|hr|hrs)$"
)
ALARM_RE = re.compile(
    r"^set\s+(?:an\s+)?alarm\s+(?:for\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$"
)
REMINDER_RE = re.compile(
    r"^remind\s+me\s+in\s+(\d+)\s*(second|seconds|sec|secs|minute|minutes|min|mins|hour|hours|hr|hrs|day|days)\s+to\s+(.+)$"
)
FLASHLIGHT_RE = re.compile(
    r"^(?:turn\s+(?:the\s+)?flashlight\s+(on|off)|turn\s+(on|off)\s+(?:the\s+)?flashlight)$"
)
VOLUME_RE = re.compile(r"^set\s+(?:the\s+)?(?:media\s+)?volume\s+(?:to\s+)?(\d{1,3})\s*(?:%|percent)?$")
DND_RE = re.compile(
    r"^(?:turn\s+(?:the\s+)?do\s+not\s+disturb\s+(on|off)|turn\s+(on|off)\s+(?:the\s+)?do\s+not\s+disturb|turn\s+dnd\s+(on|off))$"
)
APP_OPEN_RE = re.compile(r"^open\s+(?:the\s+)?([a-z]+)(?:\s+app)?$")


def unit_mult(u):
    if u.startswith("day"):
        return 86400
    if u.startswith("hour") or u.startswith("hr"):
        return 3600
    if u.startswith("min"):
        return 60
    return 1


def parse_offline(raw):
    if raw is None:
        return None
    s = re.sub(r"\s+", " ", re.sub(r"[.,!?]+$", "", raw.lower())).strip()
    s = re.sub(r"^please\s+", "", s)
    s = re.sub(r"\s+please$", "", s).strip()
    if not s or MULTI_STEP_RE.search(s):
        return None

    m = TIMER_RE.match(s)
    if m:
        sec = int(m.group(1)) * unit_mult(m.group(2))
        return ("timer.set", {"seconds": sec}) if 1 <= sec <= 86400 else None

    m = ALARM_RE.match(s)
    if m:
        h = int(m.group(1))
        mi = int(m.group(2)) if m.group(2) is not None else 0
        mer = m.group(3)
        if not (0 <= mi <= 59):
            return None
        if mer:
            if not (1 <= h <= 12):
                return None
            if h == 12:
                h = 12 if mer.startswith("p") else 0
            elif mer.startswith("p"):
                h += 12
        elif not (0 <= h <= 23):
            return None
        return ("alarm.set", {"hour": h, "minute": mi})

    m = REMINDER_RE.match(s)
    if m:
        sec = int(m.group(1)) * unit_mult(m.group(2))
        text = m.group(3).strip()
        if not (60 <= sec <= 604800) or not (1 <= len(text) <= 160):
            return None
        return ("reminder.set", {"seconds": sec, "text": text})

    m = FLASHLIGHT_RE.match(s)
    if m:
        return ("flashlight.set", {"enabled": (m.group(1) or m.group(2)) == "on"})

    m = VOLUME_RE.match(s)
    if m:
        pct = int(m.group(1))
        return ("volume.set", {"percent": pct}) if 0 <= pct <= 100 else None

    m = DND_RE.match(s)
    if m:
        return ("dnd.set", {"enabled": (m.group(1) or m.group(2) or m.group(3)) == "on"})

    m = APP_OPEN_RE.match(s)
    if m:
        app = m.group(1)
        return ("app.open", {"app": app}) if app in ALLOWED_APPS else None

    return None


def route_decision(local_fast_path, matched_local_cmd, reachable_before_send, post_send_timeout):
    # Mirrors amended CortanaVoiceService.sendAndPlay() single-authority local-first fast path:
    if local_fast_path or not reachable_before_send:
        if matched_local_cmd:
            return ("local", False)  # (authority, forward_to_server)
        if not reachable_before_send:
            return ("offline_unavailable", False)
    if post_send_timeout:
        return ("server_uncertain_no_replay", True)
    return ("server", True)


class TestOfflineV031(unittest.TestCase):
    def test_valid_seven_actions(self):
        self.assertEqual(parse_offline("Please set a timer for 2 minutes!"), ("timer.set", {"seconds": 120}))
        self.assertEqual(parse_offline("set alarm for 7:30 am"), ("alarm.set", {"hour": 7, "minute": 30}))
        self.assertEqual(parse_offline("set alarm for 12 am"), ("alarm.set", {"hour": 0, "minute": 0}))
        self.assertEqual(parse_offline("set alarm for 6 pm"), ("alarm.set", {"hour": 18, "minute": 0}))
        self.assertEqual(
            parse_offline("remind me in 5 minutes to check laundry"),
            ("reminder.set", {"seconds": 300, "text": "check laundry"}),
        )
        self.assertEqual(parse_offline("turn on the flashlight"), ("flashlight.set", {"enabled": True}))
        self.assertEqual(parse_offline("turn flashlight off"), ("flashlight.set", {"enabled": False}))
        self.assertEqual(parse_offline("set media volume to 40%"), ("volume.set", {"percent": 40}))
        self.assertEqual(parse_offline("turn do not disturb off"), ("dnd.set", {"enabled": False}))
        self.assertEqual(parse_offline("open calendar"), ("app.open", {"app": "calendar"}))

    def test_rejections_and_boundaries(self):
        self.assertIsNone(parse_offline("set timer for 0 seconds"))
        self.assertIsNone(parse_offline("set timer for 25 hours"))
        self.assertIsNone(parse_offline("set alarm for 25:00"))
        self.assertIsNone(parse_offline("set alarm for 7:65 am"))
        self.assertIsNone(parse_offline("remind me in 10 seconds to test"))
        self.assertIsNone(parse_offline("set media volume to 105%"))
        self.assertIsNone(parse_offline("open tiktok"))
        self.assertIsNone(parse_offline("turn flashlight on and then open calendar"))
        self.assertIsNone(parse_offline("what is the moon phase right now?"))
        self.assertIsNone(parse_offline("schedule a dentist appointment tomorrow"))

    def test_single_authority_local_first_fast_path(self):
        # Online + matched device command -> local ONLY, never forwarded to server
        self.assertEqual(route_decision(True, True, True, False), ("local", False))
        # Offline + matched device command -> local ONLY
        self.assertEqual(route_decision(True, True, False, False), ("local", False))
        # Online + conversational/research query -> server ONLY
        self.assertEqual(route_decision(True, False, True, False), ("server", True))
        # Offline + conversational/research query -> truthful unavailable
        self.assertEqual(route_decision(True, False, False, False), ("offline_unavailable", False))
        # Online + post-send timeout -> never replay locally
        self.assertEqual(route_decision(True, False, True, True), ("server_uncertain_no_replay", True))


if __name__ == "__main__":
    unittest.main(verbosity=2)
