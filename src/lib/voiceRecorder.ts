import { tauriApi } from './tauriApi';
import type { VoiceRecordingResult } from '../types/domain';

const TARGET_SAMPLE_RATE = 16_000;

/*
    Decode raw 16-bit signed little-endian PCM bytes encoded as Base64 into
    normalized Float32 audio samples (-1.0..1.0) expected by Whisper.
*/
export function pcmInt16Base64ToFloat32(pcmBase64: string): Float32Array {
  if (!pcmBase64) return new Float32Array(0);
  const bin = atob(pcmBase64);
  const sampleCount = Math.floor(bin.length / 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const lo = bin.charCodeAt(i * 2) & 0xff;
    const hi = bin.charCodeAt(i * 2 + 1) & 0xff;
    let val = (hi << 8) | lo;
    if (val >= 0x8000) val -= 0x10000;
    out[i] = val / 32768;
  }
  return out;
}

/*
    Gently normalize quiet microphone recordings and pad short clips (< 1s)
    with brief trailing silence so single words like "hello" transcribe
    accurately without clipping.
*/
export function prepareAudioForWhisper(samples: Float32Array): Float32Array {
  if (samples.length === 0) return samples;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i]);
    if (abs > peak) peak = abs;
  }

  const gain = peak > 0.012 && peak < 0.45 ? Math.min(8.0, 0.72 / peak) : 1.0;
  const padSamples = samples.length < TARGET_SAMPLE_RATE ? Math.floor(TARGET_SAMPLE_RATE * 0.25) : 0;
  const prepared = new Float32Array(samples.length + padSamples);

  for (let i = 0; i < samples.length; i++) {
    const v = samples[i] * gain;
    prepared[i] = v > 1 ? 1 : v < -1 ? -1 : v;
  }
  return prepared;
}

/*
    Strip bracketed non-speech artifacts produced by Whisper on pure silence
    (such as "[BLANK_AUDIO]", "(silence)", "[inaudible]").
*/
export function cleanWhisperTranscript(raw: string): string {
  const cleaned = raw
    .replace(/\[(?:blank[_\s-]*audio|silence|music|inaudible|no[_\s-]*audio|applause|laughter)\]/gi, '')
    .replace(/\((?:silence|music|inaudible|no\s+audio|applause|laughter|background\s+noise)\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned;
}

/*
    Linearly resample mono Float32 audio from an arbitrary Web Audio sample
    rate (e.g. 48 kHz) down to 16 kHz for browser preview fallback.
*/
export function resampleTo16kHz(samples: Float32Array, sourceRate: number): Float32Array {
  if (sourceRate === TARGET_SAMPLE_RATE || samples.length === 0) {
    return samples;
  }
  const ratio = sourceRate / TARGET_SAMPLE_RATE;
  const newLength = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = samples[Math.min(idx, samples.length - 1)];
    const s1 = samples[Math.min(idx + 1, samples.length - 1)];
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

interface WorkerResponse {
  id: number;
  type: 'progress' | 'result' | 'error';
  message?: string;
  percent?: number | null;
  text?: string;
  error?: string;
}

let sharedWorker: Worker | null = null;
let nextReqId = 1;

function getWhisperWorker(): Worker {
  if (!sharedWorker) {
    sharedWorker = new Worker(new URL('./whisperWorker.ts', import.meta.url), {
      type: 'module',
    });
  }
  return sharedWorker;
}

export function warmupWhisperModel(
  modelId?: string,
  onProgress?: (statusText: string, percent: number | null) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const worker = getWhisperWorker();
    const reqId = nextReqId++;
    const handleMessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      if (!msg || msg.id !== reqId) return;
      if (msg.type === 'progress') {
        onProgress?.(msg.message ?? 'Downloading speech model...', msg.percent ?? null);
      } else if (msg.type === 'result') {
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
        resolve();
      } else if (msg.type === 'error') {
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
        reject(new Error(msg.error || 'Failed to warm up speech model'));
      }
    };
    const handleError = (err: ErrorEvent) => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      reject(new Error(err.message || 'Speech worker crashed'));
    };
    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);
    worker.postMessage({ id: reqId, type: 'warmup', modelId });
  });
}

