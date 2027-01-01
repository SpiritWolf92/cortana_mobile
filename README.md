# Cortana Mobile Companion (Phase 2)

Ready-to-build **Capacitor 6 Android APK project** styled after the desktop UNSC Cortana HUD (`SMART AI // CTN 2198-5`). It acts as a live two-way voice + text mirror of your Windows Cortana app over LAN or standalone Tailscale — no 3D rendering on mobile.

## What's Inside

- `www/index.html` & `www/css/style.css` — UNSC slate-navy HUD (`#04141d` / `#07202c` / `#2c6d80` / `#45d6ee`), hexagonal crest, concentric `READY` orb, transcript console, `Send` / `Push to talk` / `Stop voice`, telemetry strip, and slim live update banner.
- `www/js/api.js` — Single-file API contract client matching Mobile Link Phase 1. Edit this file only if Charlie renames any route.
- `www/js/wav.js` — Pure client-side **16 kHz mono 16-bit PCM WAV** recorder for `WhisperSession`.
- `www/js/updater.js` — Built-in GitHub Releases live update checker (`SpiritWolf92/cortana_mobile`), auto-checks on launch and adds a **Check for updates** button in the **Update** tab.
- `www/js/app.js` — QR pairing (`BarcodeDetector` + manual URL/token fallback), WebSocket mirror with auto-reconnect, SSE/JSON chat handling, WAV voice upload + Kokoro base64 playback, and one-tap **Get Tailscale** Play Store link.
- `package.json` & `capacitor.config.json` — Capacitor 6 config with `cleartext: true` for LAN and Tailscale `100.x.x.x` HTTP endpoints.
- `.github/workflows/build-apk.yml` — Compiles the `.apk` automatically on GitHub Actions, signs with your persistent keystore when secrets are configured, and publishes a **GitHub Release** whenever you push a `v*` tag.
- `mock_server.py` — Local test server simulating Phase 1 endpoints, Bearer auth (`401`/`200`), SSE streaming chat, and WAV header validation.

## Live Updates Without Breaking Your Pairing

1. **Flip the repo to Public** (safe—it only holds the UI client, no PC data or tokens) so the in-app checker can read `releases/latest` without tokens.
2. **One-time persistent signing key** (so updates install *over* the old APK without forcing an uninstall or wiping your saved QR pairing):
   ```powershell
   keytool -genkey -v -keystore cortana-signing.keystore -alias cortana -keyalg RSA -keysize 2048 -validity 10000
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("cortana-signing.keystore")) | Set-Clipboard
   ```
   Add 4 secrets under GitHub **Settings → Secrets and variables → Actions**:
   - `KEYSTORE_BASE64` — pasted Base64 string from clipboard
   - `KEYSTORE_PASSWORD` — keystore password you chose
   - `KEY_ALIAS` — `cortana`
   - `KEY_PASSWORD` — key password you chose
3. **Publishing a new update:** Bump `APP_VERSION` in `www/js/updater.js`, commit, then run:
   ```powershell
   git tag v0.2.0
   git push origin main --tags
   ```
   GitHub Actions builds the signed APK, attaches it to the new **Release**, and your phone pops up **UPDATE AVAILABLE // v0.2.0** automatically.

## Phase 1 API Contract (for Charlie)

All HTTP endpoints require `Authorization: Bearer <token>` and should return `401` on missing/invalid tokens.

| Route | Method | Request | Response |
| --- | --- | --- | --- |
| `/api/status` | `GET` | — | JSON `{ state, version, model, voiceEnabled, telemetry }` |
| `/api/history` | `GET` | — | JSON `{ messages: [{ role, text, timestamp }] }` |
| `/api/chat` | `POST` | JSON `{ text, source: "mobile", speak }` | `text/event-stream` SSE (`data: {"delta":"..."}` / `{"reply":"...","audioBase64":"..."}` / `[DONE]`) **or** JSON `{ reply, audioBase64? }` |
| `/api/voice/in` | `POST` | Raw `audio/wav` (**16 kHz mono 16-bit PCM**) | JSON `{ transcript, reply, audioBase64? }` (route Kokoro WAV back to phone when `speak=true`, not PC speakers) |
| `/ws/mirror` | `WS` | Query `?token=<token>` | JSON frames for `state`, `message`, `telemetry`, `error` |

## v0.3.3 — Terminal & Alarm Console

