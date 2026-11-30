// Sarvam AI speech and language (PRD P7, SRS-P-005/006/007/008), through the official
// `sarvamai` SDK. Checked against Sarvam's docs and SDK 1.1.23 on 2026-11-30.
//
// - Speech-to-text: saaras:v4 in VERBATIM mode. It keeps the exact spoken words: fillers,
//   and numbers as spoken. That's what the record needs (core technique 4).
//   Segment timestamps are requested, so FIR fields can point at the exact moment in the audio.
//   The sync REST call accepts at most 30 s of audio. Longer answers (e.g. the free story) go
//   through the batch job API (up to 2 h). If the sync call rejects an answer as too long,
//   it retries as a batch job.
// - Translation: mayura:v1, formal. In this team's earlier tests, sarvam-translate:v1 added
//   events that were never spoken, so it is not the default.
// - Speech: bulbul:v4-flash, slightly slow pace (calm, for elderly listeners). Text is split
//   at the 2,500-character limit.
// - Retries: 429 and 5xx get exponential backoff. 400/402/403/422 are never retried
//   (Sarvam errors guide).
import { SarvamAIClient, SarvamAIError } from 'sarvamai';
import { providerLanguageCode } from '@nyaya/shared';
import type { SpeechService, SynthesizedSpeech, Timing, TranscribeInput, TranscribeResult, TranslateResult } from './SpeechService.js';

export interface SarvamSettings {
  apiKey: string;
  sttModel: string;
  translateModel: string;
  ttsModel: string;
  ttsSpeaker?: string;
  baseUrl?: string;
  /** Injectable for tests. */
  fetch?: typeof fetch;
  /** Polling for batch jobs. */
  batchPollMs?: number;
  batchTimeoutMs?: number;
  /** Backoff base for retries. */
  retryBaseMs?: number;
}

const SYNC_LIMIT_MS = 30_000;
const SYNC_SAFE_MS = 28_000; // margin: the client-reported duration is approximate
const TRANSLATE_LIMIT = 1000; // mayura:v1 (sarvam-translate:v1 allows 2000)
const TTS_LIMIT = 2500;

export class SarvamRequestError extends Error {
  constructor(
    public readonly op: string,
    public readonly status: number | undefined,
    detail: string,
  ) {
    super(`Sarvam ${op} failed (${status ?? '?'}): ${detail}`);
    this.name = 'SarvamRequestError';
  }
  get retryable() {
    return this.status === 429 || (this.status !== undefined && this.status >= 500);
  }
}

/** Split text into chunks ≤ limit, at sentence ends (। ? ! .) where possible, so meaning isn't cut mid-sentence. */
export function splitForLimit(text: string, limit: number): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    const m = [...window.matchAll(/[।.?!]\s/g)].pop();
    const cut = m ? m.index! + 1 : window.lastIndexOf(' ') > 0 ? window.lastIndexOf(' ') : limit;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

function audioFileName(mimeType: string) {
  const m = mimeType.split(';')[0].trim().toLowerCase();
  const ext: Record<string, string> = {
    'audio/webm': 'webm',
    'audio/ogg': 'ogg',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/aac': 'aac',
    'audio/flac': 'flac',
  };
  return `audio.${ext[m] ?? 'bin'}`;
}

function toTimings(res: { segments?: { text?: string; start?: number; end?: number }[] | null; timestamps?: any }): Timing[] | null {
  if (res.segments?.length) {
    return res.segments.map((s) => ({ text: String(s.text ?? ''), start: Number(s.start ?? 0), end: Number(s.end ?? 0) }));
  }
  const t = res.timestamps;
  const words: string[] | undefined = t?.words ?? t?.chunks;
  if (words?.length && t?.start_time_seconds?.length) {
    return words.map((w: string, i: number) => ({
      text: w,
      start: Number(t.start_time_seconds[i] ?? 0),
      end: Number(t.end_time_seconds?.[i] ?? 0),
    }));
  }
  return null;
}

export class SarvamSpeechService implements SpeechService {
  readonly kind = 'sarvam';
  private client: SarvamAIClient;

  constructor(private readonly s: SarvamSettings) {
    this.client = new SarvamAIClient({
      apiSubscriptionKey: s.apiKey,
      ...(s.baseUrl ? { baseUrl: s.baseUrl } : {}),
      ...(s.fetch ? { fetch: s.fetch } : {}),
      maxRetries: 0, // we retry ourselves, with Sarvam's documented retry rules
      timeoutInSeconds: 120,
    });
  }

