/** Audio capture (MediaRecorder + 16 kHz WAV working copy + optional Web Speech) and speech output. */

export interface CapturedAudio {
  original: Blob; // exact MediaRecorder output, stored and hashed untouched
  working: Blob | null; // 16 kHz mono WAV for speech-to-text and clip playback
  durationSec: number;
  clientTranscript: string | null;
}

type SR = any;
const SpeechRecognitionImpl: SR = (globalThis as any).SpeechRecognition ?? (globalThis as any).webkitSpeechRecognition;
export const browserRecognitionAvailable = !!SpeechRecognitionImpl;

export class Recorder {
  private stream: MediaStream | null = null;
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private recognition: SR | null = null;
  private heard: string[] = [];
  private recognitionDone: Promise<void> = Promise.resolve();
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private startedAt = 0;

  async start(opts: { recognitionLang?: string | null } = {}) {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported(m));
    this.rec = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined);
    this.chunks = [];
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.rec.start();
    this.startedAt = performance.now();

    this.ctx = new AudioContext();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.ctx.createMediaStreamSource(this.stream).connect(this.analyser);

    this.heard = [];
    if (opts.recognitionLang && SpeechRecognitionImpl) {
      const r = new SpeechRecognitionImpl();
      r.lang = opts.recognitionLang;
      r.continuous = true;
      r.interimResults = false;
      r.onresult = (e: any) => {
        for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) this.heard.push(e.results[i][0].transcript);
      };
      this.recognitionDone = new Promise((resolve) => {
        r.onend = () => resolve();
        r.onerror = () => resolve();
      });
      try {
        r.start();
        this.recognition = r;
      } catch {
        this.recognition = null;
      }
    }
  }

  /** 0..1 input level, for the listening animation. */
  level(): number {
    if (!this.analyser) return 0;
    const buf = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteTimeDomainData(buf);
    let peak = 0;
    for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
    return Math.min(1, peak / 64);
  }

  async stop(): Promise<CapturedAudio> {
    const rec = this.rec!;
    const stopped = new Promise<void>((resolve) => (rec.onstop = () => resolve()));
    rec.stop();
    if (this.recognition) {
      this.recognition.stop();
      await Promise.race([this.recognitionDone, new Promise((r) => setTimeout(r, 2000))]);
    }
    await stopped;
    this.stream?.getTracks().forEach((t) => t.stop());
    await this.ctx?.close();
    const original = new Blob(this.chunks, { type: rec.mimeType || 'audio/webm' });
    let working: Blob | null = null;
    let durationSec = (performance.now() - this.startedAt) / 1000;
    try {
      const pcm = await toMono16k(original);
      working = encodeWav(pcm, 16000);
      durationSec = pcm.length / 16000;
    } catch (err) {
      console.warn('Could not make WAV working copy', err);
    }
    return { original, working, durationSec, clientTranscript: this.recognition ? this.heard.join(' ').trim() : null };
  }

  cancel() {
    try {
      this.rec?.stop();
      this.recognition?.abort?.();
    } catch {
      /* ignore */
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => undefined);
  }
}

async function toMono16k(blob: Blob): Promise<Float32Array> {
  const ctx = new AudioContext();
  const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  await ctx.close();
  const length = Math.ceil(decoded.duration * 16000);
  const off = new OfflineAudioContext(1, Math.max(1, length), 16000);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  return rendered.getChannelData(0);
}

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

// ------------------------------------------------------------------ speaking

let currentAudio: HTMLAudioElement | null = null;
let speakToken = 0;

export function stopSpeaking() {
  speakToken += 1;
  currentAudio?.pause();
  currentAudio = null;
  globalThis.speechSynthesis?.cancel();
}

/**
 * Speak text in the complainant's language: Sarvam voice from the server if available,
 * otherwise the browser voice. Resolves when finished (or quickly if no voice exists).
 */
export async function speak(text: string, lang: string, browserLang: string): Promise<void> {
  stopSpeaking();
  const token = speakToken;
  try {
    const res = await fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, language: lang }) });
    if (token !== speakToken) return;
    if (res.status === 200) {
      const url = URL.createObjectURL(await res.blob());
      const audio = new Audio(url);
      currentAudio = audio;
      await new Promise<void>((resolve) => {
        audio.onended = audio.onerror = audio.onpause = () => resolve();
        audio.play().catch(() => resolve());
      });
      URL.revokeObjectURL(url);
      return;
    }
  } catch {
    /* fall back to the browser voice */
  }
  if (token !== speakToken) return;
  await browserSpeak(text, browserLang);
}

function browserSpeak(text: string, browserLang: string): Promise<void> {
  const synth = globalThis.speechSynthesis;
  if (!synth) return Promise.resolve();
  const voices = synth.getVoices();
  const base = browserLang.split('-')[0];
  const voice = voices.find((v) => v.lang === browserLang) ?? voices.find((v) => v.lang.startsWith(base));
  if (!voice && base !== 'en') return Promise.resolve(); // no voice for this language on this device
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = browserLang;
    if (voice) u.voice = voice;
    u.rate = 0.9;
    u.onend = u.onerror = () => resolve();
    synth.speak(u);
    setTimeout(resolve, Math.max(4000, text.length * 120)); // safety net
  });
}

/** Spoken reference numbers read digit by digit. */
export function spellReference(ref: string): string {
  return ref.replace(/^NV-/, 'N V ').replace(/-/g, ' ').replace(/(\d)/g, '$1 ').trim();
}