export function transcribeFloat32WithWhisper(
  audio: Float32Array,
  onProgress?: (statusText: string, percent: number | null) => void,
  modelId?: string
): Promise<string> {
  return new Promise((resolve, reject) => {
    const worker = getWhisperWorker();
    const reqId = nextReqId++;

    const handleMessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      if (!msg || msg.id !== reqId) return;
      if (msg.type === 'progress') {
        onProgress?.(msg.message ?? 'Converting voice to text...', msg.percent ?? null);
      } else if (msg.type === 'result') {
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
        resolve(cleanWhisperTranscript(msg.text ?? ''));
      } else if (msg.type === 'error') {
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
        reject(new Error(msg.error || 'Speech transcription failed'));
      }
    };

    const handleError = (err: ErrorEvent) => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      reject(new Error(err.message || 'Speech worker crashed'));
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);

    const prepared = prepareAudioForWhisper(audio);
    worker.postMessage({ id: reqId, type: 'transcribe', modelId, audio: prepared }, [prepared.buffer]);
  });
}

/*
    Transcribe a native Tauri VoiceRecordingResult using local quantized Whisper,
    with graceful fallback to offline Windows SAPI WAV recognition if the first
    model download fails without internet connectivity.
*/
export async function transcribeRecordingPayload(
  payload: VoiceRecordingResult,
  language: string | null,
  onProgress?: (statusText: string, percent: number | null) => void,
  modelId?: string
): Promise<string> {
  const floatSamples = pcmInt16Base64ToFloat32(payload.pcmBase64);
  if (floatSamples.length < 1200) {
    return '';
  }
  try {
    return await transcribeFloat32WithWhisper(floatSamples, onProgress, modelId);
  } catch (whisperErr) {
    const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
    if (inTauri && payload.wavBase64) {
      onProgress?.('Trying offline Windows speech fallback...', null);
      try {
        const offlineText = await tauriApi.voiceTranscribeOffline(payload.wavBase64, language);
        if (offlineText.trim()) {
          return offlineText.trim();
        }
      } catch {
        /* surface original whisper error below */
      }
    }
    throw whisperErr;
  }
}

/*
    Browser-mode microphone recorder fallback (used when running Vite outside
    Tauri) capturing mono PCM with live 25 fps RMS loudness callback.
*/
export class BrowserMicRecorder {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private chunks: Float32Array[] = [];
  private sampleRate = 48_000;
  private lastLevelAt = 0;

  async start(onLevel: (level: number) => void): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone recording is unavailable in this browser.');
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(2048, 1, 1);

    this.stream = stream;
    this.ctx = ctx;
    this.source = source;
    this.processor = processor;
    this.sampleRate = ctx.sampleRate || 48_000;
    this.chunks = [];

    processor.onaudioprocess = (ev) => {
      const data = ev.inputBuffer.getChannelData(0);
      const copy = new Float32Array(data.length);
      copy.set(data);
      this.chunks.push(copy);

      const now = performance.now();
      if (now - this.lastLevelAt >= 35) {
        this.lastLevelAt = now;
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          sumSq += data[i] * data[i];
        }
        const rms = Math.sqrt(sumSq / Math.max(1, data.length));
        const level = rms < 0.0035 ? 0 : Math.min(100, Math.round(Math.pow(rms / 0.16, 0.58) * 100));
        onLevel(level);
      }
    };

    source.connect(processor);
    processor.connect(ctx.destination);
  }

  stop(): Float32Array {
    try {
      this.processor?.disconnect();
      this.source?.disconnect();
      this.stream?.getTracks().forEach((t) => t.stop());
      void this.ctx?.close();
    } catch {
      /* ignore teardown errors */
    }
    this.processor = null;
    this.source = null;
    this.stream = null;
    this.ctx = null;

    let total = 0;
    for (const c of this.chunks) total += c.length;
    const merged = new Float32Array(total);
    let offset = 0;
    for (const c of this.chunks) {
      merged.set(c, offset);
      offset += c.length;
    }
    this.chunks = [];
    return resampleTo16kHz(merged, this.sampleRate);
  }
}
