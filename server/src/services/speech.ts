/**
 * Speech service layer: Sarvam AI (real), Browser (client did Web Speech recognition) and Demo (mock).
 * All three implement the same interface (SRS-D-002).
 */
import { config, speechProviderName } from '../config.ts';
import type { Segment } from '../types.ts';
import { SarvamAIClient, SarvamAIError } from 'sarvamai';
import { buildWav, parseWav, splitWav } from '../util/wav.ts';
import { demoTranslate, scriptForLanguage } from '../demo/scripts.ts';

export interface TranscribeInput {
  language: string;
  questionKey: string;
  kind: 'original' | 'correction';
  wav: Buffer | null; // 16 kHz mono working copy
  durationSec: number | null;
  clientTranscript: string | null; // from Web Speech API, when used
}

export interface TranscribeResult {
  text: string;
  segments: Segment[];
  provider: string;
}

export interface SpeechService {
  name: string;
  transcribe(input: TranscribeInput): Promise<TranscribeResult>;
  /** Returns null when this provider cannot translate (the LLM translates instead). */
  translate(text: string, source: string, target: string): Promise<string | null>;
  /** Returns null when the client should fall back to the browser voice. */
  tts(text: string, language: string): Promise<Buffer | null>;
}

const STT_MAX_SEC = 25; // Sarvam sync limit is 30 s per request; keep a margin

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Official Sarvam SDK client. The key is read from the environment only (never logged). */
let client: SarvamAIClient | null = null;
function sarvam(): SarvamAIClient {
  if (!config.sarvamKey) throw new Error('SARVAM_API_KEY is not set');
  client ??= new SarvamAIClient({ apiSubscriptionKey: config.sarvamKey, maxRetries: 2, timeoutInSeconds: 60 });
  return client;
}

/** Turn SDK errors into short messages without echoing request data. */
async function call<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof SarvamAIError) {
      const body = typeof err.body === 'object' ? JSON.stringify(err.body).slice(0, 300) : String(err.body ?? '');
      throw new HttpError(err.statusCode ?? 500, `Sarvam ${what} failed (${err.statusCode ?? '?'}): ${body}`);
    }
    throw err;
  }
}

export const sarvamSpeech: SpeechService = {
  name: 'sarvam',
  async transcribe({ language, wav, durationSec }) {
    if (!wav) throw new Error('No audio to transcribe');
    const texts: string[] = [];
    const segments: Segment[] = [];
    for (const chunk of splitWav(wav, STT_MAX_SEC)) {
      const res = await call('speech-to-text', () =>
        sarvam().speechToText.transcribe({
          file: { data: chunk.wav, filename: 'audio.wav', contentType: 'audio/wav' },
          model: config.sarvamSttModel as any,
          mode: 'verbatim',
          language_code: language as any,
          timestamp_granularity: 'segment',
        }),
      );
      const text = (res.transcript ?? '').trim();
      if (text) texts.push(text);
      if (res.segments?.length) {
        for (const s of res.segments) segments.push({ start: chunk.offsetSec + s.start, end: chunk.offsetSec + s.end, text: s.text });
      } else if (text) {
        // No timestamps returned: the chunk itself is the segment (we keep our own offsets).
        const len = Math.min(STT_MAX_SEC, (durationSec ?? STT_MAX_SEC) - chunk.offsetSec);
        segments.push({ start: chunk.offsetSec, end: chunk.offsetSec + len, text });
      }
    }
    return { text: texts.join(' '), segments, provider: `sarvam:${config.sarvamSttModel}:verbatim` };
  },
  async translate(text, source, target) {
    if (source === target) return text;
    const out: string[] = [];
    for (const input of splitForLimit(text, 1800)) {
      const res = await call('translate', () =>
        sarvam().text.translate({
          input,
          source_language_code: source as any,
          target_language_code: target as any,
          model: config.sarvamTranslateModel as any,
          ...(config.sarvamTranslateModel.startsWith('mayura') ? { mode: 'formal' as const } : {}),
        }),
      );
      out.push(res.translated_text);
    }
    return out.join(' ');
  },
  async tts(text, language) {
    const parts: Buffer[] = [];
    for (const part of splitForLimit(text, 2000)) {
      const res = await call('text-to-speech', () =>
        sarvam().textToSpeech.convert({
          text: part,
          language_code: language as any,
          model: config.sarvamTtsModel as any,
          output_audio_codec: 'wav',
          pace: 0.9,
          ...(config.sarvamTtsSpeaker ? { speaker: config.sarvamTtsSpeaker as any } : {}),
        }),
      );
      for (const a of res.audios ?? []) parts.push(Buffer.from(a, 'base64'));
    }
    return parts.length ? joinWavs(parts) : null;
  },
};

/** Join several WAV files (same format) into one. */
export function joinWavs(wavs: Buffer[]): Buffer {
  if (wavs.length === 1) return wavs[0];
  const first = parseWav(wavs[0]);
  const pcm = wavs.map((w) => {
    const info = parseWav(w);
    return w.subarray(info.dataOffset, info.dataOffset + info.dataLength);
  });
  return buildWav(Buffer.concat(pcm), first.sampleRate, first.channels, first.bitsPerSample);
}

/** No Sarvam key: the browser recognised the speech; we store what it heard. */
export const browserSpeech: SpeechService = {
  name: 'browser',
  async transcribe({ clientTranscript, durationSec }) {
    const text = (clientTranscript ?? '').trim();
    return { text, segments: text ? [{ start: 0, end: durationSec ?? 0, text }] : [], provider: 'browser-web-speech' };
  },
  async translate() {
    return null;
  },
  async tts() {
    return null;
  },
};

/** Demo Mode: returns the scripted answer for the question, timed across the real recording. */
export const demoSpeech: SpeechService = {
  name: 'demo',
  async transcribe({ language, questionKey, kind, durationSec }) {
    const script = scriptForLanguage(language);
    let text: string;
    if (kind === 'correction') text = script.correction.text;
    else if (questionKey === 'free') text = Object.values(script.answers).map((a) => a!.text).join(' ');
    else text = script.answers[questionKey as keyof typeof script.answers]?.text ?? '';
    return { text, segments: timeSentences(text, durationSec ?? Math.max(3, text.length * 0.08)), provider: 'demo-mock' };
  },
  async translate(text, source, target) {
    if (source === target) return text;
    return demoTranslate(text) ?? `[demo translation] ${text}`;
  },
  async tts() {
    return null;
  },
};

export function getSpeech(): SpeechService {
  const name = speechProviderName();
  return name === 'demo' ? demoSpeech : name === 'sarvam' ? sarvamSpeech : browserSpeech;
}

/** Split text into sentences and spread them across the duration in proportion to length. */
export function timeSentences(text: string, durationSec: number): Segment[] {
  const sentences = text.match(/[^।.!?]+[।.!?]?/gu)?.map((s) => s.trim()).filter(Boolean) ?? [];
  const total = sentences.reduce((n, s) => n + s.length, 0) || 1;
  let t = 0;
  return sentences.map((s) => {
    const len = (durationSec * s.length) / total;
    const seg = { start: round1(t), end: round1(t + len), text: s };
    t += len;
    return seg;
  });
}

function splitForLimit(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const sentences = text.match(/[^।.!?]+[।.!?]?\s*/gu) ?? [text];
  const out: string[] = [];
  let cur = '';
  for (const s of sentences) {
    if ((cur + s).length > max && cur) {
      out.push(cur.trim());
      cur = '';
    }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
