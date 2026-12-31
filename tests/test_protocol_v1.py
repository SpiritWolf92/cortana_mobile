#!/usr/bin/env python3
"""
Automated Protocol v1 verification suite for Cortana Mobile v0.3 (mocked server tests).
NOTE: Tests mocked HTTP contract compliance; real Android device acceptance is separate.
"""
import datetime as dt
import http.server
import json
import re
import secrets
import threading
import unittest
import urllib.error
import urllib.request

PAIRING_TOKEN = "a" * 64
ALLOWED_CAPABILITIES = {
    "timer.set",
    "alarm.set",
    "flashlight.set",
    "volume.set",
    "dnd.set",
    "app.open",
    "reminder.set",
}
ALLOWED_APPS = {"clock", "calendar", "calculator", "settings", "music"}
ALLOWED_ACK_STATUS = {"succeeded", "denied", "failed", "unsupported"}
REQ_ID_RE = re.compile(r"^[0-9a-f]{32}$")
STATE_RE = re.compile(r"^[A-Z]{2}$")


def utc_now():
    return dt.datetime.now(dt.timezone.utc)


def iso_utc(ts):
    return ts.strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_iso_utc(raw):
    try:
        return dt.datetime.strptime(raw, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)
    except Exception:
        return None


class MockState:
    def __init__(self):
        self.reset()

    def reset(self):
        self.allow_actions = True
        self.allow_location = True
        self.devices = {}  # deviceId -> dict
        self.pending_actions = {}  # actionId -> dict
        self.acked_actions = {}  # actionId -> status
        self.seen_request_ids = set()
        self.location_by_scope = {}  # (deviceId, sessionId) -> dict
        self.sessions = [{"id": "sess-1", "title": "Main"}]
        self.active_session_id = "sess-1"
        self.logged_secrets = []


STATE = MockState()


class ProtocolHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return

    def _send_json(self, code, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self._cors_headers()
        self.end_headers()
        self.wfile.write(body)

    def _send_empty(self, code):
        self.send_response(code)
        self._cors_headers()
        self.end_headers()

    def _cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header(
            "Access-Control-Allow-Headers",
            "Authorization, Content-Type, X-Cortana-Device, X-Cortana-Device-Key, X-Cortana-Request-Id",
        )
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

    def _check_bearer(self):
        return self.headers.get("Authorization") == f"Bearer {PAIRING_TOKEN}"

    def _check_device(self):
        did = self.headers.get("X-Cortana-Device", "")
        dkey = self.headers.get("X-Cortana-Device-Key", "")
        rec = STATE.devices.get(did)
        if not rec or rec["key"] != dkey:
            return None
        if (utc_now() - rec["registered_at"]).total_seconds() >= 12 * 3600:
            return None
        return did, rec

    def _read_json(self):
        n = int(self.headers.get("Content-Length", "0"))
        if n <= 0:
            return {}
        return json.loads(self.rfile.read(n).decode("utf-8"))

    def do_OPTIONS(self):
        self._send_empty(204)

    def do_GET(self):
        if not self._check_bearer():
            return self._send_json(401, {"error": "unauthorized"})
        if self.path == "/api/status":
            return self._send_json(200, {"ok": True, "bridge": "mock-v0.8.73"})
        if self.path == "/api/history":
            return self._send_json(200, {"messages": []})
        if self.path == "/api/sessions":
            return self._send_json(200, {"activeId": STATE.active_session_id, "sessions": STATE.sessions})
        return self._send_json(404, {"error": "not_found"})

    def do_POST(self):
        if not self._check_bearer():
            return self._send_json(401, {"error": "unauthorized"})
        if self.path == "/api/device/register":
            if len(STATE.devices) >= 8:
                return self._send_json(429, {"error": "max_devices"})
            body = self._read_json()
            if body.get("v") != 1:
                return self._send_json(400, {"error": "bad_version"})
            caps = body.get("capabilities", [])
            perms = body.get("permissions", [])
            if not isinstance(caps, list) or not isinstance(perms, list):
                return self._send_json(400, {"error": "invalid_lists"})
            if len(caps) != len(set(caps)) or len(perms) != len(set(perms)):
                return self._send_json(400, {"error": "duplicate_entries"})
            if any(c not in ALLOWED_CAPABILITIES for c in caps) or any(p not in ALLOWED_CAPABILITIES for p in perms):
                return self._send_json(400, {"error": "unknown_entry"})
            granted = [p for p in perms if STATE.allow_actions and p in caps]
            did = secrets.token_hex(8)
            dkey = secrets.token_hex(16)
            STATE.devices[did] = {
                "key": dkey,
                "actions": granted,
                "location_allowed": STATE.allow_location,
                "registered_at": utc_now(),
            }
            return self._send_json(
                200,
                {
                    "v": 1,
                    "deviceId": did,
                    "deviceKey": dkey,
                    "actions": granted,
                    "locationAllowed": STATE.allow_location,
                },
            )

        if self.path == "/api/device/ack":
            dev = self._check_device()
            if not dev:
                return self._send_json(401, {"error": "invalid_device"})
            did, _ = dev
            body = self._read_json()
            if body.get("v") != 1:
                return self._send_json(400, {"error": "bad_version"})
            aid = body.get("id", "")
            status = body.get("status", "")
            if status not in ALLOWED_ACK_STATUS:
                return self._send_json(400, {"error": "bad_status"})
            pending = STATE.pending_actions.get(aid)
            if not pending or pending["deviceId"] != did:
                return self._send_empty(409)
            if aid in STATE.acked_actions:
                return self._send_empty(409)
            if utc_now() > pending["expiresAt"]:
                return self._send_empty(409)
            STATE.acked_actions[aid] = status
            return self._send_empty(204)

        if self.path == "/api/device/context":
            dev = self._check_device()
            if not dev:
                return self._send_json(401, {"error": "invalid_device"})
            did, rec = dev
            body = self._read_json()
            if body.get("v") != 1:
                return self._send_json(400, {"error": "bad_version"})
            sid = body.get("sessionId", "")
            if not sid:
                return self._send_json(400, {"error": "missing_session"})
            consent = body.get("consent")
            if consent is False:
                STATE.location_by_scope.pop((did, sid), None)
                return self._send_empty(204)
            if consent is not True or not rec["location_allowed"]:
                return self._send_json(403, {"error": "location_disabled"})
            loc = body.get("location")
            if not isinstance(loc, dict):
                return self._send_json(400, {"error": "bad_location"})
            # Explicitly forbid raw coordinates
            if any(k in loc for k in ("lat", "lon", "latitude", "longitude", "coords")):
                return self._send_json(400, {"error": "raw_coords_forbidden"})
            city = str(loc.get("city", "")).strip()
            region = str(loc.get("region", "")).strip().upper()
            obs = parse_iso_utc(str(loc.get("observedAt", "")))
            if not city or not STATE_RE.match(region) or obs is None:
                return self._send_json(400, {"error": "invalid_fields"})
            age = (utc_now() - obs).total_seconds()
            if age > 300 or age < -30:
                return self._send_json(400, {"error": "stale_or_future"})
            STATE.location_by_scope[(did, sid)] = {"city": city, "region": region, "observedAt": loc["observedAt"]}
            return self._send_empty(204)

        if self.path == "/api/chat":
            rid = self.headers.get("X-Cortana-Request-Id", "")
            if rid and not REQ_ID_RE.match(rid):
                return self._send_json(400, {"error": "bad_request_id"})
            body = self._read_json()
            reply_line = json.dumps({"type": "assistant.complete", "text": f"Echo: {body.get('text', '')}"}) + "\n"
            raw = reply_line.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/x-ndjson")
            self.send_header("Content-Length", str(len(raw)))
            self._cors_headers()
            self.end_headers()
            self.wfile.write(raw)
            return

        if self.path.startswith("/api/voice/in"):
            raw = (json.dumps({"type": "done", "text": "ok"}) + "\n").encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/x-ndjson")
            self.send_header("Content-Length", str(len(raw)))
            self._cors_headers()
            self.end_headers()
            self.wfile.write(raw)
            return

        return self._send_json(404, {"error": "not_found"})


class TestMobileProtocolV1(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), ProtocolHandler)
        cls.port = cls.server.server_address[1]
        cls.base = f"http://127.0.0.1:{cls.port}"
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        STATE.reset()

    def _req(self, method, path, body=None, headers=None):
        h = {"Authorization": f"Bearer {PAIRING_TOKEN}"}
        if headers:
            h.update(headers)
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            h["Content-Type"] = "application/json"
        req = urllib.request.Request(f"{self.base}{path}", data=data, headers=h, method=method)
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                raw = resp.read().decode("utf-8")
                return resp.status, (json.loads(raw) if raw.strip().startswith("{") else raw)
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8")
            return e.code, (json.loads(raw) if raw.strip().startswith("{") else raw)

    def _register(self, caps=None, perms=None):
        caps = sorted(ALLOWED_CAPABILITIES) if caps is None else caps
        perms = ["timer.set", "alarm.set"] if perms is None else perms
        code, data = self._req("POST", "/api/device/register", {"v": 1, "capabilities": caps, "permissions": perms})
        self.assertEqual(code, 200)
        return data

    def test_registration_intersection_and_rejects(self):
        # Duplicate capability rejected
        code, _ = self._req(
            "POST",
            "/api/device/register",
            {"v": 1, "capabilities": ["timer.set", "timer.set"], "permissions": ["timer.set"]},
        )
        self.assertEqual(code, 400)
        # Unknown capability rejected
        code, _ = self._req(
            "POST",
            "/api/device/register",
            {"v": 1, "capabilities": ["shell.exec"], "permissions": ["shell.exec"]},
        )
        self.assertEqual(code, 400)
        # Valid intersection
        STATE.allow_actions = True
        reg = self._register(caps=["timer.set", "alarm.set"], perms=["timer.set"])
        self.assertEqual(reg["actions"], ["timer.set"])
        self.assertTrue(reg["locationAllowed"])
        # Desktop actions OFF -> empty granted actions
        STATE.allow_actions = False
        reg2 = self._register(caps=["timer.set"], perms=["timer.set"])
        self.assertEqual(reg2["actions"], [])

    def test_registration_expiry_401(self):
        reg = self._register()
        STATE.devices[reg["deviceId"]]["registered_at"] = utc_now() - dt.timedelta(hours=13)
        code, _ = self._req(
            "POST",
            "/api/device/ack",
            {"v": 1, "id": "act-1", "status": "succeeded"},
            {"X-Cortana-Device": reg["deviceId"], "X-Cortana-Device-Key": reg["deviceKey"]},
        )
        self.assertEqual(code, 401)

    def test_ack_truthful_duplicate_late_wrong_device(self):
        reg1 = self._register()
        reg2 = self._register()
        STATE.pending_actions["act-ok"] = {"deviceId": reg1["deviceId"], "expiresAt": utc_now() + dt.timedelta(seconds=30)}
        STATE.pending_actions["act-late"] = {"deviceId": reg1["deviceId"], "expiresAt": utc_now() - dt.timedelta(seconds=1)}

        # Wrong device -> 409
        code, _ = self._req(
            "POST",
            "/api/device/ack",
            {"v": 1, "id": "act-ok", "status": "succeeded"},
            {"X-Cortana-Device": reg2["deviceId"], "X-Cortana-Device-Key": reg2["deviceKey"]},
        )
        self.assertEqual(code, 409)

        # Valid ack -> 204
        code, _ = self._req(
            "POST",
            "/api/device/ack",
            {"v": 1, "id": "act-ok", "status": "succeeded"},
            {"X-Cortana-Device": reg1["deviceId"], "X-Cortana-Device-Key": reg1["deviceKey"]},
        )
        self.assertEqual(code, 204)

        # Replay/duplicate ack -> 409
        code, _ = self._req(
            "POST",
            "/api/device/ack",
            {"v": 1, "id": "act-ok", "status": "succeeded"},
            {"X-Cortana-Device": reg1["deviceId"], "X-Cortana-Device-Key": reg1["deviceKey"]},
        )
        self.assertEqual(code, 409)

        # Late ack -> 409
        code, _ = self._req(
            "POST",
            "/api/device/ack",
            {"v": 1, "id": "act-late", "status": "failed"},
            {"X-Cortana-Device": reg1["deviceId"], "X-Cortana-Device-Key": reg1["deviceKey"]},
        )
        self.assertEqual(code, 409)

    def test_location_city_state_freshness_opt_out_and_session_isolation(self):
        reg = self._register()
        dh = {"X-Cortana-Device": reg["deviceId"], "X-Cortana-Device-Key": reg["deviceKey"]}
        # Raw coords rejected
        code, _ = self._req(
            "POST",
            "/api/device/context",
            {"v": 1, "sessionId": "sess-1", "consent": True, "location": {"city": "Norfolk", "region": "VA", "lat": 36.8, "observedAt": iso_utc(utc_now())}},
            dh,
        )
        self.assertEqual(code, 400)
        # Stale >5m rejected
        code, _ = self._req(
            "POST",
            "/api/device/context",
            {"v": 1, "sessionId": "sess-1", "consent": True, "location": {"city": "Norfolk", "region": "VA", "observedAt": iso_utc(utc_now() - dt.timedelta(minutes=6))}},
            dh,
        )
        self.assertEqual(code, 400)
        # Future >30s rejected
        code, _ = self._req(
            "POST",
            "/api/device/context",
            {"v": 1, "sessionId": "sess-1", "consent": True, "location": {"city": "Norfolk", "region": "VA", "observedAt": iso_utc(utc_now() + dt.timedelta(seconds=45))}},
            dh,
        )
        self.assertEqual(code, 400)
        # Valid city + state accepted
        code, _ = self._req(
            "POST",
            "/api/device/context",
            {"v": 1, "sessionId": "sess-1", "consent": True, "location": {"city": "Norfolk", "region": "VA", "observedAt": iso_utc(utc_now())}},
            dh,
        )
        self.assertEqual(code, 204)
        self.assertIn((reg["deviceId"], "sess-1"), STATE.location_by_scope)
        self.assertNotIn((reg["deviceId"], "sess-2"), STATE.location_by_scope)
        # Immediate opt-out clears session scope
        code, _ = self._req("POST", "/api/device/context", {"v": 1, "sessionId": "sess-1", "consent": False, "location": None}, dh)
        self.assertEqual(code, 204)
        self.assertNotIn((reg["deviceId"], "sess-1"), STATE.location_by_scope)

    def test_backward_compatibility_existing_routes(self):
        self.assertEqual(self._req("GET", "/api/status")[0], 200)
        self.assertEqual(self._req("GET", "/api/history")[0], 200)
        self.assertEqual(self._req("GET", "/api/sessions")[0], 200)
        code, _ = self._req("POST", "/api/chat", {"text": "hello", "source": "mobile", "speak": False}, {"X-Cortana-Request-Id": "0" * 32})
        self.assertEqual(code, 200)
        code, _ = self._req("POST", "/api/chat", {"text": "hello"}, {"X-Cortana-Request-Id": "BAD-ID"})
        self.assertEqual(code, 400)


if __name__ == "__main__":
    unittest.main(verbosity=2)
