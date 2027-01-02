// Cortana Show standalone helpers (ported onto Mobile v0.3.9 / 231b856):
//  1) Explicit camera capture with live CAMERA LIVE indicator and JPEG compression (<= 4 MB).
//  2) Burn-in-safe UNSC Standby / Clock screen saver (100% offline) with adjustable
//     timeout, 12/24h format, adjustable brightness, tap / "Hey Cortana" wake, and alarm interrupt.
// No raw image bytes or base64 strings are ever logged or persisted to localStorage.
(function () {
  const MAX_IMAGE_DIM = 1280;
  const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
  const SS_TIMEOUT_KEY = "cortana_show_ss_timeout_ms";
  const SS_FORMAT_KEY = "cortana_show_ss_format";
  const SS_BRIGHTNESS_KEY = "cortana_show_ss_brightness";
  const DEFAULT_SS_TIMEOUT_MS = 2 * 60 * 1000;
  const DEFAULT_SS_BRIGHTNESS = 35;

  let mediaStream = null;
  let cameraGeneration = 0;
  let turnActive = false;
  let haloState = "idle";
  let haloLevel = 0;
  let facingMode = "user";
  let pendingAttachment = null;

  let ssTimeoutMs = DEFAULT_SS_TIMEOUT_MS;
  let ssFormat = "auto";
  let ssBrightness = DEFAULT_SS_BRIGHTNESS;
  let idleTimer = null;
  let clockTimer = null;
  let shiftTimer = null;
  let shiftStep = 0;

  function $(id) {
    return document.getElementById(id);
  }

  function formatBytes(bytes) {
    if (!bytes) return "0 KB";
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function setCameraIndicator(active) {
    [$("camera-indicator"), $("camera-modal-indicator")].forEach((pill) => {
      if (!pill) return;
      pill.classList.toggle("hidden", !active);
      pill.setAttribute("aria-hidden", active ? "false" : "true");
    });
    const btnCam = $("btn-camera");
    if (btnCam) btnCam.classList.toggle("camera-active", active);
  }

  function isCameraActive() {
    return Boolean(mediaStream && mediaStream.getVideoTracks().some((t) => t.readyState === "live"));
  }

  function stopCamera() {
    ++cameraGeneration;
    if (mediaStream) {
      try { mediaStream.getTracks().forEach((t) => t.stop()); } catch (_) {}
      mediaStream = null;
    }
    const video = $("camera-preview");
    if (video) {
      try { video.pause(); } catch (_) {}
      video.srcObject = null;
    }
    setCameraIndicator(false);
    $("camera-backdrop")?.classList.add("hidden");
    resetIdleTimer();
  }

  function showCameraError(msg) {
    const errEl = $("camera-error");
    if (errEl) {
      errEl.textContent = msg;
      errEl.classList.remove("hidden");
    }
  }

  async function startCamera() {
    const errEl = $("camera-error");
    if (errEl) {
      errEl.textContent = "";
      errEl.classList.add("hidden");
    }
    wakeScreensaver();
    $("camera-backdrop")?.classList.remove("hidden");

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showCameraError("Camera API unavailable in this WebView.");
      return;
    }
    if (mediaStream) {
      try { mediaStream.getTracks().forEach((t) => t.stop()); } catch (_) {}
      mediaStream = null;
    }
    const generation = ++cameraGeneration;
    setCameraIndicator(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      });
      if (generation !== cameraGeneration || document.hidden || $("camera-backdrop")?.classList.contains("hidden")) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }
      mediaStream = stream;
      const video = $("camera-preview");
      if (video) {
        video.srcObject = stream;
        await video.play().catch(() => {});
      }
      if (generation !== cameraGeneration || document.hidden) { stream.getTracks().forEach(t => t.stop()); return; }
      setCameraIndicator(true);
      stream.getVideoTracks().forEach(t => t.addEventListener?.('ended', () => { if (generation === cameraGeneration) stopCamera(); }, {once:true}));
      clearIdleTimer();
    } catch (err) {
      if (generation !== cameraGeneration) return;
      setCameraIndicator(false);
      showCameraError(`Could not open camera: ${err && err.message ? err.message : "permission denied"}`);
    }
  }

  function switchCamera() {
    facingMode = facingMode === "user" ? "environment" : "user";
    if (isCameraActive()) startCamera();
  }

  function captureFrame() {
    const video = $("camera-preview");
    if (!video || !isCameraActive() || !video.videoWidth || !video.videoHeight) {
      showCameraError("Camera preview is not ready yet.");
      return;
    }
    let w = video.videoWidth;
    let h = video.videoHeight;
    if (w > MAX_IMAGE_DIM || h > MAX_IMAGE_DIM) {
      const scale = MAX_IMAGE_DIM / Math.max(w, h);
      w = Math.round(w * scale);
      h = Math.round(h * scale);
    }
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      showCameraError("Unable to initialize capture canvas.");
      return;
    }
    ctx.drawImage(video, 0, 0, w, h);
    const generation = cameraGeneration;
    canvas.toBlob(
      (blob) => {
        if (generation !== cameraGeneration || document.hidden) return;
        if (!blob || !blob.size) {
          showCameraError("Failed to encode captured frame.");
          return;
        }
        if (blob.size > MAX_IMAGE_BYTES) {
          showCameraError(`Captured frame is too large (${formatBytes(blob.size)}; max 4 MB).`);
          return;
        }
        setPendingAttachment(blob, "image/jpeg", `capture_${Date.now()}.jpg`);
        stopCamera();
        const input = $("chat-input");
        if (input && !input.value.trim()) input.placeholder = "Ask about this photo (or tap Send)…";
      },
      "image/jpeg",
      0.85
    );
  }

  function setPendingAttachment(blob, mimeType, fileName) {
    clearPendingAttachment();
    pendingAttachment = {
      blob,
      url: URL.createObjectURL(blob),
      mimeType,
      fileName,
      sizeBytes: blob.size
    };
    renderAttachmentBar();
  }

  function clearPendingAttachment() {
    if (pendingAttachment && pendingAttachment.url) {
      try { URL.revokeObjectURL(pendingAttachment.url); } catch (_) {}
    }
    pendingAttachment = null;
    renderAttachmentBar();
    const input = $("chat-input");
    if (input) input.placeholder = "Message Cortana…";
  }

  function renderAttachmentBar() {
    const bar = $("attachment-bar");
    const thumb = $("attachment-thumb");
    const meta = $("attachment-meta");
    if (!bar) return;
    if (!pendingAttachment) {
      bar.classList.add("hidden");
      if (thumb) thumb.removeAttribute("src");
      if (meta) meta.textContent = "";
      return;
    }
    if (thumb) thumb.src = pendingAttachment.url;
    if (meta) meta.textContent = `Camera frame · ${formatBytes(pendingAttachment.sizeBytes)} · ready to send`;
    bar.classList.remove("hidden");
  }

  function getPendingAttachment() {
    return pendingAttachment;
  }

  function loadScreensaverPrefs() {
    try {
      const rawT = localStorage.getItem(SS_TIMEOUT_KEY);
      if (rawT !== null) {
        const parsed = parseInt(rawT, 10);
        if (!Number.isNaN(parsed) && parsed >= 0) ssTimeoutMs = parsed;
      }
      const rawF = localStorage.getItem(SS_FORMAT_KEY);
      if (rawF === "auto" || rawF === "12" || rawF === "24") ssFormat = rawF;
      const rawB = localStorage.getItem(SS_BRIGHTNESS_KEY);
      if (rawB !== null) {
        const b = parseInt(rawB, 10);
        if (!Number.isNaN(b) && b >= 10 && b <= 100) ssBrightness = b;
      }
    } catch (_) {}
  }

  function saveScreensaverTimeout(ms) {
    ssTimeoutMs = Math.max(0, parseInt(ms, 10) || 0);
    try { localStorage.setItem(SS_TIMEOUT_KEY, String(ssTimeoutMs)); } catch (_) {}
    resetIdleTimer();
  }

  function saveScreensaverFormat(fmt) {
    ssFormat = fmt === "12" || fmt === "24" ? fmt : "auto";
    try { localStorage.setItem(SS_FORMAT_KEY, ssFormat); } catch (_) {}
    updateClock();
  }

  function applyStandbyBrightness(active) {
    const content = $("ss-content");
    if (content) content.style.opacity = String(Math.max(0.15, Math.min(1, ssBrightness / 100)));
    try {
      if (window.CortanaWidget && typeof window.CortanaWidget.setScreenBrightness === "function") {
        window.CortanaWidget.setScreenBrightness(active ? Math.max(0.05, Math.min(1, ssBrightness / 100)) : -1);
      }
    } catch (_) {}
  }

  function saveScreensaverBrightness(val) {
    const b = Math.max(10, Math.min(100, parseInt(val, 10) || DEFAULT_SS_BRIGHTNESS));
    ssBrightness = b;
    try { localStorage.setItem(SS_BRIGHTNESS_KEY, String(b)); } catch (_) {}
    const label = $("label-ss-brightness");
    if (label) label.textContent = `${b}%`;
    const overlay = $("screensaver-overlay");
    if (overlay && !overlay.classList.contains("hidden")) applyStandbyBrightness(true);
  }

  function is24Hour() {
    if (ssFormat === "24") return true;
    if (ssFormat === "12") return false;
    try {
      if (window.CortanaWidget && typeof window.CortanaWidget.is24HourDisplay === "function") {
        return Boolean(window.CortanaWidget.is24HourDisplay());
      }
    } catch (_) {}
    return false;
  }

  function updateClock() {
    const timeEl = $("ss-time");
    const dateEl = $("ss-date");
    const ampmEl = $("ss-ampm");
    if (!timeEl) return;
    const now = new Date();
    const use24 = is24Hour();
    let hours = now.getHours();
    const mins = String(now.getMinutes()).padStart(2, "0");
    if (use24) {
      timeEl.textContent = `${String(hours).padStart(2, "0")}:${mins}`;
      if (ampmEl) ampmEl.textContent = "";
    } else {
      const suffix = hours >= 12 ? "PM" : "AM";
      hours = hours % 12 || 12;
      timeEl.textContent = `${hours}:${mins}`;
      if (ampmEl) ampmEl.textContent = suffix;
    }
    if (dateEl) {
      dateEl.textContent = now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
    }
  }

  function applyPixelShift() {
    const box = $("ss-content");
    if (!box) return;
    const offsets = [[0, 0], [18, -12], [-18, 12], [14, 14], [-14, -14], [0, -18], [0, 18]];
    const [x, y] = offsets[shiftStep % offsets.length];
    shiftStep++;
    box.style.transform = `translate(${x}px, ${y}px)`;
  }

  function isScreensaverBlocked() {
    if (turnActive || document.hidden || isCameraActive()) return true;
    const banner = $("alarm-banner");
    if (banner && !banner.classList.contains("hidden")) return true;
    const camModal = $("camera-backdrop");
    if (camModal && !camModal.classList.contains("hidden")) return true;
    const alarmsModal = $("alarms-backdrop");
    if (alarmsModal && !alarmsModal.classList.contains("hidden")) return true;
    const active = document.activeElement;
    if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) return true;
    return false;
  }

  function showScreensaver() {
    const overlay = $("screensaver-overlay");
    if (!overlay || !overlay.classList.contains("hidden")) return;
    if (isScreensaverBlocked()) {
      resetIdleTimer();
      return;
    }
    updateClock();
    applyPixelShift();
    applyStandbyBrightness(true);
    overlay.classList.remove("hidden");
    clearInterval(clockTimer);
    clockTimer = setInterval(updateClock, 1000);
    clearInterval(shiftTimer);
    shiftTimer = setInterval(applyPixelShift, 60000);
  }

  function wakeScreensaver() {
    const overlay = $("screensaver-overlay");
    if (overlay && !overlay.classList.contains("hidden")) {
      overlay.classList.add("hidden");
      applyStandbyBrightness(false);
    }
    clearInterval(clockTimer);
    clearInterval(shiftTimer);
    resetIdleTimer();
  }

  function clearIdleTimer() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function resetIdleTimer() {
    clearIdleTimer();
    if (!ssTimeoutMs || ssTimeoutMs <= 0) return;
    idleTimer = setTimeout(() => {
      showScreensaver();
    }, ssTimeoutMs);
  }

  function paintHalo(state, level) {
    const halo = $("ss-halo"), label = $("ss-state"), content = $("ss-content"), bars = $("ss-halo-bars");
    if (!halo || !bars) return;
    halo.dataset.state = state;
    halo.dataset.level = String(level);
    if (content) content.dataset.state = state;
    if (label) label.textContent = state === "idle" ? "STANDBY" : state.toUpperCase();
    if (!bars.children.length) {
      for(let i=0;i<72;i++) {
        const line=document.createElementNS("http://www.w3.org/2000/svg","line");
        const angle=i*Math.PI/36;
        line.setAttribute("x1",String(200+178*Math.cos(angle)));
        line.setAttribute("y1",String(200+178*Math.sin(angle)));
        bars.appendChild(line);
      }
    }
    // Symmetric peak envelope, not a simulated spectrum. No level => zero length.
    const radius=178+20*Math.sqrt(level);
    Array.from(bars.children).forEach((line,i)=>{
      const angle=i*Math.PI/36;
      line.setAttribute("x2",String(200+radius*Math.cos(angle)));
      line.setAttribute("y2",String(200+radius*Math.sin(angle)));
    });
  }

  function updateVoiceFeedback(snapshot) {
    const state=["listening","thinking","speaking"].includes(snapshot?.state)?snapshot.state:"idle";
    const level=["listening","speaking"].includes(state)&&Number.isFinite(snapshot?.level)?Math.max(0,Math.min(1,snapshot.level)):0;
    const changed=haloState!==state;
    if (changed || haloLevel!==level) paintHalo(state, level);
    haloState=state; haloLevel=level;
    if (changed) setTurnActive(state!=="idle");
  }

  function setTurnActive(active) {
    turnActive=Boolean(active);
    if (turnActive) clearIdleTimer();
    else resetIdleTimer();
  }

  function init() {
    loadScreensaverPrefs();
    paintHalo(haloState, haloLevel);

    $("btn-camera")?.addEventListener("click", () => (isCameraActive() ? stopCamera() : startCamera()));
    $("btn-camera-capture")?.addEventListener("click", captureFrame);
    $("btn-camera-switch")?.addEventListener("click", switchCamera);
    $("btn-camera-close")?.addEventListener("click", stopCamera);
    $("btn-attachment-remove")?.addEventListener("click", clearPendingAttachment);

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) stopCamera();
      if (!document.hidden) wakeScreensaver();
    });
    window.addEventListener("beforeunload", stopCamera);

    $("screensaver-overlay")?.addEventListener("click", (e) => {
      e.preventDefault();
      wakeScreensaver();
    });

    const ssSelect = $("select-ss-timeout");
    if (ssSelect) {
      ssSelect.value = String(ssTimeoutMs);
      ssSelect.addEventListener("change", () => saveScreensaverTimeout(ssSelect.value));
    }
    const ssFormatSelect = $("select-ss-format");
    if (ssFormatSelect) {
      ssFormatSelect.value = ssFormat;
      ssFormatSelect.addEventListener("change", () => saveScreensaverFormat(ssFormatSelect.value));
    }
    const ssBright = $("range-ss-brightness");
    const ssBrightLabel = $("label-ss-brightness");
    if (ssBrightLabel) ssBrightLabel.textContent = `${ssBrightness}%`;
    if (ssBright) {
      ssBright.value = String(ssBrightness);
      ssBright.addEventListener("input", () => saveScreensaverBrightness(ssBright.value));
    }
    $("btn-open-screensaver")?.addEventListener("click", () => {
      $("prefs-backdrop")?.classList.add("hidden");
      showScreensaver();
    });

    const alarmsModal = $("alarm-banner");
    if (alarmsModal && typeof MutationObserver === "function") {
      new MutationObserver(() => {
        if (!alarmsModal.classList.contains("hidden")) wakeScreensaver();
      }).observe(alarmsModal, { attributes: true, attributeFilter: ["class"] });
    }

    ["pointerdown", "keydown", "touchstart"].forEach((evt) => {
      document.addEventListener(
        evt,
        () => {
          const overlay = $("screensaver-overlay");
          if (overlay && !overlay.classList.contains("hidden")) return;
          resetIdleTimer();
        },
        { passive: true }
      );
    });

    resetIdleTimer();
  }

  window.CortanaShow = {
    startCamera,
    stopCamera,
    isCameraActive,
    getPendingAttachment,
    clearPendingAttachment,
    showScreensaver,
    wakeScreensaver,
    setTurnActive,
    updateVoiceFeedback
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
