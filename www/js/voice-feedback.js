// Read-only telemetry; no extra microphone, recording, network request or audio graph.
(function (root) {
  function normalize(snapshot) {
    const state = ["listening","thinking","speaking"].includes(snapshot?.state) ? snapshot.state : "idle";
    const level = ["listening","speaking"].includes(state) && Number.isFinite(snapshot?.level)
      ? Math.max(0, Math.min(1, snapshot.level)) : 0;
    return {state, level};
  }
  function select(web, native) {
    const own = normalize(web);
    return own.state === "idle" ? normalize(native) : own;
  }
  function pcmMeter(bytes) {
    try {
      const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const id = at => String.fromCharCode(...bytes.subarray(at, at + 4));
      let rate = 0, channels = 0, bits = 0, format = 0, start = 0, len = 0;
      if (id(0) !== "RIFF" || id(8) !== "WAVE") return () => 0;
      for (let p = 12; p + 8 <= bytes.length;) {
        const n = v.getUint32(p+4,true);
        if (id(p) === "fmt " && n >= 16 && p+24 <= bytes.length) {
          format=v.getUint16(p+8,true); channels=v.getUint16(p+10,true);
          rate=v.getUint32(p+12,true); bits=v.getUint16(p+22,true);
        } else if (id(p) === "data") { start=p+8; len=Math.min(n,bytes.length-start); break; }
        p += 8+n+(n&1);
      }
      if (format!==1 || bits!==16 || !rate || !channels || !len) return () => 0;
      return seconds => {
        const off = Math.min(len, Math.floor(Math.max(0,seconds)*rate)*channels*2);
        const end = Math.min(len,off+Math.ceil(rate/25)*channels*2);
        let peak=0;
        for (let i=off;i+1<end;i+=2) peak=Math.max(peak,Math.abs(v.getInt16(start+i,true)));
        return peak/32768;
      };
    } catch (_) { return () => 0; }
  }
  root.CortanaVoiceFeedback = { normalize, select, pcmMeter };
})(typeof window === "undefined" ? globalThis : window);
