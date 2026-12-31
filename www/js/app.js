(() => {
  const STORAGE_KEY = "cortana_mobile_pairing_v1";
  const VOICE_KEY = "cortana_mobile_speak_v1";
  const api = window.CORTANA_API;

  const $ = (id) => document.getElementById(id);
  const el = {
    screenPair: $("screen-pair"),
    screenChat: $("screen-chat"),
    btnScanQr: $("btn-scan-qr"),
    scannerBox: $("scanner-box"),
    qrVideo: $("qr-video"),
    scannerStatus: $("scanner-status"),
    btnStopScan: $("btn-stop-scan"),
    btnToggleManual: $("btn-toggle-manual"),
    manualForm: $("manual-form"),
    inputUrl: $("input-url"),
    inputToken: $("input-token"),
    pairError: $("pair-error"),
    statusOrb: $("status-orb"),
    statusText: $("status-text"),
    chatSerial: $("chat-serial"),
    connDot: $("conn-dot"),
    connLabel: $("conn-label"),
    voiceState: $("voice-state"),
    telemetry1: $("telemetry-line1"),
    telemetry2: $("telemetry-line2"),
    btnRefresh: $("btn-refresh"),
    btnVoiceToggle: $("btn-voice-toggle"),
    btnOpenSettings: $("btn-open-settings"),
    settingsBackdrop: $("settings-backdrop"),
    btnCloseSettings: $("btn-close-settings"),
    btnOpenPrefs: $("btn-open-prefs"),
    prefsBackdrop: $("prefs-backdrop"),
    btnClosePrefs: $("btn-close-prefs"),
    btnOpenAlarms: $("btn-open-alarms"),
    alarmsBackdrop: $("alarms-backdrop"),
    btnCloseAlarms: $("btn-close-alarms"),
    btnChats: $("btn-chats"),
    chatsBackdrop: $("chats-backdrop"),
    btnCloseChats: $("btn-close-chats"),
    btnNewChat: $("btn-new-chat"),
    chatsList: $("chats-list"),
    chatsError: $("chats-error"),
    metaUrl: $("meta-url"),
    metaToken: $("meta-token"),
    metaVersion: $("meta-version"),
    btnReconnect: $("btn-reconnect"),
    btnUnpair: $("btn-unpair"),
    chatLog: $("chat-log"),
    emptyState: $("empty-state"),
    toast: $("toast"),
    chatInput: $("chat-input"),
    btnSend: $("btn-send"),
    btnMic: $("btn-mic"),
    btnStopVoice: $("btn-stop-voice")
  };

  let pairing = loadPairing();
  let speakReplies = localStorage.getItem(VOICE_KEY) !== "false";
  let handsFreeEnabled = localStorage.getItem("cortana_hands_free") !== "false";
  let ws = null;
  let reconnectTimer = null;
  let scanStream = null;
  let scanTimer = null;
  let activeRecorder = null;
  let currentAudio = null;
  let streamingNode = null;
  let sending = false;
  let syncingHistory = false;
  let historySyncFinished = Promise.resolve();

  let audioQueue = [];
  let audioQueuePlaying = false;
  let audioChunksReceivedForTurn = false;

  function resetAudioQueue() {
    audioQueue = [];
    audioQueuePlaying = false;
    audioChunksReceivedForTurn = false;
    if (currentAudio) {
      try { currentAudio.pause(); } catch (_) {}
      currentAudio = null;
    }
  }

  function enqueueAudioWav(base64Wav) {
    if (!base64Wav) return;
    audioChunksReceivedForTurn = true;
    audioQueue.push(base64Wav);
    if (!audioQueuePlaying) drainAudioQueue();
  }

  function drainAudioQueue() {
    if (audioQueue.length === 0) {
      audioQueuePlaying = false;
      currentAudio = null;
      return;
    }
    audioQueuePlaying = true;
    const nextB64 = audioQueue.shift();
    try {
      const a = new Audio(`data:audio/wav;base64,${nextB64}`);
      currentAudio = a;
      a.onended = () => drainAudioQueue();
      a.onerror = () => drainAudioQueue();
      const p = a.play();
      if (p && typeof p.catch === "function") p.catch(() => drainAudioQueue());
    } catch (_) {
      drainAudioQueue();
    }
  }

  let lastHistorySyncAt = 0;

  function loadPairing() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      return obj && obj.url && obj.token ? obj : null;
    } catch (_) {
      return null;
    }
  }


  function syncWidgetPrefs() {
    try {
      if (window.CortanaWidget && typeof window.CortanaWidget.saveConfig === "function") {
        try {
          window.CortanaWidget.saveConfig(
            pairing ? pairing.url : "",
            pairing ? pairing.token : "",
            Boolean(speakReplies),
            Boolean(handsFreeEnabled)
          );
        } catch (_) {
          window.CortanaWidget.saveConfig(
            pairing ? pairing.url : "",
            pairing ? pairing.token : "",
            Boolean(speakReplies)
          );
        }
      }
    } catch (_) {}
  }

  function savePairing(p) {
    pairing = { url: api.normalizeUrl(p.url), token: String(p.token).trim(), version: p.version || "" };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(pairing));
    syncWidgetPrefs();
  }

  function clearPairing() {
    pairing = null;
    localStorage.removeItem(STORAGE_KEY);
    syncWidgetPrefs();
    disconnectWs();
  }

  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.toast.classList.add("hidden"), 2400);
  }

  function setError(msg) {
    if (!msg) {
      el.pairError.textContent = "";
      el.pairError.classList.add("hidden");
      return;
    }
    el.pairError.textContent = msg;
    el.pairError.classList.remove("hidden");
  }

  function setConn(state, label) {
    el.connDot.dataset.conn = state;
    el.connLabel.innerHTML = `<span class="conn-dot" id="conn-dot" data-conn="${state}"></span> ${label}`;
    el.connDot = el.connLabel.querySelector(".conn-dot");
  }

  function setCortanaState(state) {
    const s = ["idle", "listening", "thinking", "speaking"].includes(state) ? state : "idle";
    el.statusOrb.dataset.state = s;
    el.statusText.textContent = s === "idle" ? "READY" : s.toUpperCase();
  }

  function updateVoiceToggleUI() {
    el.btnVoiceToggle.textContent = speakReplies ? "Voice: ON" : "Voice: OFF";
    el.btnVoiceToggle.classList.toggle("toggle-on", speakReplies);
    el.btnVoiceToggle.setAttribute("aria-pressed", String(speakReplies));
  }

  function switchScreen(name) {
    el.screenPair.classList.toggle("active", name === "pair");
    el.screenChat.classList.toggle("active", name === "chat");
  }

  function stopCurrentAudio() {
    if (currentAudio) {
      currentAudio.pause();
      currentAudio = null;
    }
    el.voiceState.textContent = "Voice · ready";
    if (el.statusOrb.dataset.state === "speaking") setCortanaState("idle");
  }

  function playBase64Wav(b64) {
    if (!b64) return;
    stopCurrentAudio();
    try {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: "audio/wav" });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      currentAudio = audio;
      setCortanaState("speaking");
      el.voiceState.textContent = "Voice · speaking";
      audio.onended = () => {
        URL.revokeObjectURL(url);
        if (currentAudio === audio) {
          currentAudio = null;
          el.voiceState.textContent = "Voice · ready";
          setCortanaState("idle");
        }
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        el.voiceState.textContent = "Voice · playback error";
      };
      audio.play().catch(() => showToast("Tap Reply Audio to play voice"));
    } catch (_) {
      showToast("Invalid audio payload");
    }
  }

  function appendMessage(role, text, audioBase64 = null) {
    el.emptyState.classList.add("hidden");
    const item = document.createElement("div");
    item.className = `msg ${role === "user" ? "user" : "assistant"}`;

    const head = document.createElement("div");
    head.className = "msg-role";
    const label = document.createElement("span");
    label.textContent = role === "user" ? "You" : "Cortana";
    head.appendChild(label);

    if (role !== "user" && audioBase64) {
      const play = document.createElement("button");
      play.type = "button";
      play.className = "play-btn";
      play.textContent = "Play";
      play.addEventListener("click", () => playBase64Wav(audioBase64));
      head.appendChild(play);
    }

    const body = document.createElement("div");
    body.className = "msg-body";
    body.textContent = text || "";

    item.appendChild(head);
    item.appendChild(body);
    el.chatLog.appendChild(item);
    el.chatLog.scrollTop = el.chatLog.scrollHeight;
    return { item, body, head };
  }

  function renderHistory(messages) {
    el.chatLog.querySelectorAll(".msg").forEach((n) => n.remove());
    if (!Array.isArray(messages) || messages.length === 0) {
      el.emptyState.classList.remove("hidden");
      return;
    }
    el.emptyState.classList.add("hidden");
    for (const m of messages) {
      appendMessage(m.role || "assistant", m.text || m.content || "", m.audioBase64 || null);
    }
  }

  function updateSettingsMeta() {
    if (!pairing) return;
    el.metaUrl.textContent = pairing.url;
    el.metaToken.textContent = pairing.token.length > 8 ? `${pairing.token.slice(0, 4)}…${pairing.token.slice(-4)}` : "••••";
    el.metaVersion.textContent = pairing.version || "Connected";
  }

  let httpReachable = false;
  let wsEverOpened = false;
  let statusPollTimer = null;

  function applyStatusTelemetry(status) {
    if (!status) return;
    if (status.version) {
      pairing.version = status.version;
      savePairing(pairing);
      el.chatSerial.textContent = `SMART AI // ${status.serial || status.version} • MIRROR`;
    }
    if (status.contextSummary) {
      el.telemetry2.textContent = status.contextSummary;
    } else if (status.telemetry && typeof status.telemetry === "object") {
      const t = status.telemetry;
      const parts = [t.context, t.gpu ? `GPU ${t.gpu}` : "", t.vram ? `VRAM ${t.vram}` : ""].filter(Boolean);
      if (parts.length) el.telemetry2.textContent = parts.join(" · ");
    } else if (status.model) {
      el.telemetry2.textContent = `Model: ${status.model}`;
    }
  }

  async function refreshHttpStatus({ silent = true } = {}) {
    if (!pairing) return false;
    try {
      const status = await api.fetchStatus(pairing.url, pairing.token);
      httpReachable = true;
      applyStatusTelemetry(status);
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        setConn("http", "Connected · HTTP");
        el.telemetry1.textContent = "Ready · connected via HTTP";
      }
      return true;
    } catch (err) {
      httpReachable = false;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        setConn("offline", "Offline");
        el.telemetry1.textContent = "PC unreachable";
      }
      if (!silent) showToast(err.message || "Could not reach PC");
      return false;
    }
  }

  async function syncHistory({ silent = true, force = false } = {}) {
    if (force && syncingHistory) await historySyncFinished;
    if (!pairing || sending || activeRecorder || syncingHistory) return false;
    const now = Date.now();
    if (!force && now - lastHistorySyncAt < 2000) return false;
    syncingHistory = true;
    let finishHistorySync;
    historySyncFinished = new Promise(resolve => { finishHistorySync = resolve; });
    if (el.btnRefresh) {
      el.btnRefresh.disabled = true;
      el.btnRefresh.textContent = "Syncing…";
    }
    try {
      const hist = await api.fetchHistory(pairing.url, pairing.token);
      const list = Array.isArray(hist && hist.messages) ? hist.messages : hist;
      renderHistory(list);
      lastHistorySyncAt = Date.now();
      httpReachable = true;
      if (!silent) showToast("Chat synced");
      return true;
    } catch (err) {
      if (!silent) showToast(err.message || "Could not load history");
      return false;
    } finally {
      syncingHistory = false;
      finishHistorySync();
      if (el.btnRefresh) {
        el.btnRefresh.disabled = false;
        el.btnRefresh.textContent = "Refresh";
      }
    }
  }

  let v03RefreshUi = () => {};

  function handleAppResume() {
    v03RefreshUi();
    if (!pairing || !el.screenChat.classList.contains("active")) return;
    refreshHttpStatus({ silent: true });
    syncHistory({ silent: true });
    if (!ws || (ws.readyState !== WebSocket.OPEN && ws.readyState !== WebSocket.CONNECTING)) {
      connectWs();
    }
  }

  async function enterChat() {
    syncWidgetPrefs();
    if (!pairing) return switchScreen("pair");
    switchScreen("chat");
    updateSettingsMeta();
    updateVoiceToggleUI();
    const ok = await refreshHttpStatus({ silent: false });
    if (ok) {
      await syncHistory({ silent: true, force: true });
    }
    connectWs();
    clearInterval(statusPollTimer);
    statusPollTimer = setInterval(() => {
      if (!ws || ws.readyState !== WebSocket.OPEN) refreshHttpStatus({ silent: true });
    }, 15000);
  }

  function disconnectWs() {
    clearTimeout(reconnectTimer);
    clearInterval(statusPollTimer);
    statusPollTimer = null;
    if (ws) {
      ws.onclose = null;
      ws.close();
      ws = null;
    }
  }

  function connectWs() {
    clearTimeout(reconnectTimer);
    if (ws) {
      ws.onclose = null;
      ws.close();
      ws = null;
    }
    if (!pairing) return;
    if (!httpReachable) setConn("reconnecting", "Connecting…");
    try {
      ws = new WebSocket(api.wsUrl(pairing.url, pairing.token));
    } catch (_) {
      setConn(httpReachable ? "http" : "offline", httpReachable ? "Connected · HTTP" : "Offline");
      return;
    }

    ws.onopen = () => {
      wsEverOpened = true;
      setConn("online", "Mirrored · live");
      el.telemetry1.textContent = "Ready · live two-way mirror active";
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === "snapshot") {
          const snap = msg.data && Array.isArray(msg.data.messages) ? msg.data.messages : (Array.isArray(msg.data) ? msg.data : null);
          if (snap && !sending && !activeRecorder) {
            renderHistory(snap);
            lastHistorySyncAt = Date.now();
          }
        } else if (msg.type === "state") {
          setCortanaState(msg.state || "idle");
        } else if (msg.type === "message" && msg.text) {
          if (msg.source === "mobile" && sending) return;
          appendMessage(msg.role || "assistant", msg.text, msg.audioBase64 || null);
          if (msg.role === "assistant" && msg.audioBase64 && speakReplies) {
            playBase64Wav(msg.audioBase64);
          }
        } else if (msg.type === "telemetry" && msg.summary) {
          el.telemetry2.textContent = msg.summary;
        } else if (msg.type === "error" && msg.message) {
          showToast(msg.message);
        }
      } catch (_) {}
    };

    ws.onclose = () => {
      if (httpReachable) {
        setConn("http", "Connected · HTTP");
        el.telemetry1.textContent = "Ready · connected via HTTP";
      } else {
        setConn("offline", "Offline");
      }
      // Retry quickly if WS previously worked; otherwise check quietly every 15s.
      reconnectTimer = setTimeout(connectWs, wsEverOpened ? 4000 : 15000);
    };

    ws.onerror = () => {
      if (!httpReachable) setConn("offline", "Offline");
    };
  }

  async function tryConnect(url, token) {
    setError("");
    const cleanUrl = api.normalizeUrl(url);
    const cleanToken = String(token || "").trim();
    if (!cleanUrl || !cleanToken) {
      setError("Both PC address and pairing token are required.");
      return;
    }
    try {
      const status = await api.fetchStatus(cleanUrl, cleanToken);
      savePairing({ url: cleanUrl, token: cleanToken, version: status.version || "" });
      stopScanner();
      await enterChat();
    } catch (err) {
      setError(`Connection failed: ${err.message}`);
    }
  }

  function parseQrPayload(raw) {
    const trimmed = String(raw || "").trim();
    try {
      const obj = JSON.parse(trimmed);
      if (obj.url && obj.token) return { url: obj.url, token: obj.token };
    } catch (_) {}
    if (trimmed.includes("token=")) {
      try {
        const u = new URL(trimmed);
        const token = u.searchParams.get("token");
        u.searchParams.delete("token");
        if (token) return { url: u.origin + u.pathname.replace(/\/$/, ""), token };
      } catch (_) {}
    }
    return null;
  }

  async function startScanner() {
    setError("");
    if (!("BarcodeDetector" in window)) {
      el.manualForm.classList.remove("hidden");
      setError("Camera QR detector is unavailable in this browser. Paste your URL and token below (works natively inside the Android APK).");
      return;
    }
    try {
      scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      el.qrVideo.srcObject = scanStream;
      await el.qrVideo.play();
      el.scannerBox.classList.remove("hidden");
      const detector = new BarcodeDetector({ formats: ["qr_code"] });
      scanTimer = setInterval(async () => {
        if (!scanStream) return;
        try {
          const codes = await detector.detect(el.qrVideo);
          if (codes.length > 0) {
            const parsed = parseQrPayload(codes[0].rawValue);
            if (parsed) {
              el.scannerStatus.textContent = "QR DETECTED · CONNECTING…";
              await tryConnect(parsed.url, parsed.token);
            }
          }
        } catch (_) {}
      }, 300);
    } catch (err) {
      setError(`Camera unavailable: ${err.message}`);
    }
  }

  function stopScanner() {
    clearInterval(scanTimer);
    scanTimer = null;
    if (scanStream) {
      scanStream.getTracks().forEach((t) => t.stop());
      scanStream = null;
    }
    el.qrVideo.srcObject = null;
    el.scannerBox.classList.add("hidden");
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = String(reader.result || "");
        const idx = result.indexOf(",");
        resolve(idx >= 0 ? result.slice(idx + 1) : result);
      };
      reader.onerror = () => reject(reader.error || new Error("Failed to read audio"));
      reader.readAsDataURL(blob);
    });
  }

  function isBrainReachable() {
    return Boolean(httpReachable || (ws && ws.readyState === WebSocket.OPEN));
  }

  async function sendText() {
    const text = el.chatInput.value.trim();
    if (!text || sending) return;
    sending = true;
    el.chatInput.value = "";
    appendMessage("user", text);

    // Local-first fast path: single execution authority per turn.
    // A matched local command (succeeded, denied, or failed) MUST NEVER be retried through the server.
    const wb = window.CortanaWidget;
    if (wb && typeof wb.tryLocalCommand === "function") {
      try {
        const localRes = JSON.parse(wb.tryLocalCommand(text) || "{}");
        if (localRes && localRes.matched) {
          const replyText = localRes.reply || (localRes.status === "succeeded" ? "Done." : `Local action ${localRes.status || "failed"}.`);
          appendMessage("assistant", replyText);
          const msLabel = typeof localRes.latencyMs === "number" ? ` · ${localRes.latencyMs}ms` : "";
          el.telemetry1.textContent = `Local · ${localRes.status || "done"}${msLabel}`;
          sending = false;
          setCortanaState("idle");
          v03RefreshUi();
          return;
        }
      } catch (_) {}
    }

    if (!pairing) {
      appendMessage("assistant", "Not paired with a Windows Cortana PC. Local phone commands still work.");
      sending = false;
      setCortanaState("idle");
      return;
    }

    streamingNode = appendMessage("assistant", "");
    setCortanaState("thinking");
    el.telemetry1.textContent = "Thinking · routed through Windows Cortana…";
    const srvStart = Date.now();

    try {
      const res = await api.sendChat(pairing.url, pairing.token, text, {
        speak: speakReplies,
        onDelta: (_chunk, full) => {
          if (streamingNode) streamingNode.body.textContent = full;
          el.chatLog.scrollTop = el.chatLog.scrollHeight;
        }
      });
      const srvMs = Math.max(0, Date.now() - srvStart);
      if (wb && typeof wb.recordServerLatency === "function") {
        try { wb.recordServerLatency(srvMs); } catch (_) {}
      }
      if (streamingNode && res.reply) streamingNode.body.textContent = res.reply;
      if (res.audioBase64) {
        if (streamingNode) {
          const play = document.createElement("button");
          play.type = "button";
          play.className = "play-btn";
          play.textContent = "Play";
          play.addEventListener("click", () => playBase64Wav(res.audioBase64));
          streamingNode.head.appendChild(play);
        }
        if (speakReplies) playBase64Wav(res.audioBase64);
      }
      el.telemetry1.textContent = "Ready · live two-way mirror active";
      v03RefreshUi();
    } catch (err) {
      if (streamingNode) streamingNode.body.textContent = `[Connection error: ${err.message}]`;
      showToast(err.message);
    } finally {
      sending = false;
      streamingNode = null;
      if (el.statusOrb.dataset.state === "thinking") setCortanaState("idle");
    }
  }

  async function toggleMic() {
    if (activeRecorder) {
      el.btnMic.classList.remove("recording");
      el.btnMic.textContent = "Push to talk";
      el.voiceState.textContent = "Voice · checking offline command…";
      setCortanaState("thinking");
      try {
        const wav = await activeRecorder.stop();
        activeRecorder = null;

        // Local-first offline transcription & command routing for in-app PTT.
        // Single execution authority: if matched locally (even if denied/failed), NEVER retry on server.
        const wb = window.CortanaWidget;
        let offlineTranscript = "";
        if (wb && typeof wb.tryLocalVoiceWav === "function") {
          try {
            const wavB64 = await blobToBase64(wav);
            const localRes = JSON.parse(wb.tryLocalVoiceWav(wavB64) || "{}");
            offlineTranscript = (localRes && localRes.transcript) ? String(localRes.transcript).trim() : "";
            if (localRes && localRes.matched) {
              if (offlineTranscript) appendMessage("user", offlineTranscript);
              const replyText = localRes.reply || (localRes.status === "succeeded" ? "Done." : `Local action ${localRes.status || "failed"}.`);
              appendMessage("assistant", replyText);
              const msLabel = typeof localRes.latencyMs === "number" ? ` · ${localRes.latencyMs}ms` : "";
              el.telemetry1.textContent = `Local voice · ${localRes.status || "done"}${msLabel}`;
              el.voiceState.textContent = "Voice · ready";
              v03RefreshUi();
              return;
            }
          } catch (_) {}
        }

        if (!pairing || !isBrainReachable()) {
          if (offlineTranscript) appendMessage("user", offlineTranscript);
          appendMessage(
            "assistant",
            "Cortana's PC is unreachable right now. I can still handle alarms, timers, reminders, flashlight, volume, DND, and opening apps."
          );
          el.telemetry1.textContent = "Offline · local actions only";
          el.voiceState.textContent = "Voice · ready";
          return;
        }

        el.voiceState.textContent = "Voice · transcribing on PC…";
        const srvStart = Date.now();
        const res = await api.sendVoiceWav(pairing.url, pairing.token, wav, { speak: speakReplies });
        const srvMs = Math.max(0, Date.now() - srvStart);
        if (wb && typeof wb.recordServerLatency === "function") {
          try { wb.recordServerLatency(srvMs); } catch (_) {}
        }
        if (res.transcript) appendMessage("user", res.transcript);
        if (res.reply) appendMessage("assistant", res.reply, res.audioBase64 || null);
        if (res.audioBase64 && speakReplies) playBase64Wav(res.audioBase64);
        else el.voiceState.textContent = "Voice · ready";
        el.telemetry1.textContent = "Ready · live two-way mirror active";
        v03RefreshUi();
      } catch (err) {
        showToast(err.message || "Voice upload failed");
        el.voiceState.textContent = "Voice · ready";
      } finally {
        if (el.statusOrb.dataset.state === "thinking") setCortanaState("idle");
      }
      return;
    }

    stopCurrentAudio();
    try {
      activeRecorder = await window.CortanaWav.startRecording();
      el.btnMic.classList.add("recording");
      el.btnMic.textContent = "Finish & send";
      el.voiceState.textContent = "Voice · listening (16 kHz)";
      setCortanaState("listening");
    } catch (err) {
      showToast(`Mic error: ${err.message}`);
    }
  }

  // Wire events
  el.btnScanQr.addEventListener("click", startScanner);
  el.btnStopScan.addEventListener("click", stopScanner);
  el.btnToggleManual.addEventListener("click", () => el.manualForm.classList.toggle("hidden"));
  el.manualForm.addEventListener("submit", (e) => {
    e.preventDefault();
    tryConnect(el.inputUrl.value, el.inputToken.value);
  });

  el.btnSend.addEventListener("click", sendText);
  el.chatInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendText();
    }
  });

  el.btnMic.addEventListener("click", toggleMic);
  el.btnStopVoice.addEventListener("click", () => {
    stopCurrentAudio();
    if (activeRecorder) toggleMic();
  });

  if (el.btnRefresh) {
    el.btnRefresh.addEventListener("click", () => {
      refreshHttpStatus({ silent: true });
      syncHistory({ silent: false, force: true });
    });
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") handleAppResume();
  });
  window.addEventListener("focus", handleAppResume);
  window.addEventListener("pageshow", handleAppResume);

  el.btnVoiceToggle.addEventListener("click", () => {
    speakReplies = !speakReplies;
    localStorage.setItem(VOICE_KEY, String(speakReplies));
    updateVoiceToggleUI();
    if (!speakReplies) stopCurrentAudio();
  });

  el.btnOpenSettings.addEventListener("click", () => {
    updateSettingsMeta();
    el.settingsBackdrop.classList.remove("hidden");
  });
  el.btnCloseSettings.addEventListener("click", () => el.settingsBackdrop.classList.add("hidden"));
  el.btnReconnect.addEventListener("click", () => {
    el.settingsBackdrop.classList.add("hidden");
    enterChat();
  });
  el.btnUnpair.addEventListener("click", () => {
    el.settingsBackdrop.classList.add("hidden");
    clearPairing();
    setError("");
    switchScreen("pair");
  });

  let chatMutationPending = false;
  async function mutateChat(action) {
    if (chatMutationPending) return;
    if (sending || activeRecorder) {
      showChatsError("Cortana is busy. Try again after her response.");
      return;
    }
    chatMutationPending = true;
    showChatsError("");
    try {
      await action();
    } finally {
      chatMutationPending = false;
    }
  }

  function showChatsError(message) {
    el.chatsError.textContent = message || "";
    el.chatsError.classList.toggle("hidden", !message);
  }

  async function openChatsDrawer() {
    if (!pairing || !el.chatsBackdrop) return;
    el.chatsBackdrop.classList.remove("hidden");
    showChatsError("");
    el.chatsList.innerHTML = '<div class="chats-empty">Loading conversations…</div>';
    try {
      const data = await api.fetchSessions(pairing.url, pairing.token);
      if (data && data.unsupported) {
        el.chatsList.innerHTML = '<div class="chats-empty">Update PC Cortana to enable conversation switching.</div>';
        return;
      }
      const sessions = Array.isArray(data) ? data : (data.sessions || []);
      const activeId = data && data.activeId ? data.activeId : "";
      if (sessions.length === 0) {
        el.chatsList.innerHTML = '<div class="chats-empty">No saved conversations yet.</div>';
        return;
      }
      el.chatsList.innerHTML = "";
      for (const s of sessions) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chat-item" + (s.id === activeId ? " active" : "");
        const title = document.createElement("span");
        title.textContent = s.title || s.id || "Conversation";
        btn.appendChild(title);
        if (s.updatedAt || s.messageCount !== undefined) {
          const meta = document.createElement("span");
          meta.className = "chat-item-meta";
          const parts = [];
          if (s.messageCount !== undefined) parts.push(`${s.messageCount} msgs`);
          if (s.updatedAt) parts.push(String(s.updatedAt).slice(0, 16).replace("T", " "));
          meta.textContent = parts.join(" · ");
          btn.appendChild(meta);
        }
        btn.addEventListener("click", () => mutateChat(async () => {
          try {
            const res = await api.selectSession(pairing.url, pairing.token, s.id);
            if (res && res.unsupported) {
              showChatsError("Conversation unavailable. Close and reopen Chats to refresh.");
              return;
            }
            el.chatsBackdrop.classList.add("hidden");
            await syncHistory({ silent: false, force: true });
          } catch (err) {
            showChatsError(err.message === "HTTP 409" ? "Cortana is busy. Try again after her response." : `Switch failed: ${err.message}`);
          }
        }));
        el.chatsList.appendChild(btn);
      }
    } catch (err) {
      el.chatsList.textContent = "";
      showChatsError(`Failed to load: ${err.message}`);
    }
  }

  if (el.btnChats) el.btnChats.addEventListener("click", openChatsDrawer);
  if (el.btnCloseChats) el.btnCloseChats.addEventListener("click", () => el.chatsBackdrop.classList.add("hidden"));
  if (el.btnNewChat) {
    el.btnNewChat.addEventListener("click", () => mutateChat(async () => {
      if (!pairing) return;
      try {
        const res = await api.newSession(pairing.url, pairing.token);
        if (res && res.unsupported) {
          showChatsError("Update PC Cortana to start new chats.");
          return;
        }
        el.chatsBackdrop.classList.add("hidden");
        await syncHistory({ silent: false, force: true });
      } catch (err) {
        showChatsError(err.message === "HTTP 409" ? "Cortana is busy. Try again after her response." : `New chat failed: ${err.message}`);
      }
    }));
  }

  syncWidgetPrefs();
  if (pairing) enterChat();
  else switchScreen("pair");

  // --- Mobile v0.3.2: Clean Settings/Alarms tabs, live perm badges, wake-word errors & auto-register ---
  function initV03Controls() {
    const tActions = document.getElementById("toggle-phone-actions");
    const tLoc = document.getElementById("toggle-location-opt-in");
    const tFastPath = document.getElementById("toggle-local-fast-path");
    const tWake = document.getElementById("toggle-wake-word");
    const tMute = document.getElementById("toggle-mute");
    const dStatus = document.getElementById("meta-device-status");
    const wStatus = document.getElementById("meta-wake-status");
    const btnAlarmPerm = document.getElementById("btn-perm-alarm");
    const btnDndPerm = document.getElementById("btn-perm-dnd");
    const btnAlarmsOpenPerm = document.getElementById("btn-alarms-open-perm");
    const badgeAlarm = document.getElementById("badge-perm-alarm");
    const badgeDnd = document.getElementById("badge-perm-dnd");
    const alarmsPermWarn = document.getElementById("alarms-perm-warn");
    const btnRetryReg = document.getElementById("btn-retry-register");
    const alarmBanner = document.getElementById("alarm-banner");
    const alarmBannerText = document.getElementById("alarm-banner-text");
    const btnAlarmStop = document.getElementById("btn-alarm-stop");
    const btnAlarmSnooze = document.getElementById("btn-alarm-snooze");
    const alarmsList = document.getElementById("alarms-list");
    const alarmAddForm = document.getElementById("alarm-add-form");
    const inputAlarmTime = document.getElementById("input-alarm-time");
    const inputAlarmLabel = document.getElementById("input-alarm-label");
    const alarmsError = document.getElementById("alarms-error");

    const wb = window.CortanaWidget;
    let autoRegAttempted = false;

    function setBadge(elBadge, allowed) {
      if (!elBadge) return;
      elBadge.textContent = allowed ? "Allowed" : "Denied";
      elBadge.classList.toggle("allowed", Boolean(allowed));
      elBadge.classList.toggle("denied", !allowed);
    }

    function showAlarmsError(msg) {
      if (!alarmsError) return;
      alarmsError.textContent = msg || "";
      alarmsError.classList.toggle("hidden", !msg);
    }

    function refreshDeviceUi({ tryAutoRegister = false } = {}) {
      if (!wb || typeof wb.getDeviceStateJson !== "function") {
        if (dStatus) dStatus.textContent = "Browser mock";
        if (wStatus) wStatus.textContent = "Browser mock";
        return;
      }
      try {
        const st = JSON.parse(wb.getDeviceStateJson() || "{}");
        if (tActions) tActions.checked = !!st.phoneActionsEnabled;
        if (tLoc) tLoc.checked = !!st.locationOptIn;
        if (tFastPath) tFastPath.checked = st.localFastPathEnabled !== false;
        if (tWake) tWake.checked = !!st.wakeWordEnabled;
        if (tMute) tMute.checked = !!st.muted;

        setBadge(badgeAlarm, !!st.exactAlarmAllowed);
        setBadge(badgeDnd, !!st.dndAllowed);
        if (alarmsPermWarn) alarmsPermWarn.classList.toggle("hidden", !!st.exactAlarmAllowed);

        if (wStatus) {
          const wsCode = st.wakeWordStatus || (st.wakeWordEnabled ? "listening" : "stopped");
          if (st.wakeWordError) {
            wStatus.textContent = `${wsCode}: ${st.wakeWordError}`;
          } else if (wsCode === "listening") {
            wStatus.textContent = "Listening";
          } else if (wsCode === "starting") {
            wStatus.textContent = "Starting…";
          } else if (wsCode === "muted") {
            wStatus.textContent = "Muted";
          } else {
            wStatus.textContent = "Off";
          }
        }

        if (dStatus) {
          if (!st.phoneActionsEnabled) dStatus.textContent = "Off";
          else if (st.registered) dStatus.textContent = `Registered (${(st.actions || []).length} actions)`;
          else dStatus.textContent = st.lastError ? `Error (${st.lastError})` : "Not registered";
        }

        if (tryAutoRegister && st.phoneActionsEnabled && !st.registered && pairing && !autoRegAttempted) {
          if (typeof wb.registerDeviceAsync === "function") {
            autoRegAttempted = true;
            wb.registerDeviceAsync();
            setTimeout(() => refreshDeviceUi({ tryAutoRegister: false }), 1200);
          }
        }

        const latEl = document.getElementById("meta-latency-status");
        if (latEl) {
          const lm = st.lastLocalLatencyMs >= 0 ? `${st.lastLocalLatencyMs}ms` : "—";
          const sm = st.lastServerLatencyMs >= 0 ? `${st.lastServerLatencyMs}ms` : "—";
          const auth = st.lastExecutionAuthority && st.lastExecutionAuthority !== "none" ? ` [${st.lastExecutionAuthority}]` : "";
          latEl.textContent = `${lm} / ${sm}${auth}`;
        }
      } catch (_) {}
    }

    function refreshAlarmsUi() {
      if (!wb || typeof wb.listAlarmsJson !== "function") {
        if (alarmsList) alarmsList.innerHTML = '<div class="chats-empty">Native alarms run inside the Android APK.</div>';
        return;
      }
      try {
        const data = JSON.parse(wb.listAlarmsJson() || "{}");
        if (alarmsPermWarn) alarmsPermWarn.classList.toggle("hidden", !!data.exactAllowed);
        if (alarmBanner && alarmBannerText) {
          if (data.ringingId) {
            alarmBannerText.textContent = `ALARM // ${data.ringingLabel || "Cortana Alarm"}`;
            alarmBanner.classList.remove("hidden");
          } else {
            alarmBanner.classList.add("hidden");
          }
        }
        if (alarmsList) {
          const active = (data.alarms || []).filter((a) => a && a.enabled);
          alarmsList.innerHTML = "";
          if (active.length === 0) {
            alarmsList.innerHTML = '<div class="chats-empty">No active Cortana alarms.</div>';
            return;
          }
          for (const a of active) {
            const row = document.createElement("div");
            row.className = "meta-row";
            const label = document.createElement("span");
            const timeStr = (a.hour >= 0 && a.minute >= 0)
              ? `${String(a.hour).padStart(2, "0")}:${String(a.minute).padStart(2, "0")}`
              : "Snooze";
            label.textContent = a.label ? `${timeStr} — ${a.label}` : timeStr;
            const btn = document.createElement("button");
            btn.className = "unsc-btn unsc-btn-sm";
            btn.type = "button";
            btn.textContent = "Cancel";
            btn.addEventListener("click", () => {
              wb.cancelAlarm(a.id);
              refreshAlarmsUi();
            });
            row.appendChild(label);
            row.appendChild(btn);
            alarmsList.appendChild(row);
          }
        }
      } catch (_) {}
    }

    v03RefreshUi = () => {
      refreshDeviceUi({ tryAutoRegister: false });
      refreshAlarmsUi();
    };

    if (el.btnOpenPrefs && el.prefsBackdrop) {
      el.btnOpenPrefs.addEventListener("click", () => {
        autoRegAttempted = false;
        refreshDeviceUi({ tryAutoRegister: true });
        el.prefsBackdrop.classList.remove("hidden");
      });
    }
    if (el.btnClosePrefs && el.prefsBackdrop) {
      el.btnClosePrefs.addEventListener("click", () => el.prefsBackdrop.classList.add("hidden"));
    }

    if (el.btnOpenAlarms && el.alarmsBackdrop) {
      el.btnOpenAlarms.addEventListener("click", () => {
        showAlarmsError("");
        refreshDeviceUi({ tryAutoRegister: false });
        refreshAlarmsUi();
        el.alarmsBackdrop.classList.remove("hidden");
      });
    }
    if (el.btnCloseAlarms && el.alarmsBackdrop) {
      el.btnCloseAlarms.addEventListener("click", () => el.alarmsBackdrop.classList.add("hidden"));
    }

    if (alarmAddForm && inputAlarmTime) {
      alarmAddForm.addEventListener("submit", (e) => {
        e.preventDefault();
        showAlarmsError("");
        const val = String(inputAlarmTime.value || "").trim();
        const m = val.match(/^(\d{1,2}):(\d{2})$/);
        if (!m) {
          showAlarmsError("Pick a valid alarm time.");
          return;
        }
        const hour = parseInt(m[1], 10);
        const minute = parseInt(m[2], 10);
        const label = inputAlarmLabel ? inputAlarmLabel.value.trim() : "";
        if (!wb || typeof wb.scheduleAlarm !== "function") {
          showAlarmsError("Native alarms require the Android APK.");
          return;
        }
        try {
          const res = JSON.parse(wb.scheduleAlarm(hour, minute, label) || "{}");
          if (res.status === "succeeded") {
            if (inputAlarmLabel) inputAlarmLabel.value = "";
            showToast(`Alarm set for ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`);
            refreshAlarmsUi();
          } else {
            showAlarmsError(res.error || `Could not set alarm (${res.status || "failed"}).`);
          }
        } catch (err) {
          showAlarmsError("Could not schedule alarm.");
        }
      });
    }

    if (tActions) tActions.addEventListener("change", () => {
      if (wb && typeof wb.setPhoneActionsEnabled === "function") wb.setPhoneActionsEnabled(tActions.checked);
      setTimeout(() => refreshDeviceUi({ tryAutoRegister: false }), 700);
    });
    if (tLoc) tLoc.addEventListener("change", () => {
      if (wb && typeof wb.setLocationOptIn === "function") wb.setLocationOptIn(tLoc.checked, "");
      refreshDeviceUi();
    });
    if (tFastPath) tFastPath.addEventListener("change", () => {
      if (wb && typeof wb.setLocalFastPathEnabled === "function") wb.setLocalFastPathEnabled(tFastPath.checked);
      refreshDeviceUi();
    });
    if (tWake) tWake.addEventListener("change", () => {
      if (wb && typeof wb.setWakeWordEnabled === "function") wb.setWakeWordEnabled(tWake.checked);
      refreshDeviceUi();
      setTimeout(refreshDeviceUi, 1000);
      setTimeout(refreshDeviceUi, 2500);
    });
    if (tMute) tMute.addEventListener("change", () => {
      if (wb && typeof wb.setMuted === "function") wb.setMuted(tMute.checked);
      refreshDeviceUi();
    });
    if (btnRetryReg) btnRetryReg.addEventListener("click", () => {
      if (wb && typeof wb.registerDeviceAsync === "function") {
        wb.registerDeviceAsync();
        setTimeout(refreshDeviceUi, 900);
      }
    });
    const openAlarmPerm = () => {
      if (wb && typeof wb.requestExactAlarmPermission === "function") wb.requestExactAlarmPermission();
    };
    if (btnAlarmPerm) btnAlarmPerm.addEventListener("click", openAlarmPerm);
    if (btnAlarmsOpenPerm) btnAlarmsOpenPerm.addEventListener("click", openAlarmPerm);
    if (btnDndPerm) btnDndPerm.addEventListener("click", () => {
      if (wb && typeof wb.requestDndPermission === "function") wb.requestDndPermission();
    });
    if (btnAlarmStop) btnAlarmStop.addEventListener("click", () => {
      if (wb && typeof wb.dismissAlarm === "function") wb.dismissAlarm();
      refreshAlarmsUi();
    });
    if (btnAlarmSnooze) btnAlarmSnooze.addEventListener("click", () => {
      if (wb && typeof wb.snoozeAlarm === "function") wb.snoozeAlarm();
      refreshAlarmsUi();
    });

    refreshDeviceUi({ tryAutoRegister: true });
    refreshAlarmsUi();
    setInterval(refreshAlarmsUi, 2000);
  }
  initV03Controls();

  function updateOfflineBanner() {
    const ob = document.getElementById("offline-banner");
    if (!ob) return;
    ob.classList.toggle("hidden", navigator.onLine !== false);
  }
  window.addEventListener("online", updateOfflineBanner);
  window.addEventListener("offline", updateOfflineBanner);
  updateOfflineBanner();
})();
