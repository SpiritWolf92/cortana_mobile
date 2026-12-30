# Cortana Mobile Companion (Phase 2)

Ready-to-build **Capacitor 6 Android APK project** styled after the desktop UNSC Cortana HUD (`SMART AI // CTN 0452-9`). It acts as a live two-way voice + text mirror of your Windows Cortana app over LAN or standalone Tailscale — no 3D rendering on mobile.

## What's Inside

- `www/index.html` & `www/css/style.css` — UNSC slate-navy HUD (`#04141d` / `#07202c` / `#2c6d80` / `#45d6ee`), hexagonal crest, concentric `READY` orb, transcript console, `Send` / `Push to talk` / `Stop voice`, and bottom telemetry strip.
- `www/js/api.js` — Single-file API contract client matching Mobile Link Phase 1. Edit this file only if Charlie renames any route.
- `www/js/wav.js` — Pure client-side **16 kHz mono 16-bit PCM WAV** recorder for `WhisperSession`.
- `www/js/app.js` — QR pairing (`BarcodeDetector` + manual URL/token fallback), WebSocket mirror with auto-reconnect, SSE/JSON chat handling, WAV voice upload + Kokoro base64 playback, and one-tap **Get Tailscale** Play Store link.
- `package.json` & `capacitor.config.json` — Capacitor 6 config with `cleartext: true` for LAN and Tailscale `100.x.x.x` HTTP endpoints.
- `.github/workflows/build-apk.yml` — Compiles the debug `.apk` automatically on GitHub Actions (zero Android Studio install required).
- `mock_server.py` — Local test server simulating Phase 1 endpoints, Bearer auth (`401`/`200`), SSE streaming chat, and WAV header validation.

## Build the APK (No Android Studio Needed)

1. Unzip this folder and push it to a new GitHub repository (public or private).
2. Open the repo on GitHub → **Actions** tab → select **Build Cortana Mobile APK** → click **Run workflow** (it also runs automatically on push to `main`).
3. Wait ~2 minutes for the job to finish.
4. Download the **Cortana-Mobile-debug.apk** artifact, unzip it on your Android phone, and sideload the `.apk` (allow "Install unknown apps" if prompted).

## Pairing Flow

1. On Windows Cortana, open the **Dependencies** tab and click **Install Remote Pairing (Tailscale)** (one-time).
2. On Android, tap **Get Tailscale** inside the app if you don't have it installed yet, and sign in to the same Tailscale account.
3. Open the Cortana mobile app, scan the QR code from the desktop app (or paste the URL and token manually), and start chatting.

QR payload format expected from Phase 1:
```json
{"url":"http://100.x.x.x:PORT","token":"<32-byte-random-token>","v":1}
```

## Phase 1 API Contract (for Charlie)

All HTTP endpoints require `Authorization: Bearer <token>` and should return `401` on missing/invalid tokens.

| Route | Method | Request | Response |
| --- | --- | --- | --- |
| `/api/status` | `GET` | — | JSON `{ state, version, model, voiceEnabled, telemetry }` |
| `/api/history` | `GET` | — | JSON `{ messages: [{ role, text, timestamp }] }` |
| `/api/chat` | `POST` | JSON `{ text, source: "mobile", speak }` | `text/event-stream` SSE (`data: {"delta":"..."}` / `{"reply":"...","audioBase64":"..."}` / `[DONE]`) **or** JSON `{ reply, audioBase64? }` |
| `/api/voice/in` | `POST` | Raw `audio/wav` (**16 kHz mono 16-bit PCM**) | JSON `{ transcript, reply, audioBase64? }` (route Kokoro WAV back to phone when `speak=true`, not PC speakers) |
| `/ws/mirror` | `WS` | Query `?token=<token>` | JSON frames for `state`, `message`, `telemetry`, `error` |

## Local Verification with `mock_server.py`

```bash
python3 mock_server.py --port 8765 --token test-token-123
```

Then open `www/index.html` or point `curl` / automated tests at `http://127.0.0.1:8765` with `Authorization: Bearer test-token-123`.