  private async call<T>(op: string, fn: () => Promise<T>): Promise<T> {
    const base = this.s.retryBaseMs ?? 1000;
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (e) {
        const err =
          e instanceof SarvamAIError
            ? new SarvamRequestError(op, e.statusCode, JSON.stringify(e.body ?? e.message).slice(0, 300))
            : e instanceof SarvamRequestError
              ? e
              : new SarvamRequestError(op, undefined, String((e as Error)?.message ?? e).slice(0, 300));
        if (!err.retryable || attempt >= 3) throw err;
        await new Promise((r) => setTimeout(r, Math.min(base * 2 ** attempt, 60_000)));
      }
    }
  }

  async transcribe(input: TranscribeInput): Promise<TranscribeResult> {
    const language = providerLanguageCode(input.languageCode);
    const tooLong = (input.durationMs ?? 0) > SYNC_SAFE_MS;
    if (!tooLong) {
      try {
        return await this.transcribeSync(input, language);
      } catch (e) {
        // Sarvam rejects audio over 30 s with a 400. If our duration estimate was low, use batch.
        const msg = String((e as Error).message);
        if (!(e instanceof SarvamRequestError && e.status === 400 && /30 seconds|duration/i.test(msg))) throw e;
      }
    }
    return this.transcribeBatch(input, language);
  }

  private async transcribeSync(input: TranscribeInput, language: string): Promise<TranscribeResult> {
    const res = await this.call('speech-to-text', () =>
      this.client.speechToText.transcribe({
        file: { data: input.audio, filename: audioFileName(input.mimeType), contentType: input.mimeType.split(';')[0] } as any,
        model: this.s.sttModel as any,
        mode: 'verbatim',
        language_code: language as any,
        timestamp_granularity: 'segment',
      }),
    );
    return {
      text: (res.transcript ?? '').trim(),
      engine: `sarvam:${this.s.sttModel}:verbatim`,
      timings: toTimings(res as any),
      providerRef: res.request_id ?? null,
    };
  }

  /** Batch job for audio over the 30 s sync limit (Sarvam batch STT: up to 2 hours per file). */
  private async transcribeBatch(input: TranscribeInput, language: string): Promise<TranscribeResult> {
    const jobs = this.client.speechToTextJob;
    const init = await this.call('stt-job init', () =>
      jobs.initialise({
        job_parameters: {
          model: this.s.sttModel as any,
          mode: 'verbatim',
          language_code: language as any,
          timestamp_granularity: 'segment',
        },
      }),
    );
    const jobId = init.job_id;
    const name = audioFileName(input.mimeType);
    const links = await this.call('stt-job upload-links', () => jobs.getUploadLinks({ job_id: jobId, files: [name] }));
    const url = links.upload_urls[name]?.file_url;
    if (!url) throw new SarvamRequestError('stt-job upload', undefined, 'no upload URL returned');
    const f = this.s.fetch ?? fetch;
    // Same upload as the SDK's own uploadFiles(): a PUT to the presigned blob URL.
    const up = await f(url, {
      method: 'PUT',
      body: new Uint8Array(input.audio),
      headers: { 'x-ms-blob-type': 'BlockBlob', 'Content-Type': input.mimeType.split(';')[0] },
    });
    if (up.status < 200 || up.status > 226) throw new SarvamRequestError('stt-job upload', up.status, 'upload rejected');
    await this.call('stt-job start', () => jobs.start(jobId));

    const deadline = Date.now() + (this.s.batchTimeoutMs ?? 10 * 60_000);
    let status = await this.call('stt-job status', () => jobs.getStatus(jobId));
    while (!['Completed', 'Failed'].includes(String(status.job_state))) {
      if (Date.now() > deadline) throw new SarvamRequestError('stt-job', undefined, `job ${jobId} timed out`);
      await new Promise((r) => setTimeout(r, this.s.batchPollMs ?? 5000));
      status = await this.call('stt-job status', () => jobs.getStatus(jobId));
    }
    if (status.job_state === 'Failed') throw new SarvamRequestError('stt-job', undefined, status.error_message ?? `job ${jobId} failed`);
    const outName = status.job_details?.[0]?.outputs?.[0]?.file_name ?? '0.json';
    const dl = await this.call('stt-job download-links', () => jobs.getDownloadLinks({ job_id: jobId, files: [outName] }));
    const dlUrl = dl.download_urls[outName]?.file_url;
    if (!dlUrl) throw new SarvamRequestError('stt-job download', undefined, 'no download URL returned');
    const out = await (await f(dlUrl)).json();
    return {
      text: String(out.transcript ?? '').trim(),
      engine: `sarvam:${this.s.sttModel}:verbatim:batch`,
      timings: toTimings(out),
      providerRef: `job:${jobId}`,
    };
  }

  async translate(text: string, from: string, to: string): Promise<TranslateResult> {
    if (!text.trim() || from === to) return { text, engine: 'identity' };
    const parts: string[] = [];
    for (const input of splitForLimit(text, TRANSLATE_LIMIT)) {
      const res = await this.call('translate', () =>
        this.client.text.translate({
          input,
          source_language_code: providerLanguageCode(from) as any,
          target_language_code: providerLanguageCode(to) as any,
          model: this.s.translateModel as any,
          ...(this.s.translateModel.startsWith('mayura') ? { mode: 'formal' as const } : {}),
        }),
      );
      parts.push(res.translated_text);
    }
    return { text: parts.join(' '), engine: `sarvam:${this.s.translateModel}` };
  }

  async synthesize(text: string, languageCode: string): Promise<SynthesizedSpeech> {
    const chunks: Buffer[] = [];
    for (const part of splitForLimit(text, TTS_LIMIT)) {
      const res = await this.call('text-to-speech', () =>
        this.client.textToSpeech.convert({
          text: part,
          language_code: providerLanguageCode(languageCode) as any,
          model: this.s.ttsModel as any,
          pace: 0.9,
          output_audio_codec: 'mp3' as any,
          ...(this.s.ttsSpeaker ? { speaker: this.s.ttsSpeaker as any } : {}),
        }),
      );
      for (const a of res.audios ?? []) chunks.push(Buffer.from(a, 'base64'));
    }
    if (!chunks.length) throw new SarvamRequestError('text-to-speech', undefined, 'no audio returned');
    // MP3 frames can be concatenated, so several chunks play back as one clip.
    return { mode: 'bytes', bytes: Buffer.concat(chunks), mimeType: 'audio/mpeg', engine: `sarvam:${this.s.ttsModel}` };
  }
}
