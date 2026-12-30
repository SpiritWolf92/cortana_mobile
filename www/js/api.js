// Single-file API contract matching Cortana Mobile Link Phase 1 (Windows desktop bridge).
// Update paths here if the desktop bridge changes any route name.
window.CORTANA_API = {
  endpoints: {
    status: "/api/status",
    history: "/api/history",
    chat: "/api/chat",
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

  async fetchStatus(baseUrl, token) {
    const res = await fetch(`${this.normalizeUrl(baseUrl)}${this.endpoints.status}`, {
      headers: this.authHeaders(token)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} (${res.status === 401 ? "invalid token" : "unreachable"})`);
    return res.json();
  },

  async fetchHistory(baseUrl, token) {
    const res = await fetch(`${this.normalizeUrl(baseUrl)}${this.endpoints.history}`, {
      headers: this.authHeaders(token)
    });
    if (!res.ok) throw new Error(`History failed: HTTP ${res.status}`);
    return res.json();
  },

  _extractPayload(obj, state, onDelta) {
    if (!obj || typeof obj !== "object") return;
    const chunk = obj.delta ?? obj.token ?? obj.chunk ?? "";
    if (typeof chunk === "string" && chunk) {
      state.full += chunk;
      if (onDelta) onDelta(chunk, state.full);
    }
    if (obj.audioBase64) state.audioBase64 = obj.audioBase64;
    else if (obj.audio) state.audioBase64 = obj.audio;

    if (typeof obj.reply === "string" && obj.reply) {
      state.reply = obj.reply;
      if (!state.full && onDelta) onDelta(obj.reply, obj.reply);
    } else if (typeof obj.text === "string" && obj.text && !chunk && !state.reply) {
      state.reply = obj.text;
    } else if (typeof obj.message === "string" && obj.message && !chunk && !state.reply) {
      state.reply = obj.message;
    }
  },

  async sendChat(baseUrl, token, text, { speak = false, onDelta } = {}) {
    const res = await fetch(`${this.normalizeUrl(baseUrl)}${this.endpoints.chat}`, {
      method: "POST",
      headers: this.authHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ text, source: "mobile", speak })
    });
    if (!res.ok) throw new Error(`Chat failed: HTTP ${res.status}`);

    const state = { full: "", reply: "", audioBase64: null };

    // Stream-friendly reader handles SSE (data: ...), NDJSON (one JSON object/line), and plain JSON.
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
          const obj = JSON.parse(line);
          this._extractPayload(obj, state, onDelta);
        } catch (_) {
          // Non-JSON chunk fallback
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

      return { reply: state.full || state.reply, audioBase64: state.audioBase64 };
    }

    // Fallback when ReadableStream is unavailable: try single JSON, then line-by-line NDJSON/SSE.
    const rawText = await res.text();
    try {
      const obj = JSON.parse(rawText);
      this._extractPayload(obj, state, onDelta);
    } catch (_) {
      for (const rawLine of rawText.split(/\r?\n/)) {
        let line = rawLine.trim();
        if (!line || line === "[DONE]" || line.startsWith(":")) continue;
        if (line.startsWith("data:")) line = line.slice(5).trim();
        if (!line || line === "[DONE]") continue;
        try {
          this._extractPayload(JSON.parse(line), state, onDelta);
        } catch (__) {
          state.full += line;
        }
      }
    }
    return { reply: state.full || state.reply, audioBase64: state.audioBase64 };
  },

  async sendVoiceWav(baseUrl, token, wavBlob, { speak = true } = {}) {
    const url = `${this.normalizeUrl(baseUrl)}${this.endpoints.voiceIn}?speak=${speak ? "true" : "false"}`;
    const res = await fetch(url, {
      method: "POST",
      headers: this.authHeaders(token, { "Content-Type": "audio/wav" }),
      body: wavBlob
    });
    if (!res.ok) throw new Error(`Voice failed: HTTP ${res.status}`);
    return res.json();
  }
};
