#!/usr/bin/env python3
"""
Local mock server simulating Cortana Mobile Link Phase 1 (Windows desktop bridge).

Usage:
  python3 mock_server.py --port 8765 --token test-token-123

Endpoints covered:
  GET  /api/status       (Bearer auth -> 401/200)
  GET  /api/history      (Bearer auth -> 401/200)
  POST /api/chat         (Bearer auth -> SSE streaming text/event-stream or JSON)
  POST /api/voice/in     (Bearer auth -> validates 16 kHz mono 16-bit PCM WAV header)
  GET  /ws/mirror        (optional ?token= WebSocket mirror check placeholder note)
"""
import argparse
import base64
import json
import struct
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse


def make_silence_wav(duration_sec=0.1, sample_rate=16000):
    num_samples = int(duration_sec * sample_rate)
    data = b"\x00\x00" * num_samples
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        36 + len(data),
        b"WAVE",
        b"fmt ",
        16,
        1,
        1,
        sample_rate,
        sample_rate * 2,
        2,
        16,
        b"data",
        len(data),
    )
    return header + data


def validate_wav(raw: bytes):
    if len(raw) < 44:
        return False, "Payload smaller than 44-byte WAV header"
    riff, _file_size, wave = struct.unpack_from("<4sI4s", raw, 0)
    if riff != b"RIFF" or wave != b"WAVE":
        return False, "Missing RIFF/WAVE header"
    fmt_id, fmt_size, audio_fmt, channels, sample_rate, _byte_rate, _block_align, bits = struct.unpack_from(
        "<4sIHHIIHH", raw, 12
    )
    if fmt_id != b"fmt " or fmt_size < 16:
        return False, "Invalid fmt chunk"
    if audio_fmt != 1:
        return False, f"Expected PCM format 1, got {audio_fmt}"
    if channels != 1:
        return False, f"Expected mono (1 channel), got {channels}"
    if sample_rate != 16000:
        return False, f"Expected 16000 Hz sample rate, got {sample_rate}"
    if bits != 16:
        return False, f"Expected 16-bit PCM, got {bits}"
    return True, {
        "audioFormat": audio_fmt,
        "channels": channels,
        "sampleRate": sample_rate,
        "bitsPerSample": bits,
        "bytes": len(raw),
    }


def make_handler(expected_token: str):
    history = [
        {
            "role": "assistant",
            "text": "Mobile Link mock bridge online. Ready for API verification.",
            "timestamp": time.strftime("%H:%M:%S"),
        }
    ]

    class CortanaMockHandler(BaseHTTPRequestHandler):
        def _send_cors(self):
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

        def _check_auth(self):
            auth = self.headers.get("Authorization", "")
            if auth == f"Bearer {expected_token}":
                return True
            self.send_response(401)
            self._send_cors()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"error": "Unauthorized"}).encode("utf-8"))
            return False

        def _write_json(self, code: int, payload: dict):
            body = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self._send_cors()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self):
            self.send_response(204)
            self._send_cors()
            self.end_headers()

        def do_GET(self):
            parsed = urlparse(self.path)
            if not self._check_auth():
                return

            if parsed.path == "/api/status":
                self._write_json(
                    200,
                    {
                        "state": "ready",
                        "version": "mock-phase1",
                        "model": "llama-server (mock)",
                        "voiceEnabled": True,
                        "telemetry": {
                            "gpu": "16%",
                            "vram": "6945/16376 MiB",
                            "cpu": "0.0%",
                            "ram": "10574 MiB",
                            "firstToken": "0.33 s",
                            "context": "3153/4100 tokens",
                        },
                    },
                )
                return

            if parsed.path == "/api/history":
                self._write_json(200, {"messages": history})
                return

            self._write_json(404, {"error": f"Unknown route: {parsed.path}"})

        def do_POST(self):
            parsed = urlparse(self.path)
            qs = parse_qs(parsed.query)
            if not self._check_auth():
                return

            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length > 0 else b""

            if parsed.path == "/api/chat":
                try:
                    data = json.loads(raw.decode("utf-8")) if raw else {}
                except json.JSONDecodeError:
                    self._write_json(400, {"error": "Invalid JSON"})
                    return

                text = str(data.get("text", "")).strip()
                speak = bool(data.get("speak", False))
                history.append({"role": "user", "text": text, "timestamp": time.strftime("%H:%M:%S")})
                reply = f"Copy that. Received: {text}"
                history.append({"role": "assistant", "text": reply, "timestamp": time.strftime("%H:%M:%S")})

                if data.get("stream", True):
                    self.send_response(200)
                    self._send_cors()
                    self.send_header("Content-Type", "text/event-stream")
                    self.send_header("Cache-Control", "no-cache")
                    self.end_headers()

                    chunks = ["Copy that. ", f"Received: {text}"]
                    for chunk in chunks:
                        line = f"data: {json.dumps({'delta': chunk})}\n\n".encode("utf-8")
                        self.wfile.write(line)
                        self.wfile.flush()

                    final_obj = {"reply": reply}
                    if speak:
                        final_obj["audioBase64"] = base64.b64encode(make_silence_wav()).decode("ascii")
                    self.wfile.write(f"data: {json.dumps(final_obj)}\n\n".encode("utf-8"))
                    self.wfile.write(b"data: [DONE]\n\n")
                    self.wfile.flush()
                    return

                resp = {"reply": reply}
                if speak:
                    resp["audioBase64"] = base64.b64encode(make_silence_wav()).decode("ascii")
                self._write_json(200, resp)
                return

            if parsed.path == "/api/voice/in":
                ok, info = validate_wav(raw)
                if not ok:
                    self._write_json(400, {"error": info})
                    return
                speak = qs.get("speak", ["true"])[0].lower() != "false"
                resp = {
                    "transcript": "(mock whisper transcript)",
                    "reply": "Voice packet verified: 16 kHz mono 16-bit PCM.",
                    "wav": info,
                }
                if speak:
                    resp["audioBase64"] = base64.b64encode(make_silence_wav()).decode("ascii")
                self._write_json(200, resp)
                return

            self._write_json(404, {"error": f"Unknown route: {parsed.path}"})

        def log_message(self, fmt, *args):
            sys.stderr.write(f"[mock_server] {fmt % args}\n")

    return CortanaMockHandler


def main():
    parser = argparse.ArgumentParser(description="Cortana Mobile Link Phase 1 Mock Server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--token", default="test-token-123")
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), make_handler(args.token))
    print(f"Mock server listening on http://{args.host}:{args.port} (token={args.token})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
