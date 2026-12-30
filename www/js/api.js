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

  async sendChat(baseUrl, token, text, { speak = false, onDelta } = {}) {
    const res = await fetch(`${this.normalizeUrl(baseUrl)}${this.endpoints.chat}`, {
      method: "POST",
      headers: this.authHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ text, source: "mobile", speak })
    });
    if (!res.ok) throw new Error(`Chat failed: HTTP ${res.status}`);

    const ctype = (res.headers.get("content-type") || "").toLowerCase();
    if (ctype.includes("text/event-stream") && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let full = "";
      let audioBase64 = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || "";
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          try {
            const obj = JSON.parse(payload);
            if (obj.delta) {
              full += obj.delta;
              if (onDelta) onDelta(obj.delta, full);
            }
            if (obj.audioBase64) audioBase64 = obj.audioBase64;
            if (obj.reply && !full) full = obj.reply;
          } catch (_) {
            full += payload;
            if (onDelta) onDelta(payload, full);
          }
        }
      }
      return { reply: full, audioBase64 };
    }

    return res.json();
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