- The app starts on the CTN 2198-5 terminal: **Initialize Link** opens pairing or the connected mirror; **Offline Console** intentionally makes no PC chat or voice requests. Settings retains Mobile Link; Update has its own tab.
- Native alarms support edit/delete, enable/disable, weekly repetition and per-day overrides, skip/undo next occurrence, native system alarm ringtone selection, per-alarm media gain, snooze and vibration. Existing v0.3.2 alarms migrate without changing identity; no repeat selection means the next occurrence only. Android's exact-alarm permission is required. Test reboot and time-zone behavior on the target phone.
- Spotify is an opt-in deep-link only. The system alarm tone always starts independently. Android/Spotify can restrict launching the player from a background service; a notification action offers a manual open, and playback is never claimed or assumed.
- Wake word model is pinned to Sherpa-ONNX 2.0.4; the generated single-token label and all BPE tokens are checked in CI and again before JNI initialization. First widget capture now stops after 1.3 seconds of silence, or 3.5 seconds without speech; the generation guard and manual stop remain.
- Check Settings permissions and test wake word, in-app and widget PTT, flashlight/DND, regular PC chat, alarms and their ringtone after installing. Android hardware acceptance is distinct from CI and DOM tests.

Run regression checks: `python tests/test_v033.py`, existing protocol/offline/v0.3.2 suites, and `npm install && npm run test:ui`. The UI test runs the actual app JavaScript with a mocked native bridge. The recurrence test runs the actual pure Java calendar calculation; the native Android bridge still requires Gradle and device tests.


## v0.3.4 — Wake & Alarm Integrity

- Existing local commands and scheduled alarms retain their offline execution. AM/PM punctuation and Spotify HTTPS playlist/track URLs are normalized before validation. A successful local offline widget command stops the follow-up loop; PC-connected conversational follow-ups remain.
- For non-command voice, the mobile app sends a locally recognized transcript as an authenticated /api/chat turn. Only unusable or unavailable local ASR falls back to the original WAV endpoint, before any server send; post-send retries are prohibited.
- Full-screen ringing screen (UNSC Hub), usable when locked via Android full-screen alarm permission, with pulsing orb, time, label, Snooze and Dismiss. Android can choose a heads-up notification while unlocked; the alarm remains native even if display permission is denied. Manage the permission in Settings.
- Spotify playlist autoplay uses the official App Remote SDK, not a deep link. **Setup required:** create a personal Spotify developer application, register the Android package and matching signing fingerprint, add redirect URI `cortana-mobile://spotify-callback`, then Settings > Spotify alarm playback > Connect. Enter its public client ID and explicitly approve control in Spotify. No secret or token is collected by this project. The ringing activity requests playback only with a configured, previously authorized connection. The local ringtone starts first; it is silenced only after the intended context and active playback are observed. If Spotify cannot play or the alarm screen is unavailable, the system ringtone remains. Actual Spotify playback still requires real phone authorization/acceptance.
- Wake detection uses the original pinned KWS model and a measured threshold adjustment (0.25 → 0.20; same score and trailing blanks). Exact bundled model tested with native Sherpa 2.0.4 on synthetic speech: previously 1/5 positive speakers, now 2/5; no triggers in 18 similar negative samples for this setting. Synthetic test is not proof of real voice recognition. Settings shows mic activity and Android-silenced/absent samples, not recorded speech; the recorder releases before an activated command, pauses during in-app PTT/playback, and re-arms. Native phone testing essential.
- Original cyan orb adaptive and legacy launcher icon. UNSC Hub on non-conversational screens, CTN designation on conversation only.
- Regression gate `python tests/test_v034.py` tests the actual Java command parser and URL validator with a minimal JSONObject stub; previous tests preserved. Full Gradle build and signed artifact still require Actions; real Android lock-screen, KWS, Spotify, and online/offline acceptance remain separate.

- Conversation drawer/status/history reads now have a 10-second deadline; timed-out mutations are not replayed. Failed chat list requests expose Retry, and stale history responses cannot overwrite a newly selected session.

## v0.3.8 — UNSC startup and Schedule reliability

- Terminal diagnostics with configurable operator callsign and decorative masked password; actual Core auth and process-shared local speech initialization.
- Native exact countdown timers with alarm-ring service, stop action, offline ringing and notification/permission feedback. Long-press duplicates an alarm disabled by default; local skip-next voice targets one repeating alarm.
- Persistent offline checklists, local MP3 alarm tones, validated YouTube opens by explicit tap, and Spotify playback verification with system tone fallback. Online media playback depends on the installed app/account/network; no remote audio extraction or guaranteed autoplay.
- Scoped device registration, 401 re-registration without replay, originating HTTP-stream actions, safe noise-only filtering, natural flashlight aliases, city/state-only context after explicit consent, and accurate battery optimization badge.
- Device acceptance is still required after CI: actual ringing, reboot, permissions, wake, media playback and location permission/freshness/opt-out.

## v0.3.9 — Terminal polish

Removes redundant landing labels and Lists shortcut (Lists remains inside Schedule). The boot panel uses natural scrollable flow instead of flex compression; real Chromium geometry tests verify five viewports. Initialize Link and Offline Console remain disabled until real speech warmup and the link probe finish. If speech fails explicitly, local text-only Schedule access and retry remain available without falsely asserting voice readiness. No changes to native schedule, auth, or Core.
