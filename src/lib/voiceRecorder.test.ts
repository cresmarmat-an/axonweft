import { describe, expect, it } from 'vitest';
import {
  cleanWhisperTranscript,
  pcmInt16Base64ToFloat32,
  prepareAudioForWhisper,
  resampleTo16kHz,
} from './voiceRecorder';

describe('voiceRecorder audio utilities', () => {
  it('decodes 16-bit signed LE PCM base64 accurately', () => {
    const samples = new Int16Array([0, 16384, -16384, 32767, -32768]);
    const bytes = new Uint8Array(samples.buffer);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    const b64 = btoa(bin);

    const decoded = pcmInt16Base64ToFloat32(b64);
    expect(decoded.length).toBe(5);
    expect(decoded[0]).toBeCloseTo(0, 4);
    expect(decoded[1]).toBeCloseTo(0.5, 3);
    expect(decoded[2]).toBeCloseTo(-0.5, 3);
    expect(decoded[3]).toBeCloseTo(1.0, 3);
    expect(decoded[4]).toBeCloseTo(-1.0, 3);
  });

  it('normalizes quiet audio and pads short clips for short words like hello', () => {
    const quiet = new Float32Array(4000);
    for (let i = 0; i < quiet.length; i++) {
      quiet[i] = Math.sin(i * 0.1) * 0.1;
    }
    const prepared = prepareAudioForWhisper(quiet);
    expect(prepared.length).toBe(4000 + 4000);
    let maxAbs = 0;
    for (let i = 0; i < prepared.length; i++) {
      maxAbs = Math.max(maxAbs, Math.abs(prepared[i]));
    }
    expect(maxAbs).toBeGreaterThan(0.65);
    expect(maxAbs).toBeLessThanOrEqual(1.0);
  });

  it('resamples 48kHz audio down to 16kHz cleanly', () => {
    const src = new Float32Array(4800);
    for (let i = 0; i < src.length; i++) src[i] = i / 4800;
    const dst = resampleTo16kHz(src, 48000);
    expect(dst.length).toBe(1600);
    expect(dst[0]).toBeCloseTo(0, 3);
    expect(dst[dst.length - 1]).toBeGreaterThan(0.95);
  });

  it('strips whisper silence artifacts while preserving spoken text', () => {
    expect(cleanWhisperTranscript(' [BLANK_AUDIO] ')).toBe('');
    expect(cleanWhisperTranscript(' (silence) Hello world ')).toBe('Hello world');
    expect(cleanWhisperTranscript('Hello, please fix the login bug.')).toBe(
      'Hello, please fix the login bug.'
    );
  });
});
