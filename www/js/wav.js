// Pure client-side 16 kHz mono 16-bit PCM WAV recorder for Cortana WhisperSession.
window.CortanaWav = {
  TARGET_RATE: 16000,

  async startRecording() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Microphone API unavailable in this WebView");
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }
      });
    } catch (firstErr) {
      // Retry with minimal constraints for stricter Android WebView audio drivers.
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    if (ctx.state === "suspended") await ctx.resume();
    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    let totalSamples = 0;
    let peak = 0;

    processor.onaudioprocess = (ev) => {
      const input = ev.inputBuffer.getChannelData(0);
      peak = 0;
      for (const sample of input) peak = Math.max(peak, Math.abs(sample));
      const copy = new Float32Array(input.length);
      copy.set(input);
      chunks.push(copy);
      totalSamples += copy.length;
    };

    source.connect(processor);
    processor.connect(ctx.destination);

    return {
      getLevel: () => peak,
      stop: async () => {
        processor.disconnect();
        source.disconnect();
        stream.getTracks().forEach((t) => t.stop());
        const inputRate = ctx.sampleRate;
        await ctx.close();

        const merged = new Float32Array(totalSamples);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.length;
        }
        const resampled = this.resampleLinear(merged, inputRate, this.TARGET_RATE);
        return this.encodePcm16Wav(resampled, this.TARGET_RATE);
      }
    };
  },

  resampleLinear(samples, srcRate, dstRate) {
    if (srcRate === dstRate || samples.length === 0) return samples;
    const ratio = srcRate / dstRate;
    const outLen = Math.max(1, Math.round(samples.length / ratio));
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = samples[Math.min(idx, samples.length - 1)];
      const s1 = samples[Math.min(idx + 1, samples.length - 1)];
      out[i] = s0 + (s1 - s0) * frac;
    }
    return out;
  },

  encodePcm16Wav(samples, sampleRate) {
    const dataLen = samples.length * 2;
    const buffer = new ArrayBuffer(44 + dataLen);
    const view = new DataView(buffer);

    const writeStr = (off, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
    };

    writeStr(0, "RIFF");
    view.setUint32(4, 36 + dataLen, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true); // byte rate
    view.setUint16(32, 2, true); // block align
    view.setUint16(34, 16, true); // bits per sample
    writeStr(36, "data");
    view.setUint32(40, dataLen, true);

    let off = 44;
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      off += 2;
    }
    return new Blob([buffer], { type: "audio/wav" });
  }
};
