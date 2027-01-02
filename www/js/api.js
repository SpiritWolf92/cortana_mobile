// Single-file API contract matching Cortana Mobile Link Phase 1 (Windows desktop bridge).
// Update paths here if the desktop bridge changes any route name.
window.CORTANA_API = {
  endpoints: {
    status: "/api/status",
    history: "/api/history",
    chat: "/api/chat",
    attachmentsChat: "/api/attachments/chat",
    voiceIn: "/api/voice/in",
    mirrorWs: "/ws/mirror"
  },

  normalizeUrl(raw) {
    let url = String(raw || "").trim().replace(/\/+$/, "");
    if (!url) return "";
    if (!/^https?:\/\//i.test(url)) url = "http://" + url;
    return url;
  },

  wsUrl(baseUrl, token) {
    const httpUrl = this.normalizeUrl(baseUrl);
    const proto = httpUrl.startsWith("https://") ? "wss://" : "ws://";
    const stripped = httpUrl.replace(/^https?:\/\//i, "");
    return `${proto}${stripped}${this.endpoints.mirrorWs}?token=${encodeURIComponent(token)}`;
  },

  authHeaders(token, extra = {}) {
    return Object.assign({ Authorization: `Bearer ${token}` }, extra);
  },

  _parseObjectsFromText(rawText) {
    const trimmed = String(rawText || "").trim();
    if (!trimmed) return [];
    // Fast path: standard single JSON object/array
    try {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch (_) {}

    // Fallback: line-by-line NDJSON or SSE frames ("data: {...}")
    const out = [];
    for (const rawLine of trimmed.split(/\r?\n/)) {
      let line = rawLine.trim();
      if (!line || line === "[DONE]" || line.startsWith(":")) continue;
      if (line.startsWith("data:")) {
        line = line.slice(5).trim();
        if (!line || line === "[DONE]") continue;
      }
      try {
        out.push(JSON.parse(line));
      } catch (__) {}
    }
    return out;
  },

  async _readJsonFlexible(res) {
    const rawText = await res.text();
    const objs = this._parseObjectsFromText(rawText);
    if (objs.length === 0) return {};
    if (objs.length === 1) return objs[0];
    // Merge multiple objects cleanly, preferring later non-empty fields
    return Object.assign({}, ...objs);
  },

  // Bound both the HTTP handshake and response body; never replay mutations after timeout.
  async _boundedJson(url, options, read, { timeoutMs = 10000, mutation = false } = {}) {
    const controller = new AbortController();
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(mutation ? "Timed out; PC may have received the request. Reopen Chats before retrying." : "PC did not respond in time. Try again."));
      }, timeoutMs);
    });
    try {
      return await Promise.race([deadline, (async () => {
        const res = await fetch(url, { ...options, signal: controller.signal });
        return await read(res);
      })()]);
    } finally { clearTimeout(timer); }
  },

  async fetchStatus(baseUrl, token) {
    return this._boundedJson(`${this.normalizeUrl(baseUrl)}${this.endpoints.status}`, { headers: this.authHeaders(token) }, async res => {
      if (!res.ok) throw new Error(`HTTP ${res.status} (${res.status === 401 ? "invalid token" : "unreachable"})`);
      return this._readJsonFlexible(res);
    });
  },

  async fetchSessions(baseUrl, token) {
    return this._boundedJson(`${this.normalizeUrl(baseUrl)}/api/sessions`,{headers:this.authHeaders(token)},async res=>{
      if (res.status === 404) return { unsupported: true, sessions: [] };
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    });
  },

  async selectSession(baseUrl, token, id) {
    return this._boundedJson(`${this.normalizeUrl(baseUrl)}/api/sessions/select`,{
      method:"POST",headers:this.authHeaders(token,{"Content-Type":"application/json"}),body:JSON.stringify({id})
    },async res=>{
      if(res.status===404)return {unsupported:true};
      if(!res.ok)throw new Error(`HTTP ${res.status}`);
      return res.json();
    },{mutation:true});
  },

  async newSession(baseUrl, token) {
    return this._boundedJson(`${this.normalizeUrl(baseUrl)}/api/sessions/new`,{
      method:"POST",headers:this.authHeaders(token,{"Content-Type":"application/json"}),body:JSON.stringify({})
    },async res=>{
      if(res.status===404)return {unsupported:true};
      if(!res.ok)throw new Error(`HTTP ${res.status}`);
      return res.json();
    },{mutation:true});
  },

  async fetchHistory(baseUrl, token) {
    return this._boundedJson(`${this.normalizeUrl(baseUrl)}${this.endpoints.history}`,{headers:this.authHeaders(token)},async res=>{
      if(!res.ok)throw new Error(`History failed: HTTP ${res.status}`);
      const rawText=await res.text();
      const objs=this._parseObjectsFromText(rawText);
      if(!objs.length)return {messages:[]};
      if(objs.length===1)return objs[0];
      const withMessages=objs.find(o=>o&&Array.isArray(o.messages));
      return withMessages||{messages:objs.filter(o=>o&&(o.text||o.content||o.reply))};
    });
  },

  newRequestId() {
    const bytes = new Uint8Array(16);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
    else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  },

  _extractPayload(obj, state, onDelta, handlers = {}) {
    if (!obj || typeof obj !== "object") return;

    const role = String(obj.role || "").toLowerCase();
    const type = String(obj.type || "").toLowerCase();

    // Capture spoken transcript if present on voice responses
    if (typeof obj.transcript === "string" && obj.transcript) {
      state.transcript = obj.transcript;
    } else if (typeof obj.userText === "string" && obj.userText) {
      state.transcript = obj.userText;
    } else if (role === "user" && typeof obj.text === "string" && obj.text && !state.transcript) {
      state.transcript = obj.text;
    }

    // Never treat an echoed user message, ack, status, or telemetry frame as Cortana's reply.
    if (role === "user" || type === "user" || type === "ack" || type === "state" || type === "telemetry" || type === "ping") {
      return;
    }

    if (obj.audioBase64) state.audioBase64 = obj.audioBase64;
    else if (obj.audio) state.audioBase64 = obj.audio;

    if (type === "device_action" && obj.data && typeof handlers.onDeviceAction === "function") { handlers.onDeviceAction(obj); return; }
    if (obj.type === "audio" && obj.data && obj.data.wav && typeof handlers.onAudioChunk === "function") { handlers.onAudioChunk(obj.data.wav); }
    // 1. Streaming delta tokens
    const chunk = obj.delta ?? obj.token ?? obj.chunk ?? "";
    if (typeof chunk === "string" && chunk) {
      state.full += chunk;
      if (onDelta) onDelta(chunk, state.full);
      return;
    }

    // 2. Explicit assistant reply field
    if (typeof obj.reply === "string" && obj.reply) {
      state.reply = obj.reply;
      if (!state.full && onDelta) onDelta(obj.reply, obj.reply);
      return;
    }

    // 3. Fallback text/content/message ONLY for assistant frames (never echoed user frames)
    const candidate = obj.text ?? obj.content ?? obj.message ?? "";
    if (typeof candidate === "string" && candidate && (role === "assistant" || role === "cortana" || (!role && type !== "error"))) {
      if (!role && state.sentText && candidate.trim() === state.sentText.trim()) return;
      state.reply = candidate;
      if (!state.full && onDelta) onDelta(candidate, candidate);
    }
  },

  async _readReplyStream(res, state, onDelta, handlers = {}) {
    if (res.body && typeof res.body.getReader === "function") {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";

      const handleLine = (rawLine) => {
        let line = rawLine.trim();
        if (!line || line === "[DONE]" || line.startsWith(":")) return;
        if (line.startsWith("data:")) {
          line = line.slice(5).trim();
          if (!line || line === "[DONE]") return;
        }
        try {
          this._extractPayload(JSON.parse(line), state, onDelta, handlers);
        } catch (_) {
          state.full += line;
          if (onDelta) onDelta(line, state.full);
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || "";
        for (const line of lines) handleLine(line);
      }
      if (buf.trim()) handleLine(buf);
      return;
    }

    const rawText = await res.text();
    for (const obj of this._parseObjectsFromText(rawText)) {
      this._extractPayload(obj, state, onDelta, handlers);
    }
  },

  async registerDevice(baseUrl, token, { capabilities = [], permissions = [] } = {}) {
    const res = await fetch(`${this.normalizeUrl(baseUrl)}/api/device/register`, {
      method: "POST",
      headers: this.authHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ v: 1, capabilities, permissions })
    });
    if (!res.ok) throw new Error(`Register failed: HTTP ${res.status}`);
    return await res.json();
  },

  async sendDeviceAck(baseUrl, token, deviceId, deviceKey, actionId, status) {
    const res = await fetch(`${this.normalizeUrl(baseUrl)}/api/device/ack`, {
      method: "POST",
      headers: this.authHeaders(token, {
        "Content-Type": "application/json",
        "X-Cortana-Device": deviceId,
        "X-Cortana-Device-Key": deviceKey
      }),
      body: JSON.stringify({ v: 1, id: actionId, status })
    });
    return res.status;
  },

  async sendDeviceContext(baseUrl, token, deviceId, deviceKey, sessionId, consent, location = null) {
    const res = await fetch(`${this.normalizeUrl(baseUrl)}/api/device/context`, {
      method: "POST",
      headers: this.authHeaders(token, {
        "Content-Type": "application/json",
        "X-Cortana-Device": deviceId,
        "X-Cortana-Device-Key": deviceKey
      }),
      body: JSON.stringify({ v: 1, sessionId, consent: !!consent, location: consent ? location : null })
    });
    return res.status;
  },

  async sendChat(baseUrl, token, text, { speak = false, requestId, deviceId, deviceKey, onDelta, onAudioChunk, onDeviceAction } = {}) {
    const extra = { "Content-Type": "application/json", "X-Cortana-Request-Id": requestId || this.newRequestId() };
    if (deviceId && deviceKey) {
      extra["X-Cortana-Device"] = deviceId;
      extra["X-Cortana-Device-Key"] = deviceKey;
    }
    const res = await fetch(`${this.normalizeUrl(baseUrl)}${this.endpoints.chat}`, {
      method: "POST",
      headers: this.authHeaders(token, extra),
      redirect: "error",
      body: JSON.stringify({ text, source: "mobile", speak })
    });
    if (!res.ok) throw new Error(`Chat failed: HTTP ${res.status}`);

    const state = { full: "", reply: "", transcript: "", audioBase64: null, sentText: String(text || "") };
    await this._readReplyStream(res, state, onDelta, { onAudioChunk, onDeviceAction });
    return { reply: state.full || state.reply, audioBase64: state.audioBase64 };
  },

  async sendVoiceWav(baseUrl, token, wavBlob, { speak = true, requestId, deviceId, deviceKey, onAudioChunk, onDeviceAction } = {}) {
    const extra = { "Content-Type": "audio/wav", "X-Cortana-Request-Id": requestId || this.newRequestId() };
    if (deviceId && deviceKey) {
      extra["X-Cortana-Device"] = deviceId;
      extra["X-Cortana-Device-Key"] = deviceKey;
    }
    const url = `${this.normalizeUrl(baseUrl)}${this.endpoints.voiceIn}?speak=${speak ? "true" : "false"}`;
    const res = await fetch(url, {
      method: "POST",
      headers: this.authHeaders(token, extra),
      redirect: "error",
      body: wavBlob
    });
    if (!res.ok) throw new Error(`Voice failed: HTTP ${res.status}`);

    const state = { full: "", reply: "", transcript: "", audioBase64: null, sentText: "" };
    await this._readReplyStream(res, state, null, { onAudioChunk, onDeviceAction });
    return {
      transcript: state.transcript,
      reply: state.full || state.reply,
      audioBase64: state.audioBase64
    };
  },

  async sendImageMessage(
    baseUrl,
    token,
    imageBlob,
    {
      text = "",
      mimeType = "image/jpeg",
      fileName = "capture.jpg",
      speak = false,
      sessionId = "",
      requestId = "",
      deviceId = "",
      deviceKey = "",
      onDelta,
      onAudioChunk,
      onDeviceAction
    } = {}
  ) {
    const allowed = new Set(["image/jpeg", "image/png", "image/webp"]);
    const type = String(mimeType || (imageBlob && imageBlob.type) || "").toLowerCase();
    if (!allowed.has(type)) {
      throw new Error("Unsupported image type. Use JPEG, PNG, or WebP.");
    }
    if (!imageBlob || !imageBlob.size) {
      throw new Error("Captured image is empty.");
    }
    if (imageBlob.size > 4 * 1024 * 1024) {
      throw new Error("Image exceeds 4 MB limit.");
    }

    const msgId = requestId || this.newRequestId();
    const extra = { "X-Cortana-Request-Id": msgId };
    if (deviceId && deviceKey) {
      extra["X-Cortana-Device"] = deviceId;
      extra["X-Cortana-Device-Key"] = deviceKey;
    }

    const form = new FormData();
    form.append("v", "1");
    form.append("source", "cortana_show");
    form.append("messageId", msgId);
    if (sessionId) form.append("sessionId", sessionId);
    form.append("text", String(text || "").trim() || "What do you see?");
    form.append("speak", speak ? "true" : "false");
    form.append("image", imageBlob, fileName);

    const res = await fetch(`${this.normalizeUrl(baseUrl)}${this.endpoints.attachmentsChat}`, {
      method: "POST",
      headers: this.authHeaders(token, extra),
      redirect: "error",
      body: form
    });
    if (res.status === 404 || res.status === 405 || res.status === 501) {
      throw new Error(
        `Core does not expose ${this.endpoints.attachmentsChat} yet (HTTP ${res.status}). Camera transfer requires Core's Gemma vision attachment endpoint.`
      );
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error(`Image upload rejected (HTTP ${res.status} — check pairing token or device permissions).`);
    }
    if (!res.ok) {
      throw new Error(`Image upload failed: HTTP ${res.status}`);
    }

    const state = {
      full: "",
      reply: "",
      transcript: "",
      audioBase64: null,
      sentText: String(text || "")
    };
    await this._readReplyStream(res, state, onDelta, { onAudioChunk, onDeviceAction });
    return { reply: state.full || state.reply, audioBase64: state.audioBase64, messageId: msgId };
  }
};
