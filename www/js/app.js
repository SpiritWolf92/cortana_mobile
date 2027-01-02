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
  let offlineMode = false;
  let connState = "offline", turnState = "idle";
  let speakReplies = localStorage.getItem(VOICE_KEY) !== "false";
  let handsFreeEnabled = localStorage.getItem("cortana_hands_free") !== "false";
  let ws = null;
  let reconnectTimer = null;
  let scanStream = null;
  let scanTimer = null;
  let activeRecorder = null;
  let startingRecorder=false;
  let currentAudio = null;
  let nativeFeedback = {state:"idle",level:0};
  let currentAudioMeter = null;
  let streamingNode = null;
  let sending = false;
  let syncingHistory = false;
  let historySyncFinished = Promise.resolve();
  let historyEpoch=0, chatsLoadEpoch=0;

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
      currentAudioMeter = null;
      if (turnState === "speaking") setCortanaState("idle");
      return;
    }
    audioQueuePlaying = true;
    const nextB64 = audioQueue.shift();
    try {
      currentAudioMeter = window.CortanaVoiceFeedback.pcmMeter(Uint8Array.from(atob(nextB64), c => c.charCodeAt(0)));
      const a = new Audio(`data:audio/wav;base64,${nextB64}`);
      currentAudio = a;
      setCortanaState("speaking");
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

  let coreReadiness = "unknown";
  function coreStatusLabel() {
    return coreReadiness === "ready" ? "Ready · Core model loaded" : coreReadiness === "not_ready" ? "Connected · Core not initialized" : "Connected · Core readiness unconfirmed";
  }
  function renderUnifiedStatus() {
    const online = !offlineMode && ["http","online"].includes(connState);
    const feedback = window.CortanaVoiceFeedback.select({state:turnState,level:0}, nativeFeedback);
    const state = feedback.state !== "idle" ? feedback.state : (online ? (coreReadiness === "ready" ? "ready" : "warming") : "offline");
    el.statusOrb.dataset.state = state === "ready" ? "idle" : state;
    el.statusText.textContent = state.toUpperCase();
    const desc = state === "offline"
      ? (connState === "reconnecting" && !offlineMode ? "Connecting… · local actions ready" : "Offline · local actions ready")
      : (state === "ready" || state === "warming") ? coreStatusLabel() : state[0].toUpperCase()+state.slice(1);
    const dot=document.createElement("span");dot.className="conn-dot";dot.id="conn-dot";dot.dataset.conn=state;
    el.connLabel.replaceChildren(dot, document.createTextNode(" "+desc));
    el.connDot=dot;
    const prefsCore=$("prefs-core-readiness");if(prefsCore)prefsCore.textContent=online?coreStatusLabel():(connState==="reconnecting"&&!offlineMode?"Connecting…":"Offline");
    $("landing-link").textContent = online ? "PC LINK: " + (coreReadiness === "ready" ? "CORE READY" : coreReadiness === "not_ready" ? "CORE NOT INITIALIZED" : "CHECKING CORE") : "PC LINK: OFFLINE / NOT INITIALIZED";
  }
  function setConn(state, _label) { connState = offlineMode ? "offline" : state; renderUnifiedStatus();
    if(connState==="http"||connState==="online"){window.CortanaLists?.sync?.();window.CortanaCommands?.sync?.();}
  }
  window.CortanaEcosystem?.configure(()=>pairing?{url:pairing.url,token:pairing.token,online:!offlineMode&&Boolean(httpReachable||(ws&&ws.readyState===WebSocket.OPEN))}:null);
  function setCortanaState(state) {
    turnState = ["idle","listening","thinking","speaking"].includes(state) ? state : "idle";
    renderUnifiedStatus();
    refreshVoiceFeedback();
  }

  function refreshVoiceFeedback() {
    if (document.hidden) return;
    const previous = nativeFeedback.state;
    try {
      const snapshot=JSON.parse(window.CortanaWidget?.getVoiceFeedbackJson?.() || "{}");
      nativeFeedback = window.CortanaVoiceFeedback.normalize(snapshot);
      const routeEl=$("meta-native-voice-route");
      if(routeEl) routeEl.textContent=String(snapshot.route||"none").replace(/_/g," ")+(snapshot.httpCode?" · HTTP "+snapshot.httpCode:"");
    }
    catch (_) { nativeFeedback = {state:"idle",level:0}; }
    if (previous !== nativeFeedback.state) renderUnifiedStatus();
    const webLevel = turnState === "listening" ? (activeRecorder?.getLevel?.() || 0)
      : turnState === "speaking" && currentAudio && !currentAudio.paused && currentAudioMeter
        ? currentAudioMeter(currentAudio.currentTime) : 0;
    const feedback = window.CortanaVoiceFeedback.select({state:turnState,level:webLevel},nativeFeedback);
    el.statusOrb.style.setProperty("--voice-level", String(feedback.level));
    window.CortanaShow?.updateVoiceFeedback?.(feedback);
  }
  setInterval(refreshVoiceFeedback, 80);

  function updateVoiceToggleUI() {
    el.btnVoiceToggle.textContent = speakReplies ? "Voice: ON" : "Voice: OFF";
    el.btnVoiceToggle.classList.toggle("toggle-on", speakReplies);
    el.btnVoiceToggle.setAttribute("aria-pressed", String(speakReplies));
  }

  function switchScreen(name) {
    $("screen-landing").classList.toggle("active", name === "landing");
    el.screenPair.classList.toggle("active", name === "pair");
    el.screenChat.classList.toggle("active", name === "chat");
  }

  function pauseWake(paused) {
    try { window.CortanaWidget?.setWakePaused?.(paused); } catch (_) {}
  }

  function stopCurrentAudio() {
    if (currentAudio) {
      currentAudio.pause();
      currentAudio = null;
      currentAudioMeter = null;
    }
    if(!activeRecorder)pauseWake(false);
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
      currentAudioMeter = window.CortanaVoiceFeedback.pcmMeter(bytes);
      pauseWake(true);
      currentAudio = audio;
      setCortanaState("speaking");
      el.voiceState.textContent = "Voice · speaking";
      audio.onended = () => {
        URL.revokeObjectURL(url);
        if (currentAudio === audio) {
          currentAudio = null;
          pauseWake(false);
          el.voiceState.textContent = "Voice · ready";
          setCortanaState("idle");
        }
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        if (currentAudio === audio) { currentAudio=null; currentAudioMeter=null; setCortanaState("idle"); if(!activeRecorder)pauseWake(false); }
        el.voiceState.textContent = "Voice · playback error";
      };
      audio.play().catch(() => {if(currentAudio===audio){currentAudio=null;currentAudioMeter=null;setCortanaState("idle");if(!activeRecorder)pauseWake(false);}URL.revokeObjectURL(url);showToast("Tap Reply Audio to play voice");});
    } catch (_) {
      pauseWake(false);showToast("Invalid audio payload");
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

  function annotateLocal(message, result) {
    const info=document.createElement("small");info.className="msg-local";
    info.textContent="• Local"+(Number.isFinite(result.latencyMs)?" "+result.latencyMs+"ms":"")+" · "+(result.status||"completed");
    message.item.appendChild(info);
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
    if (!pairing) {
      el.metaUrl.textContent = "Unpaired"; el.metaToken.textContent = "—"; el.metaVersion.textContent = "Offline"; return;
    }
    el.metaUrl.textContent = pairing.url;
    el.metaToken.textContent = pairing.token.length > 8 ? `${pairing.token.slice(0, 4)}…${pairing.token.slice(-4)}` : "••••";
    el.metaVersion.textContent = pairing.version || "Connected";
  }

  let httpReachable = false;
  let wsEverOpened = false;
  let statusPollTimer = null;

  function applyStatusTelemetry(status) {
    if (!status) return;
    coreReadiness = status.ready === true ? "ready" : status.ready === false ? "not_ready" : "unknown";
    renderUnifiedStatus();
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
    if (!pairing || offlineMode) return false;
    const current = pairing;
    try {
      const status = await api.fetchStatus(current.url, current.token);
      if (offlineMode || !pairing || current.url !== pairing.url || current.token !== pairing.token) return false;
      httpReachable = true;
      if (document.visibilityState !== "hidden") window.CortanaWidget?.refreshLocationContext?.(false);
      applyStatusTelemetry(status);
      window.CortanaWidget?.setCoreStatusWidgetSnapshot?.(status.ready===true?"READY":status.ready===false?(["initializing","warming"].includes(status.state)?"INITIALIZING":"NOT READY"):"UNKNOWN");
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        setConn("http", "Connected · HTTP");
        el.telemetry1.textContent = coreStatusLabel();
      }
      return true;
    } catch (err) {
      if (!offlineMode && pairing && current.url===pairing.url && current.token===pairing.token) window.CortanaWidget?.setCoreStatusWidgetSnapshot?.(/HTTP 40[13]/.test(err.message||"")?"AUTH REQUIRED":/^HTTP /.test(err.message||"")?"UNKNOWN":"OFFLINE");
      httpReachable = false;
      coreReadiness = "unknown";
      renderUnifiedStatus();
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
    if (!pairing || offlineMode || sending || activeRecorder || syncingHistory) return false;
    const now = Date.now();
    if (!force && now - lastHistorySyncAt < 2000) return false;
    syncingHistory = true;
    const epoch=historyEpoch, paired=pairing;
    let finishHistorySync;
    historySyncFinished = new Promise(resolve => { finishHistorySync = resolve; });
    if (el.btnRefresh) {
      el.btnRefresh.disabled = true;
      el.btnRefresh.textContent = "Syncing…";
    }
    try {
      const hist = await api.fetchHistory(pairing.url, pairing.token);
      if(epoch!==historyEpoch||pairing!==paired||offlineMode)return false;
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
    if (!pairing || offlineMode || !el.screenChat.classList.contains("active")) return;
    refreshHttpStatus({ silent: true });
    syncHistory({ silent: true });
    if (!ws || (ws.readyState !== WebSocket.OPEN && ws.readyState !== WebSocket.CONNECTING)) {
      connectWs();
    }
  }

  async function enterChat() {
    offlineMode = false;
    window.CortanaWidget?.setCoreStatusWidgetPaused?.(false);
    syncWidgetPrefs();
    if (!pairing) return switchScreen("pair");
    switchScreen("chat");
    setConn("reconnecting", "Connecting…");
    updateSettingsMeta();
    updateVoiceToggleUI();
    const ok = await refreshHttpStatus({ silent: false });
    if (ok) {
      await syncHistory({ silent: true, force: true });
    }
    connectWs();
    clearInterval(statusPollTimer);
    statusPollTimer = setInterval(() => {
      refreshHttpStatus({ silent: true });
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
    if (offlineMode || !pairing) return;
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
      refreshHttpStatus({ silent: true });
      setConn("online", "Mirrored · live");
      el.telemetry1.textContent = coreStatusLabel();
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
        el.telemetry1.textContent = coreStatusLabel();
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
    return !offlineMode && Boolean(httpReachable || (ws && ws.readyState === WebSocket.OPEN));
  }

  // Native private registration is used only for this originating HTTP stream.
  function beginDeviceTurn(wb) {
    try {
      const scope=JSON.parse(wb?.prepareDeviceTurnJson?.() || "{}");
      if (!scope.requestId || !scope.deviceId || !scope.deviceKey) return {};
      return {requestId:scope.requestId, deviceId:scope.deviceId, deviceKey:scope.deviceKey,
        onDeviceAction:obj=>{ if(obj?.data) wb.handleTurnAction?.(scope.requestId,JSON.stringify(obj.data)); }};
    } catch (_) { return {}; }
  }
  function finishDeviceTurn(wb,turn) { if(turn?.requestId)wb?.finishDeviceTurn?.(turn.requestId); }
  function refreshUnauthorized(wb,turn,err) {
    if(turn?.requestId && /HTTP 401\b/.test(String(err?.message||""))) {
      try { if(wb?.refreshRejectedTurn?.(turn.requestId)) return "Device link refreshed. Send again when ready."; } catch (_) {}
    }
    return err?.message || "Connection failed";
  }

  let selectedImage=null,selectedImageUrl=null;
  function clearImage(){
    if(selectedImageUrl)URL.revokeObjectURL(selectedImageUrl);
    selectedImage=null;selectedImageUrl=null;
    if($("image-file"))$("image-file").value="";
    $("image-attachment")?.classList.add("hidden");
    $("image-preview")?.removeAttribute("src");
  }
  $("btn-attach-image")?.addEventListener("click",()=>{if(!sending)$("image-file")?.click();});
  $("btn-remove-image")?.addEventListener("click",clearImage);
  $("image-file")?.addEventListener("change",()=>{
    const f=$("image-file").files?.[0];if(!f)return;
    if(f.size>4*1024*1024||!["image/jpeg","image/png"].includes(f.type)){clearImage();showToast("Select a JPEG or PNG under 4 MB.");return;}
    if(selectedImageUrl)URL.revokeObjectURL(selectedImageUrl);
    selectedImage=f;selectedImageUrl=URL.createObjectURL(f);$("image-preview").src=selectedImageUrl;$("image-attachment").classList.remove("hidden");
  });
  async function sendSelectedImage(){
    if(sending||!selectedImage)return;
    const image=selectedImage,text=el.chatInput.value.trim()||"What do you see?",paired=pairing;
    sending=true;let turn={},message=null;const wb=window.CortanaWidget;
    try {
      if(!paired||offlineMode||!await refreshHttpStatus({silent:true})||coreReadiness!=="ready")throw Error("Core must be connected and initialized to process images.");
      const sessions=await api.fetchSessions(paired.url,paired.token);
      if(!pairing||pairing.url!==paired.url||pairing.token!==paired.token||!sessions.activeId)throw Error("Core conversation changed.");
      turn=beginDeviceTurn(wb);
      const user=appendMessage("user",text+"\n[Image attachment]");
      const localUrl=URL.createObjectURL(image);const preview=document.createElement("img");
      preview.alt="Sent image";preview.style.maxWidth="100%";preview.style.maxHeight="180px";preview.onload=()=>URL.revokeObjectURL(localUrl);preview.src=localUrl;user.body.append(preview);
      clearImage();el.chatInput.value="";
      message=appendMessage("assistant","");setCortanaState("thinking");
      const result=await api.sendImageMessage(paired.url,paired.token,image,{...turn,text,speak:speakReplies,sessionId:sessions.activeId,onDelta:(_c,full)=>message.body.textContent=full});
      message.body.textContent=result.reply;
      if(result.audioBase64&&speakReplies)playBase64Wav(result.audioBase64);
    }catch(e){if(message)message.body.textContent="[Image delivery not confirmed. Check Core before retrying.]";showToast(e.message||"Image failed");}
    finally{finishDeviceTurn(wb,turn);sending=false;setCortanaState("idle");}
  }
  async function sendText() {
    if(selectedImage){await sendSelectedImage();return;}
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
          const message = appendMessage("assistant", replyText);
          annotateLocal(message, localRes);
          const msLabel = typeof localRes.latencyMs === "number" ? ` · ${localRes.latencyMs}ms` : "";
          el.telemetry1.textContent = `Local · ${localRes.status || "done"}${msLabel}`;
          sending = false;
          setCortanaState("idle");
          v03RefreshUi();
          return;
        }
      } catch (_) {
        appendMessage("assistant","Local command processing failed; not sent to the PC.");
        sending=false;setCortanaState("idle");return;
      }
    }

    if (!pairing || offlineMode || (!isBrainReachable() && !await refreshHttpStatus({silent:true}))) {
      appendMessage("assistant", "PC brain not connected. Local phone commands still work.");
      sending = false;
      setCortanaState("idle");
      return;
    }

    if (coreReadiness === "not_ready") {
      if (!await refreshHttpStatus({silent:true}) || coreReadiness !== "ready") {
        appendMessage("assistant", "Core is connected but its model is not ready. Initialize Core on the PC and try again.");
        sending=false;setCortanaState("idle");return;
      }
    }
    streamingNode = appendMessage("assistant", "");
    setCortanaState("thinking");
    el.telemetry1.textContent = "Thinking · routed through Windows Cortana…";
    const srvStart = Date.now();
    let deviceTurn = {};

    try {
      deviceTurn = beginDeviceTurn(wb);
      const res = await api.sendChat(pairing.url, pairing.token, text, {
        ...deviceTurn, speak: speakReplies,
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
      el.telemetry1.textContent = coreStatusLabel();
      v03RefreshUi();
    } catch (err) {
      const errorText = refreshUnauthorized(wb,deviceTurn,err);
      if (streamingNode) streamingNode.body.textContent = `[Connection error: ${errorText}]`;
      showToast(errorText);
    } finally {
      finishDeviceTurn(wb,deviceTurn);
      sending = false;
      streamingNode = null;
      if (el.statusOrb.dataset.state === "thinking") setCortanaState("idle");
    }
  }

  async function toggleMic() {
    if(offlineMode && window.CortanaTerminal && !window.CortanaTerminal.isSpeechReady()) { showToast("Local speech unavailable. Return to terminal and retry initialization.");return; }
    if(startingRecorder)return;
    if (activeRecorder) {
      el.btnMic.classList.remove("recording");
      el.btnMic.textContent = "Push to talk";
      el.voiceState.textContent = "Voice · checking offline command…";
      setCortanaState("thinking");
      let deviceTurn = {};
      const wb = window.CortanaWidget;
      try {
        const wav = await activeRecorder.stop();
        activeRecorder = null;

        // Local-first offline transcription & command routing for in-app PTT.
        // Single execution authority: if matched locally (even if denied/failed), NEVER retry on server.
        let offlineTranscript = "";
        if (wb && typeof wb.tryLocalVoiceWav === "function") {
          try {
            const wavB64 = await blobToBase64(wav);
            const localRes = JSON.parse(wb.tryLocalVoiceWav(wavB64) || "{}");
            offlineTranscript = (localRes && localRes.transcript) ? String(localRes.transcript).trim() : "";
            if (localRes && localRes.suppressed) {
              el.voiceState.textContent = "Voice · no speech detected"; return;
            }
            if (localRes && localRes.matched) {
              if (offlineTranscript) appendMessage("user", offlineTranscript);
              const replyText = localRes.reply || (localRes.status === "succeeded" ? "Done." : `Local action ${localRes.status || "failed"}.`);
              const message = appendMessage("assistant", replyText);
              annotateLocal(message, localRes);
              const msLabel = typeof localRes.latencyMs === "number" ? ` · ${localRes.latencyMs}ms` : "";
              el.telemetry1.textContent = `Local voice · ${localRes.status || "done"}${msLabel}`;
              el.voiceState.textContent = "Voice · ready";
              v03RefreshUi();
              return;
            }
          } catch (_) {
            appendMessage("assistant","Local voice processing failed; not sent to the PC.");
            el.voiceState.textContent="Voice · ready";return;
          }
        }

        if (!pairing || offlineMode || (!isBrainReachable() && !await refreshHttpStatus({silent:true}))) {
          if (offlineTranscript) appendMessage("user", offlineTranscript);
          appendMessage(
            "assistant",
            "Cortana's PC is unreachable right now. I can still handle alarms, timers, reminders, flashlight, volume, DND, and opening apps."
          );
          el.telemetry1.textContent = "Offline · local actions only";
          el.voiceState.textContent = "Voice · ready";
          return;
        }

        if (coreReadiness === "not_ready" && (!await refreshHttpStatus({silent:true}) || coreReadiness !== "ready")) {
          if (offlineTranscript) appendMessage("user",offlineTranscript);
          appendMessage("assistant","Core is connected but its model is not ready. Initialize Core on the PC and try again.");
          el.voiceState.textContent="Voice · ready";return;
        }
        el.voiceState.textContent = offlineTranscript ? "Voice · sending transcript…" : "Voice · transcribing on PC…";
        const srvStart = Date.now();
        deviceTurn = beginDeviceTurn(wb);
        const res = offlineTranscript
          ? await api.sendChat(pairing.url, pairing.token, offlineTranscript, { ...deviceTurn, speak: speakReplies })
          : await api.sendVoiceWav(pairing.url, pairing.token, wav, { ...deviceTurn, speak: speakReplies });
        const srvMs = Math.max(0, Date.now() - srvStart);
        if (wb && typeof wb.recordServerLatency === "function") {
          try { wb.recordServerLatency(srvMs); } catch (_) {}
        }
        if (offlineTranscript || res.transcript) appendMessage("user", offlineTranscript || res.transcript);
        if (res.reply) appendMessage("assistant", res.reply, res.audioBase64 || null);
        if (res.audioBase64 && speakReplies) playBase64Wav(res.audioBase64);
        else el.voiceState.textContent = "Voice · ready";
        el.telemetry1.textContent = coreStatusLabel();
        v03RefreshUi();
      } catch (err) {
        showToast(refreshUnauthorized(wb,deviceTurn,err));
        el.voiceState.textContent = "Voice · ready";
      } finally {
        finishDeviceTurn(wb,deviceTurn);
        if (!currentAudio) pauseWake(false);
        if (el.statusOrb.dataset.state === "thinking") setCortanaState("idle");
      }
      return;
    }

    stopCurrentAudio();
    startingRecorder=true;
    try {
      pauseWake(true);
      // Allow the native 100ms capture loop to relinquish its microphone.
      await new Promise(r=>setTimeout(r,200));
      activeRecorder = await window.CortanaWav.startRecording();
      el.btnMic.classList.add("recording");
      el.btnMic.textContent = "Finish & send";
      el.voiceState.textContent = "Voice · listening (16 kHz)";
      setCortanaState("listening");
    } catch (err) {
      pauseWake(false);
      showToast(`Mic error: ${err.message}`);
    } finally {startingRecorder=false;}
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
      v03RefreshUi();
      if (offlineMode || !pairing) return;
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
    syncWidgetPrefs();
    if (!speakReplies) stopCurrentAudio();
  });

  el.btnOpenSettings.addEventListener("click", () => {
    updateSettingsMeta();
    el.prefsBackdrop.classList.add("hidden");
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
    if (!el.chatsBackdrop) return;
    window.CortanaCommands?.reset?.();
    el.chatsBackdrop.classList.remove("hidden");
    if (offlineMode || !pairing) { el.chatsList.textContent="Current: Offline console"; showChatsError("Initialize PC Link to switch saved conversations."); return; }
    showChatsError("");
    const epoch=++chatsLoadEpoch,paired=pairing;
    el.chatsList.innerHTML = '<div class="chats-empty">Loading conversations…</div>';
    try {
      const data = await api.fetchSessions(pairing.url, pairing.token);
      if(epoch!==chatsLoadEpoch||paired!==pairing||el.chatsBackdrop.classList.contains("hidden"))return;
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
            el.chatsBackdrop.classList.add("hidden");historyEpoch++;
            await syncHistory({ silent: false, force: true });
          } catch (err) {
            showChatsError(err.message === "HTTP 409" ? "Cortana is busy. Try again after her response." : `Switch failed: ${err.message}`);
          }
        }));
        el.chatsList.appendChild(btn);
      }
    } catch (err) {
      if(epoch!==chatsLoadEpoch||paired!==pairing||el.chatsBackdrop.classList.contains("hidden"))return;
      el.chatsList.textContent = "";
      showChatsError(`Failed to load: ${err.message}`);
      const retry=document.createElement("button");retry.type="button";retry.className="unsc-btn btn-block";retry.textContent="Retry loading conversations";retry.addEventListener("click",openChatsDrawer);el.chatsList.appendChild(retry);
    }
  }

  if (el.btnChats) el.btnChats.addEventListener("click", openChatsDrawer);
  if (el.btnCloseChats) el.btnCloseChats.addEventListener("click", () => {chatsLoadEpoch++;el.chatsBackdrop.classList.add("hidden");});
  if (el.btnNewChat) {
    el.btnNewChat.addEventListener("click", () => mutateChat(async () => {
      if (!pairing) return;
      try {
        const res = await api.newSession(pairing.url, pairing.token);
        if (res && res.unsupported) {
          showChatsError("Update PC Cortana to start new chats.");
          return;
        }
        el.chatsBackdrop.classList.add("hidden");historyEpoch++;
        await syncHistory({ silent: false, force: true });
      } catch (err) {
        showChatsError(err.message === "HTTP 409" ? "Cortana is busy. Try again after her response." : `New chat failed: ${err.message}`);
      }
    }));
  }

  syncWidgetPrefs();
  updateVoiceToggleUI();
  switchScreen("landing");
  $("landing-core").textContent = "CHECKING";
  renderUnifiedStatus();
  window.CortanaTerminal?.start({bridge:window.CortanaWidget,hasPairing:Boolean(pairing),probeLink:async()=>{const saved=pairing;if(!saved)return false;try{await api.fetchStatus(saved.url,saved.token);return pairing===saved;}catch(_){return false;}}});
  $("btn-initialize-link").addEventListener("click", () => { if($("btn-initialize-link").disabled)return; offlineMode=false; enterChat(); });
  $("btn-offline-console").addEventListener("click", () => {
    if($("btn-offline-console").disabled)return;
    offlineMode=true; window.CortanaWidget?.setCoreStatusWidgetPaused?.(true); disconnectWs(); httpReachable=false; setConn("offline","Offline");
    switchScreen("chat"); el.telemetry1.textContent="Local core ready · Offline console"; el.telemetry2.textContent="No PC requests in this console";
    updateVoiceToggleUI(); v03RefreshUi();
  });
  $("btn-pair-back").addEventListener("click", () => { stopScanner(); switchScreen("landing"); });
  $("btn-return-terminal").addEventListener("click", () => {
    el.prefsBackdrop.classList.add("hidden"); disconnectWs(); httpReachable=false; setConn("offline","Offline"); setCortanaState("idle"); switchScreen("landing");
  });
  $("btn-prefs-updates")?.addEventListener("click",()=>{el.prefsBackdrop.classList.add("hidden");$("btn-open-update").click();});
  $("btn-open-update").addEventListener("click",()=>{ $("update-backdrop").classList.remove("hidden"); window.CortanaUpdater?.checkForUpdates({manual:true}); });
  $("btn-close-update").addEventListener("click",()=> $("update-backdrop").classList.add("hidden"));

  // --- Mobile v0.3.2: Clean Settings/Alarms tabs, live perm badges, wake-word errors & auto-register ---
  function initV03Controls() {
    const tActions = document.getElementById("toggle-phone-actions");
    const tLoc = document.getElementById("toggle-location-opt-in");
    let locationEditing=false;
    const locationMode=$("location-mode-select"), manualCity=$("manual-city"), manualRegion=$("manual-region");
    const updateLocationFields=()=>$("manual-location-fields")?.classList.toggle("hidden",locationMode?.value!=="manual");
    [locationMode,manualCity,manualRegion].forEach(input=>input?.addEventListener("input",()=>{locationEditing=true;updateLocationFields();}));
    $("btn-save-location-mode")?.addEventListener("click",()=>{
      if(!wb?.setLocationMode?.(locationMode.value,manualCity.value.trim(),manualRegion.value.trim().toUpperCase())){showToast("Enter a valid US city and state.");return;}
      locationEditing=false;refreshDeviceUi();showToast("Location mode saved.");
    });
    const tFastPath = document.getElementById("toggle-local-fast-path");
    const tLocalChime = document.getElementById("toggle-local-chime");
    const tLocalSpeech = document.getElementById("toggle-local-speech");
    const tTime24h = document.getElementById("toggle-time-24h");
    const tCoreStatusWidget = document.getElementById("toggle-core-status-widget");
    const TIME_24H_KEY = "cortana_time_format_24h";
    let use24Hour = localStorage.getItem(TIME_24H_KEY) !== "false";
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
        const locStatus = $("meta-location-status");
        if (locStatus) locStatus.textContent = st.locationStatus || "Off";
        if(!locationEditing&&locationMode){locationMode.value=st.locationMode==="manual"?"manual":"auto";manualCity.value=st.manualCity||"";manualRegion.value=st.manualRegion||"";updateLocationFields();}
        if (tFastPath) tFastPath.checked = st.localFastPathEnabled !== false;
        if (tLocalChime) tLocalChime.checked = st.localConfirmChimeEnabled !== false;
        if (tLocalSpeech) tLocalSpeech.checked = st.localConfirmSpeechEnabled !== false;
        use24Hour = st.timeFormat24h !== false;
        if (tTime24h) tTime24h.checked = use24Hour;
        if (tCoreStatusWidget) tCoreStatusWidget.checked = Boolean(wb?.isCoreStatusWidgetEnabled?.());
        if (tWake) tWake.checked = !!st.wakeWordEnabled;
        if (tMute) tMute.checked = !!st.muted;

        setBadge(badgeAlarm, !!st.exactAlarmAllowed);
        setBadge(badgeDnd, !!st.dndAllowed);
        const fullBadge=$("badge-perm-fullscreen"), fullHint=$("fullscreen-permission-hint");
        setBadge(fullBadge, st.fullScreenAlarmAllowed===true);
        if(fullBadge) fullBadge.textContent=st.fullScreenAlarmStatus || (st.fullScreenAlarmAllowed===true?"ALLOWED":st.fullScreenAlarmAllowed===false?"OS ACCESS OFF":"UNKNOWN");
        if(fullHint) fullHint.textContent=st.fullScreenAlarmManaged===false?"Full-screen alerts are available under this Android version.":"Android controls access. If it is off after an update, tap Manage and allow full-screen alarms. Your alarms still ring with a notification if access is off.";
        if($("btn-perm-fullscreen")) $("btn-perm-fullscreen").disabled=st.fullScreenAlarmManaged===false;
        const bBatt = $("badge-perm-battery");
        if (bBatt) {
          bBatt.textContent = st.batteryOptimizationIgnored ? "Unrestricted" : st.backgroundRestricted ? "Restricted" : "Optimized";
          bBatt.classList.toggle("allowed", !!st.batteryOptimizationIgnored || !st.backgroundRestricted);
          bBatt.classList.toggle("denied", !st.batteryOptimizationIgnored && !!st.backgroundRestricted);
        }
        const exitEl = $("meta-exit-reason");
        if (exitEl) exitEl.textContent = st.lastExitReason || "None recorded";
        $("badge-spotify").textContent=st.spotifyAuthorized?"Connected":"Not connected";
        $("meta-wake-input").textContent=st.wakeInput || "—";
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
            wStatus.textContent = wsCode === "stopped" ? "Off" : wsCode.replace(/_/g," ");
          }
        }

        if (dStatus) {
          if (!st.phoneActionsEnabled) dStatus.textContent = "Off";
          else if (st.registered) dStatus.textContent = `Registered (${(st.actions || []).length} actions)`;
          else dStatus.textContent = st.lastError ? `Error (${st.lastError})` : "Not registered";
        }

        if (tryAutoRegister && st.phoneActionsEnabled && !st.registered && pairing && !offlineMode && !autoRegAttempted) {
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

    const dayNames=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
    let editing=null, pickRequest="", activeToneUri="", activeToneTitle="System alarm", listFingerprint="";
    const editor=$("alarm-editor"), editorError=$("editor-error");
    const fmt24=(h,m)=>String(h).padStart(2,"0")+":"+String(m).padStart(2,"0");
    const fmt=(h,m)=>{
      if(use24Hour) return fmt24(h,m);
      const ampm=h>=12?"PM":"AM";
      const h12=h%12===0?12:h%12;
      return h12+":"+String(m).padStart(2,"0")+" "+ampm;
    };
    function clockText(a){
      if(a.enabled && a.triggerAtMs>0) { const d=new Date(a.triggerAtMs);return fmt(d.getHours(),d.getMinutes()); }
      return a.hour>=0 && a.minute>=0?fmt(a.hour,a.minute):"—";
    }
    function formatCountdownMs(targetMs){
      const rem=Math.max(0,targetMs-Date.now());
      const totalSec=Math.ceil(rem/1000);
      if(totalSec<60) return "In "+totalSec+"s";
      const mins=Math.ceil(rem/60000);
      if(mins>=1440)return "In "+Math.floor(mins/1440)+"d "+Math.floor(mins%1440/60)+"h";
      return "In "+(mins>=60?Math.floor(mins/60)+"h ":"")+(mins%60)+"m";
    }
    function repeatText(a){
      const mask=Number(a.repeatMask)||0;
      if(!mask)return a.isSnooze?"Snooze":"Once";
      if(mask===127)return "Every day";
      if(mask===62)return "On weekdays";
      return dayNames.filter((_,i)=>mask&(1<<i)).map(x=>x.slice(0,3)).join(" · ");
    }
    function countdown(a){
      if(!a.enabled)return "Disabled";
      let mins=Math.max(0,Math.ceil((Number(a.triggerAtMs)-Date.now())/60000));
      if(!Number.isFinite(mins))return "Next occurrence";
      if(mins>=1440)return "In "+Math.floor(mins/1440)+"d "+Math.floor(mins%1440/60)+"h";
      return "In "+(mins>=60?Math.floor(mins/60)+"h ":"")+(mins%60)+"m";
    }
    function showEditorError(message){editorError.textContent=message||"";editorError.classList.toggle("hidden",!message);}
    function setTone(uri,title){activeToneUri=uri||"";activeToneTitle=title||"System alarm";$("alarm-tone-title").textContent=activeToneTitle;refreshEditorSummary();}
    function pollTone(){
      if(!pickRequest||!wb?.getAlarmToneSelection)return;
      try{const t=JSON.parse(wb.getAlarmToneSelection());if(t.requestId===pickRequest){pickRequest="";if(t.selected)setTone(t.uri,t.title);}}catch(_){}
    }
    function makeToggle(on,label){
      const wrap=document.createElement("label");wrap.className="switch-toggle";
      const inp=document.createElement("input");inp.type="checkbox";inp.checked=on;inp.setAttribute("aria-label",label);
      wrap.append(inp,document.createElement("span"));return [wrap,inp];
    }
    function openEditor(a, mode="single"){
      editing=a||null;pickRequest="";showEditorError("");
      $("alarm-editor-title").textContent=a?"EDIT ALARM":(mode==="repeat"?"REPEATING ALARM":"SINGLE ALARM");
      $("btn-delete-alarm").classList.toggle("hidden",!a);
      const now=new Date(Date.now()+60000);
      inputAlarmTime.value=a&&a.hour>=0?fmt24(a.hour,a.minute):fmt24(now.getHours(),now.getMinutes());
      inputAlarmLabel.value=a?.label||"";$("alarm-enabled").checked=a?a.enabled!==false:true;
      $("alarm-volume").value=a?.volume||100;$("alarm-volume-label").textContent=$("alarm-volume").value+"%";
      $("alarm-snooze").value=String(a?.snoozeMinutes||5);$("alarm-vibrate").checked=a?.vibrate!==false;
      setTone(a?.toneUri,a?.toneTitle);
      $("alarm-spotify").checked=!!a?.openSpotify;$("alarm-spotify-uri").value=a?.spotifyUri||"";
      $("alarm-spotify-uri").disabled=!$("alarm-spotify").checked;
      $("alarm-youtube").checked=!!a?.openYoutube;$("alarm-youtube-uri").value=a?.youtubeUri||"";
      $("alarm-youtube-uri").disabled=!$("alarm-youtube").checked;
      const days=$("alarm-days");days.replaceChildren();
      for(let d=0;d<7;d++){
        const row=document.createElement("div");row.className="editor-row day-row";
        const label=document.createElement("span");label.textContent=dayNames[d];
        const timer=document.createElement("input");timer.type="time";timer.setAttribute("aria-label",dayNames[d]+" time");
        const custom=a?.dayMinutes?.[d];timer.value=Number.isInteger(custom)&&custom>=0?fmt24(Math.floor(custom/60),custom%60):inputAlarmTime.value;
        timer.dataset.custom=Number.isInteger(custom)&&custom>=0?"yes":"no";
        timer.addEventListener("change",()=>{timer.dataset.custom="yes";refreshEditorSummary();});
        const defaultMask=a?(a.repeatMask||0):(mode==="repeat"?62:0);
        const [toggle,check]=makeToggle(Boolean(defaultMask&(1<<d)),dayNames[d]+" repeat");
        const sync=()=>{row.classList.toggle("selected",check.checked);timer.disabled=!check.checked;};
        check.addEventListener("change",()=>{sync();refreshEditorSummary();});sync();
        row.append(label,timer,toggle);days.append(row);
      }
      refreshEditorSummary();editor.classList.remove("hidden");
    }
    function refreshEditorSummary(){
      const days=[...$("alarm-days").children], now=new Date(), parts=inputAlarmTime.value.split(":").map(Number);
      const mask=days.reduce((m,row,d)=>m|(row.querySelector('input[type="checkbox"]').checked?1<<d:0),0);
      if(!$("alarm-enabled").checked){$("alarm-next-preview").textContent="Disabled";}
      else if(parts.length===2&&parts.every(Number.isFinite)){
        for(let i=0;i<8;i++){
          const d=new Date(now);d.setDate(now.getDate()+i);
          if(mask&&!(mask&(1<<d.getDay())))continue;
          const row=days[d.getDay()], time=row?.querySelector('input[type="time"]');
          const tm=mask&&time?.dataset.custom==="yes"?time.value.split(":").map(Number):parts;
          d.setHours(tm[0],tm[1],0,0);if(d<=now)continue;
          $("alarm-next-preview").textContent=(i===0?"Today":i===1?"Tomorrow":dayNames[d.getDay()])+" · "+fmt(d.getHours(),d.getMinutes());break;
        }
      }
      $("alarm-sound-summary").textContent=activeToneTitle+" · "+$("alarm-volume").value+"% · Snooze "+$("alarm-snooze").value+" min"+($("alarm-vibrate").checked?" · Vibrates":"");
    }
    function closeEditor(){editor.classList.add("hidden");editing=null;pickRequest="";}
    function refreshAlarmsUi(force=false) {
      pollTone();
      if (!wb || typeof wb.listAlarmsJson !== "function") {
        if (alarmsList) alarmsList.textContent="Native alarms run inside the Android APK.";
        return;
      }
      try {
        const data=JSON.parse(wb.listAlarmsJson()||"{}");
        alarmsPermWarn.classList.toggle("hidden",!!data.exactAllowed);
        if(data.ringingId){
          const ringing=data.alarms?.find(a=>a.id===data.ringingId),timer=ringing?.kind==="timer";
          alarmBannerText.textContent=(timer?"TIMER // ":"ALARM // ")+(data.ringingLabel||"Cortana Alarm");alarmBanner.classList.remove("hidden");
          btnAlarmSnooze.classList.toggle("hidden",timer);btnAlarmStop.textContent=timer?"Stop Timer":"Stop Alarm";
          btnAlarmSnooze.textContent="Snooze "+(ringing?.snoozeMinutes||5)+"m";
        }else alarmBanner.classList.add("hidden");
        if(el.alarmsBackdrop.classList.contains("hidden")&&!force)return;
        if(typeof data.timeFormat24h==="boolean") use24Hour = data.timeFormat24h;
        const alarms=(data.alarms||[]).filter(a=>a && a.kind!=="timer" && (!a.isSnooze||a.enabled)).sort((a,b)=>(Number(a.triggerAtMs)||0)-(Number(b.triggerAtMs)||0));
        const timers=[...(data.alarms||[]).filter(a=>a?.kind==="timer"&&a.enabled),...(data.reminders||[])].filter(r=>r && Number(r.triggerAtMs)>Date.now()).sort((a,b)=>Number(a.triggerAtMs)-Number(b.triggerAtMs));
        const fingerprint=JSON.stringify({alarms,timers,use24Hour});
        if(!force && fingerprint===listFingerprint){
          for(const count of alarmsList.querySelectorAll("[data-timer-target]"))count.textContent=formatCountdownMs(Number(count.dataset.timerTarget));
          for(const count of alarmsList.querySelectorAll("[data-alarm-target]"))count.textContent=countdown({enabled:true,triggerAtMs:Number(count.dataset.alarmTarget)});
          return;
        }
        listFingerprint=fingerprint;alarmsList.replaceChildren();
        if(!alarms.length && !timers.length){alarmsList.textContent="No scheduled alarms or timers. Tap + to create one.";return;}
        let openSwipeWrap=null;
        const closeOpenSwipe=(except=null)=>{if(openSwipeWrap&&openSwipeWrap!==except){openSwipeWrap.classList.remove("open");openSwipeWrap=null;}};
        const wrapSwipeCard=(card,label,onConfirmDelete)=>{
          const wrap=document.createElement("div");wrap.className="schedule-swipe-wrap";
          const bg=document.createElement("div");bg.className="schedule-swipe-bg";
          const delBtn=document.createElement("button");delBtn.type="button";delBtn.className="schedule-swipe-delete";delBtn.textContent="Delete";delBtn.setAttribute("aria-label","Delete "+label);
          delBtn.addEventListener("click",(e)=>{e.stopPropagation();if(window.confirm("Delete "+label+"?")){wrap.classList.remove("open");openSwipeWrap=null;onConfirmDelete();}else{wrap.classList.remove("open");openSwipeWrap=null;}});
          bg.append(delBtn);wrap.append(bg,card);
          let startX=0,startY=0,dx=0,dragging=false,locked=false,horizontal=false;
          card.addEventListener("touchstart",(e)=>{
            if(e.touches.length!==1)return;
            startX=e.touches[0].clientX;startY=e.touches[0].clientY;dx=0;dragging=true;locked=false;horizontal=false;
            closeOpenSwipe(wrap);
          },{passive:true});
          card.addEventListener("touchmove",(e)=>{
            if(!dragging||e.touches.length!==1)return;
            const mx=e.touches[0].clientX-startX;const my=e.touches[0].clientY-startY;
            if(!locked){
              if(Math.abs(mx)<10&&Math.abs(my)<10)return;
              locked=true;horizontal=Math.abs(mx)>Math.abs(my)*1.4;
              if(horizontal)wrap.classList.add("swiping");
            }
            if(!horizontal)return;
            const base=wrap.classList.contains("open")?-88:0;
            dx=Math.max(-108,Math.min(0,base+mx));
            card.style.transform=`translateX(${dx}px)`;
          },{passive:true});
          const endSwipe=()=>{
            if(!dragging)return;
            dragging=false;wrap.classList.remove("swiping");
            if(horizontal){
              card.style.transform="";
              const shouldOpen=dx<-48;
              wrap.classList.toggle("open",shouldOpen);
              openSwipeWrap=shouldOpen?wrap:null;
            }
            locked=false;horizontal=false;
          };
          card.addEventListener("touchend",endSwipe,{passive:true});
          card.addEventListener("touchcancel",endSwipe,{passive:true});
          return wrap;
        };
        for(const r of timers){
          const card=document.createElement("article");card.className="alarm-card enabled schedule-card-timer";
          const d=new Date(Number(r.triggerAtMs));
          const tLabel=r.label||r.text||"Timer";
          const time=document.createElement("button");time.type="button";time.className="alarm-timebox";time.textContent="⏱ "+fmt(d.getHours(),d.getMinutes());time.setAttribute("aria-label","Edit timer "+tLabel);
          time.addEventListener("click",()=>openTimerEditor(r));
          const details=document.createElement("div");details.className="alarm-details";details.setAttribute("role","button");details.tabIndex=0;details.addEventListener("click",()=>openTimerEditor(r));details.addEventListener("keydown",e=>{if(e.key==="Enter")openTimerEditor(r);});
          const count=document.createElement("span");count.className="alarm-countdown";count.textContent=formatCountdownMs(Number(r.triggerAtMs));count.dataset.timerTarget=String(r.triggerAtMs);
          const name=document.createElement("strong");name.textContent=tLabel;
          const rep=document.createElement("small");rep.textContent=(r.kind==="reminder"?"Reminder":"Timer")+" · At "+fmt(d.getHours(),d.getMinutes());
          details.append(count,name,rep);
          const del=document.createElement("button");del.className="alarm-skip";del.type="button";del.textContent="✕";del.title="Cancel timer";del.setAttribute("aria-label","Cancel "+tLabel);
          del.addEventListener("click",()=>{if(window.confirm("Delete "+tLabel+"?")){wb?.cancelTimer?.(r.id);refreshAlarmsUi(true);}});
          const spacer=document.createElement("span");spacer.className="perm-badge allowed";spacer.textContent="ON";
          card.append(time,details,del,spacer);
          alarmsList.append(wrapSwipeCard(card,tLabel,()=>{wb?.cancelTimer?.(r.id);refreshAlarmsUi(true);}));
        }
        for(const a of alarms){
          const card=document.createElement("article");card.className="alarm-card "+(a.enabled?"enabled":"disabled");
          const aLabel=a.label||"Cortana Alarm";
          const time=document.createElement("button");time.type="button";time.className="alarm-timebox";time.textContent="◷ "+clockText(a);time.setAttribute("aria-label","Edit "+aLabel);
          time.addEventListener("click",()=>openEditor(a));
          const details=document.createElement("div");details.className="alarm-details";details.setAttribute("role","button");details.tabIndex=0;details.addEventListener("click",()=>openEditor(a));details.addEventListener("keydown",e=>{if(e.key==="Enter")openEditor(a);});
          const count=document.createElement("span");count.className="alarm-countdown";count.textContent=countdown(a);if(a.enabled)count.dataset.alarmTarget=String(a.triggerAtMs);
          const name=document.createElement("strong");name.textContent=aLabel;
          const rep=document.createElement("small");rep.textContent=(a.skipAtMs&&a.skipAtMs>Date.now()?"Skipped next · ":"")+"↻ "+repeatText(a);
          details.append(count,name,rep);
          const skip=document.createElement("button");skip.className="alarm-skip";skip.type="button";skip.textContent=a.skipAtMs>Date.now()?"↶":"◴";skip.title=a.skipAtMs>Date.now()?"Undo skip":"Skip next occurrence";skip.setAttribute("aria-label",skip.title+" "+aLabel);skip.disabled=!a.enabled||!a.repeatMask;
          skip.addEventListener("click",()=>{const status=wb.skipNextAlarm(a.id);showAlarmsError(status==="succeeded"?"":("Skip "+status));refreshAlarmsUi(true);});
          const [toggle,check]=makeToggle(!!a.enabled,"Enable "+aLabel);
          check.addEventListener("change",()=>{let status;if(a.isSnooze&&!check.checked){wb.cancelAlarm(a.id);status="succeeded";}else status=wb.setAlarmEnabled(a.id,check.checked);if(status!=="succeeded"){check.checked=!!a.enabled;showAlarmsError("Alarm "+status);}else showAlarmsError("");refreshAlarmsUi(true);});
          if(a.isSnooze){time.disabled=true;details.replaceWith(details.cloneNode(true));}
          card.append(time,details,skip,toggle);
          if(!a.isSnooze&&wb?.duplicateAlarm){
            card.title="Hold to duplicate alarm";
            let hold=null,held=false,startX=0,startY=0;
            const cancelHold=()=>{if(hold!==null){clearTimeout(hold);hold=null;}};
            const duplicate=()=>{
              cancelHold();held=true;
              if(!window.confirm("Duplicate "+aLabel+"? The copy starts disabled."))return;
              const status=wb.duplicateAlarm(a.id);
              if(status==="succeeded"){showToast("Alarm duplicated (disabled)");refreshAlarmsUi(true);}
              else showAlarmsError("Duplicate "+status);
            };
            card.addEventListener("pointerdown",e=>{if(e.button!==0||e.target.closest("label,.alarm-skip"))return;held=false;startX=e.clientX;startY=e.clientY;hold=setTimeout(duplicate,650);});
            card.addEventListener("pointermove",e=>{if(Math.abs(e.clientX-startX)>12||Math.abs(e.clientY-startY)>12)cancelHold();});
            for(const evt of ["pointerup","pointercancel","pointerleave"])card.addEventListener(evt,cancelHold);
            card.addEventListener("click",e=>{if(held){e.preventDefault();e.stopImmediatePropagation();held=false;}},true);
            card.addEventListener("contextmenu",e=>{e.preventDefault();if(!held)duplicate();});
          }
          alarmsList.append(wrapSwipeCard(card,aLabel,()=>{wb?.cancelAlarm?.(a.id);refreshAlarmsUi(true);}));
        }
      } catch (_) {showAlarmsError("Could not load alarm state.");}
    }
    const fabWrap=$("schedule-fab-wrap"), fabMenu=$("schedule-fab-menu"), fabBtn=$("btn-add-alarm");
    const setFabOpen=(open)=>{
      if(fabWrap) fabWrap.classList.toggle("open",open);
      if(fabMenu) fabMenu.classList.toggle("hidden",!open);
      if(fabBtn) fabBtn.setAttribute("aria-expanded",String(open));
    };
    fabBtn.addEventListener("click",()=>setFabOpen(fabMenu?fabMenu.classList.contains("hidden"):true));
    $("btn-fab-repeat").addEventListener("click",()=>{setFabOpen(false);openEditor(null,"repeat");});
    $("btn-fab-single").addEventListener("click",()=>{setFabOpen(false);openEditor(null,"single");});
    let editingTimer=null;
    const timerEditor=$("timer-editor"), timerErr=$("timer-editor-error");
    function showTimerError(msg){if(timerErr){timerErr.textContent=msg||"";timerErr.classList.toggle("hidden",!msg);}}
    function openTimerEditor(r){
      editingTimer=r||null;showTimerError("");
      $("timer-editor-title").textContent=r?"EDIT TIMER":"ADD TIMER";
      $("btn-delete-timer").classList.toggle("hidden",!r);
      const remSec=r?Math.max(1,Math.ceil((Number(r.triggerAtMs)-Date.now())/1000)):300;
      $("input-timer-hours").value=String(Math.floor(remSec/3600));
      $("input-timer-minutes").value=String(Math.floor((remSec%3600)/60));
      $("input-timer-seconds").value=String(remSec%60);
      $("input-timer-label").value=r?(r.label||r.text||""):"";
      timerEditor.classList.remove("hidden");
    }
    function closeTimerEditor(){timerEditor.classList.add("hidden");editingTimer=null;}
    $("btn-fab-timer").addEventListener("click",()=>{setFabOpen(false);openTimerEditor(null);});
    $("btn-timer-back").addEventListener("click",closeTimerEditor);
    $("btn-timer-cancel").addEventListener("click",closeTimerEditor);
    $("btn-delete-timer").addEventListener("click",()=>{if(editingTimer&&wb?.cancelTimer){wb.cancelTimer(editingTimer.id);closeTimerEditor();refreshAlarmsUi(true);showToast("Timer cancelled");}});
    $("timer-add-form").addEventListener("submit",(e)=>{
      e.preventDefault();showTimerError("");
      const h=Math.max(0,parseInt($("input-timer-hours").value||"0",10)||0);
      const m=Math.max(0,parseInt($("input-timer-minutes").value||"0",10)||0);
      const s=Math.max(0,parseInt($("input-timer-seconds").value||"0",10)||0);
      const total=h*3600+m*60+s;
      if(total<1||total>86400){showTimerError("Enter a duration between 1 second and 24 hours.");return;}
      if(!wb?.saveTimerJson){showTimerError("Native timer scheduler is unavailable.");return;}
      const status=wb.saveTimerJson(JSON.stringify({id:editingTimer?.id||"",seconds:total,label:$("input-timer-label").value.trim()||"Timer"}));
      if(status!=="succeeded"){showTimerError(status==="denied"?"Allow exact alarms and notifications in Settings first.":"Timer could not be started.");return;}
      const wasEditing=!!editingTimer;closeTimerEditor();refreshAlarmsUi(true);showToast(wasEditing?"Timer updated":"Timer started");
    });
    $("btn-editor-back").addEventListener("click",closeEditor);
    $("btn-editor-cancel").addEventListener("click",closeEditor);
    $("btn-delete-alarm").addEventListener("click",()=>{if(editing&&window.confirm("Delete this alarm?")){wb.cancelAlarm(editing.id);closeEditor();refreshAlarmsUi(true);}});
    $("alarm-volume").addEventListener("input",()=> { $("alarm-volume-label").textContent=$("alarm-volume").value+"%";refreshEditorSummary(); });
    $("alarm-enabled").addEventListener("change",refreshEditorSummary);
    $("alarm-snooze").addEventListener("change",refreshEditorSummary);$("alarm-vibrate").addEventListener("change",refreshEditorSummary);
    $("alarm-spotify").addEventListener("change",()=>{$("alarm-spotify-uri").disabled=!$("alarm-spotify").checked;if($("alarm-spotify").checked){$("alarm-youtube").checked=false;$("alarm-youtube-uri").disabled=true;}});
    $("alarm-youtube").addEventListener("change",()=>{$("alarm-youtube-uri").disabled=!$("alarm-youtube").checked;if($("alarm-youtube").checked){$("alarm-spotify").checked=false;$("alarm-spotify-uri").disabled=true;}});
    $("btn-alarm-mp3").addEventListener("click",()=>{if(!wb?.chooseAlarmMp3){showEditorError("Native MP3 picker is unavailable.");return;}pickRequest=String(Date.now())+Math.random().toString(36);wb.chooseAlarmMp3(pickRequest);});
    inputAlarmTime.addEventListener("change",()=>{for(const field of $("alarm-days").querySelectorAll('input[type="time"]'))if(field.dataset.custom!=="yes")field.value=inputAlarmTime.value;refreshEditorSummary();});
    $("btn-alarm-tone").addEventListener("click",()=>{if(!wb?.chooseAlarmTone){showEditorError("Native ringtone picker is unavailable.");return;}pickRequest=String(Date.now())+Math.random().toString(36);wb.chooseAlarmTone(activeToneUri,pickRequest);});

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
        el.alarmsBackdrop.classList.remove("hidden");
        refreshAlarmsUi(true);
      });
    }
    if (el.btnCloseAlarms && el.alarmsBackdrop) {
      el.btnCloseAlarms.addEventListener("click", () => { setFabOpen(false); el.alarmsBackdrop.classList.add("hidden"); });
    }

    // v0.3.7 — Android Back navigation: close topmost active menu/editor/drawer/overlay first.
    // Returns true if something was dismissed; false lets MainActivity background the app normally.
    window.CortanaBackHandler = function () {
      const openSwipe = document.querySelector(".schedule-swipe-wrap.open");
      if (openSwipe) {
        openSwipe.classList.remove("open");
        return true;
      }
      if (fabMenu && !fabMenu.classList.contains("hidden")) {
        setFabOpen(false);
        return true;
      }
      const editorEl = $("alarm-editor");
      if (editorEl && !editorEl.classList.contains("hidden")) {
        closeEditor();
        return true;
      }
      if (timerEditor && !timerEditor.classList.contains("hidden")) {
        closeTimerEditor();
        return true;
      }
      const overlayIds = [
        "chats-backdrop",
        "settings-backdrop",
        "update-backdrop",
        "prefs-backdrop",
        "alarms-backdrop"
      ];
      for (const id of overlayIds) {
        const node = $(id);
        if (node && !node.classList.contains("hidden")) {
          if (id === "alarms-backdrop") setFabOpen(false);
          node.classList.add("hidden");
          return true;
        }
      }
      return false;
    };

    if (alarmAddForm && inputAlarmTime) {
      alarmAddForm.addEventListener("submit", (e) => {
        e.preventDefault();showEditorError("");
        const [hour,minute]=inputAlarmTime.value.split(":").map(Number);
        if(!Number.isInteger(hour)||!Number.isInteger(minute)){showEditorError("Choose a time.");return;}
        let mask=0;const dayMinutes=[];
        [...$("alarm-days").children].forEach((row,d)=>{
          const check=row.querySelector('input[type="checkbox"]'), timer=row.querySelector('input[type="time"]');
          if(check.checked)mask|=1<<d;
          const parts=timer.value.split(":").map(Number);
          dayMinutes.push(check.checked&&timer.dataset.custom==="yes"&&parts.length===2?parts[0]*60+parts[1]:-1);
        });
        if(!wb?.saveAlarmJson){showEditorError("Native alarm scheduler is unavailable.");return;}
        const payload={id:editing?.id||"",hour,minute,label:inputAlarmLabel.value.trim(),enabled:$("alarm-enabled").checked,repeatMask:mask,dayMinutes,
          toneUri:activeToneUri,toneTitle:activeToneTitle,volume:Number($("alarm-volume").value),snoozeMinutes:Number($("alarm-snooze").value),vibrate:$("alarm-vibrate").checked,
          openSpotify:$("alarm-spotify").checked,spotifyUri:$("alarm-spotify-uri").value.trim(),openYoutube:$("alarm-youtube").checked,youtubeUri:$("alarm-youtube-uri").value.trim()};
        if(payload.openSpotify){
          const raw=payload.spotifyUri;
          const m=raw.match(/^https:\/\/open\.spotify\.com\/(playlist|track)\/([A-Za-z0-9]{22})(?:[?#][^\s]*)?$/i);
          if(m)payload.spotifyUri="spotify:"+m[1].toLowerCase()+":"+m[2];
          if(!/^spotify:(playlist|track):[A-Za-z0-9]{22}$/.test(payload.spotifyUri)){showEditorError("Enter a Spotify playlist or track link.");return;}
        }
        if(payload.openYoutube&&!/^(?:https:\/\/youtu\.be\/[A-Za-z0-9_-]{11}(?:[?#][^\s]*)?|https:\/\/(?:www\.|m\.)?youtube\.com\/(?:watch\?[^#\s]*v=[A-Za-z0-9_-]{11}(?:[&#][^\s]*)?|playlist\?list=[A-Za-z0-9_-]{10,100}(?:[&#][^\s]*)?))$/.test(payload.youtubeUri)){showEditorError("Enter a YouTube video or playlist share link.");return;}
        let status=wb.saveAlarmJson(JSON.stringify(payload));
        if(status!=="succeeded"){showEditorError(status==="denied"?"Allow exact alarms in Settings first.":"Alarm could not be saved.");return;}
        closeEditor();refreshAlarmsUi(true);showToast("Alarm saved");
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
    if (tLocalChime) tLocalChime.addEventListener("change", () => {
      if (wb && typeof wb.setLocalConfirmChimeEnabled === "function") wb.setLocalConfirmChimeEnabled(tLocalChime.checked);
      refreshDeviceUi();
    });
    if (tLocalSpeech) tLocalSpeech.addEventListener("change", () => {
      if (wb && typeof wb.setLocalConfirmSpeechEnabled === "function") wb.setLocalConfirmSpeechEnabled(tLocalSpeech.checked);
      refreshDeviceUi();
    });
    if (tCoreStatusWidget) {
      tCoreStatusWidget.disabled = !wb?.setCoreStatusWidgetEnabled;
      tCoreStatusWidget.checked = Boolean(wb?.isCoreStatusWidgetEnabled?.());
      tCoreStatusWidget.addEventListener("change", () => {wb?.setCoreStatusWidgetEnabled?.(tCoreStatusWidget.checked); if(tCoreStatusWidget.checked && !offlineMode && pairing) refreshHttpStatus({silent:true});});
    }
    if (tTime24h) tTime24h.addEventListener("change", () => {
      use24Hour = tTime24h.checked;
      localStorage.setItem(TIME_24H_KEY, String(use24Hour));
      if (wb && typeof wb.set24HourDisplay === "function") wb.set24HourDisplay(use24Hour);
      listFingerprint = "";
      refreshAlarmsUi(true);
      refreshEditorSummary();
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
    $("btn-perm-fullscreen").addEventListener("click",()=>wb?.requestFullScreenAlarmPermission?.());
    const btnBatt = $("btn-perm-battery");
    if (btnBatt) btnBatt.addEventListener("click",()=>wb?.requestIgnoreBatteryOptimizations?.());
    $("btn-spotify-setup").addEventListener("click",()=>wb?.openSpotifySetup?.());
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
    setInterval(()=>refreshAlarmsUi(), 1000);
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
