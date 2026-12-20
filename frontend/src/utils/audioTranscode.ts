const AUDIO_EXTENSIONS = [
  ".wav",
  ".mp3",
  ".m4a",
  ".aac",
  ".ogg",
  ".opus",
  ".webm",
  ".flac",
];

export function isAudioFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return (
    file.type.startsWith("audio/") ||
    AUDIO_EXTENSIONS.some((ext) => lower.endsWith(ext))
  );
}

export function encodePcmToWavBlob(samples: Float32Array, sampleRate: number): Blob {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true); // 16-bit
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

function resampleLinear(input: Float32Array, srcRate: number, dstRate: number): Float32Array {
  if (srcRate === dstRate || input.length === 0) return input;
  const ratio = srcRate / dstRate;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

export interface LiveMicSession {
  stop: () => Promise<File>;
  cancel: () => void;
}

export async function startLiveMicCapture(
  onLevel: (level: number) => void
): Promise<LiveMicSession> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Microphone access is not available in this browser.");
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: true,
      },
    });
  } catch {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  if (ctx.state === "suspended") {
    await ctx.resume();
  }

  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  const processor = ctx.createScriptProcessor(4096, 2, 1);
  // Tiny non-zero gain (-100 dB) prevents Chromium from culling ScriptProcessor callbacks
  const silentGain = ctx.createGain();
  silentGain.gain.value = 0.00001;

  // Backup MediaRecorder in case driver outputs zeroed ScriptProcessor buffers
  let backupRecorder: MediaRecorder | null = null;
  const backupChunks: Blob[] = [];
  if (typeof MediaRecorder !== "undefined") {
    try {
      backupRecorder = new MediaRecorder(stream);
      backupRecorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) backupChunks.push(ev.data);
      };
      backupRecorder.start(200);
    } catch {
      backupRecorder = null;
    }
  }

  const chunks: Float32Array[] = [];
  let totalSamples = 0;
  let stopped = false;

  processor.onaudioprocess = (ev) => {
    if (stopped) return;
    const ch0 = ev.inputBuffer.getChannelData(0);
    const ch1 = ev.inputBuffer.numberOfChannels > 1 ? ev.inputBuffer.getChannelData(1) : ch0;
    const copy = new Float32Array(ch0.length);
    for (let i = 0; i < ch0.length; i++) {
      copy[i] = Math.abs(ch0[i]) >= Math.abs(ch1[i]) ? ch0[i] : ch1[i];
    }
    chunks.push(copy);
    totalSamples += copy.length;
  };

  source.connect(analyser);
  source.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(ctx.destination);

  const timeData = new Float32Array(analyser.fftSize);
  const meterTimer = window.setInterval(() => {
    if (stopped) return;
    analyser.getFloatTimeDomainData(timeData);
    let sumSq = 0;
    for (let i = 0; i < timeData.length; i++) {
      sumSq += timeData[i] * timeData[i];
    }
    const rms = Math.sqrt(sumSq / timeData.length);
    onLevel(Math.min(1, rms * 5.5));
  }, 60);

  const cleanup = () => {
    stopped = true;
    window.clearInterval(meterTimer);
    try {
      processor.disconnect();
      analyser.disconnect();
      source.disconnect();
      silentGain.disconnect();
    } catch {
      // ignore
    }
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close().catch(() => {});
  };

  return {
    cancel: () => {
      if (backupRecorder && backupRecorder.state !== "inactive") {
        try {
          backupRecorder.stop();
        } catch {
          // ignore
        }
      }
      cleanup();
    },
    stop: async () => {
      const sampleRate = ctx.sampleRate || 48000;
      const backupStopped = new Promise<void>((resolve) => {
        if (!backupRecorder || backupRecorder.state === "inactive") {
          resolve();
          return;
        }
        backupRecorder.onstop = () => resolve();
        try {
          backupRecorder.stop();
        } catch {
          resolve();
        }
      });
      await backupStopped;
      cleanup();

      let merged = new Float32Array(totalSamples);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.length;
      }

      const measurePeak = (arr: Float32Array) => {
        let p = 0;
        for (let i = 0; i < arr.length; i++) {
          const a = Math.abs(arr[i]);
          if (a > p) p = a;
        }
        return p;
      };

      // If ScriptProcessor captured empty buffers on a driver quirk, decode MediaRecorder backup
      let effectiveRate = sampleRate;
      if ((merged.length < sampleRate * 0.25 || measurePeak(merged) < 0.005) && backupChunks.length > 0) {
        try {
          const backupBlob = new Blob(backupChunks, { type: backupRecorder?.mimeType || "audio/webm" });
          const backupFile = new File([backupBlob], "backup_mic.webm", { type: backupBlob.type });
          const decodedWav = await normalizeAudioFileToWav(backupFile);
          const buf = await decodedWav.arrayBuffer();
          const i16 = new Int16Array(buf, 44);
          const f32 = new Float32Array(i16.length);
          for (let i = 0; i < i16.length; i++) f32[i] = i16[i] / 32768;
          merged = f32;
          effectiveRate = 16000;
        } catch {
          // keep merged and report clear message below
        }
      }

      if (merged.length < effectiveRate * 0.35) {
        throw new Error("Recording was too short. Hold and speak for at least 1–2 seconds.");
      }

      let mean = 0;
      for (let i = 0; i < merged.length; i++) mean += merged[i];
      mean /= merged.length;

      let peak = 0;
      for (let i = 0; i < merged.length; i++) {
        merged[i] -= mean;
        const abs = Math.abs(merged[i]);
        if (abs > peak) peak = abs;
      }

      if (peak < 0.004) {
        throw new Error(
          "Your microphone captured near-silence. Check that your mic isn't muted or try speaking closer."
        );
      }

      // Normalize speech clearly to 0.85 peak for audible playback
      if (peak < 0.78) {
        const gain = Math.min(0.85 / peak, 22);
        for (let i = 0; i < merged.length; i++) {
          merged[i] = Math.max(-0.98, Math.min(0.98, merged[i] * gain));
        }
      }

      const downsampled = resampleLinear(merged, effectiveRate, 16000);
      const wavBlob = encodePcmToWavBlob(downsampled, 16000);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(11, 19);
      return new File([wavBlob], `mic_voice_${stamp}.wav`, { type: "audio/wav" });
    },
  };
}

export async function normalizeAudioFileToWav(file: File): Promise<File> {
  const lower = file.name.toLowerCase();
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const isAlreadyRiffWave =
    header.length >= 12 &&
    header[0] === 0x52 &&
    header[1] === 0x49 &&
    header[2] === 0x46 &&
    header[3] === 0x46 &&
    header[8] === 0x57 &&
    header[9] === 0x41 &&
    header[10] === 0x56 &&
    header[11] === 0x45;

  if (lower.endsWith(".wav") && isAlreadyRiffWave) {
    return file;
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error("Browser audio decoder unavailable; please upload a PCM WAV file.");
  }

  const ctx = new AudioCtx();
  try {
    const arrayBuf = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuf);
    const targetRate = 16000;
    const frameCount = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offline = new OfflineAudioContext(1, frameCount, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    const mono = rendered.getChannelData(0);
    const wavBlob = encodePcmToWavBlob(mono, targetRate);
    const baseName = file.name.replace(/\.[^.]+$/, "") || "voice_clip";
    return new File([wavBlob], `${baseName}.wav`, { type: "audio/wav" });
  } finally {
    await ctx.close().catch(() => {});
  }
}
