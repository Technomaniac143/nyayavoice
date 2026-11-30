// Phase 3 adapter tests against fake HTTP. No keys, no network.
// Sarvam: verbatim saaras:v4 with segment timestamps, od-IN mapping, mayura translation,
// bulbul speech, retry rules and the batch path over 30 s.
// Gemini: schema-constrained JSON, temperature 0, retry on 429 honouring retryDelay.
import { describe, expect, it } from 'vitest';
import { timestampFor } from '../src/domain/timestamps.js';
import { LlmOutputInvalidError, parseStructureOutput } from '../src/guardrails/schema.js';
import { GeminiLlmService } from '../src/services/llm/GeminiLlmService.js';
import { structureJsonSchema } from '../src/services/llm/schemas.js';
import { SarvamSpeechService, splitForLimit } from '../src/services/speech/SarvamSpeechService.js';

type Call = { url: string; method: string; headers: Record<string, string>; json?: any; form?: Record<string, string>; fileText?: string };

function fakeFetch(handler: (c: Call) => { status?: number; json?: unknown; text?: string } | Promise<{ status?: number; json?: unknown; text?: string }>) {
  const calls: Call[] = [];
  const f = (async (input: any, init: any = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const headers: Record<string, string> = {};
    new Headers(init.headers ?? {}).forEach((v, k) => (headers[k] = v));
    const c: Call = { url, method: init.method ?? 'GET', headers };
    if (init.body instanceof FormData) {
      c.form = {};
      for (const [k, v] of init.body.entries()) {
        if (typeof v === 'string') c.form[k] = v;
        else c.fileText = await (v as Blob).text();
      }
    } else if (typeof init.body === 'string') {
      try {
        c.json = JSON.parse(init.body);
      } catch {
        /* not json */
      }
    }
    calls.push(c);
    const r = await handler(c);
    const body = r.text ?? JSON.stringify(r.json ?? {});
    return new Response(body, { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { f, calls };
}

const settings = { apiKey: 'sk_test', sttModel: 'saaras:v4', translateModel: 'mayura:v1', ttsModel: 'bulbul:v4-flash', retryBaseMs: 1, batchPollMs: 1 };

describe('SarvamSpeechService', () => {
  it('transcribes verbatim with saaras:v4 and segment timestamps, authenticating with api-subscription-key', async () => {
    const { f, calls } = fakeFetch(() => ({
      json: { request_id: 'r1', transcript: 'उसने मेरा फ़ोन ले लिया।', segments: [{ text: 'उसने मेरा फ़ोन ले लिया।', start: 1.2, end: 3.4 }] },
    }));
    const s = new SarvamSpeechService({ ...settings, fetch: f });
    const out = await s.transcribe({ audio: Buffer.from('AUDIO'), mimeType: 'audio/webm;codecs=opus', languageCode: 'hi', durationMs: 5000, hints: { questionId: 'harm' } });
    expect(out).toMatchObject({ text: 'उसने मेरा फ़ोन ले लिया।', engine: 'sarvam:saaras:v4:verbatim', providerRef: 'r1' });
    expect(out.timings).toEqual([{ text: 'उसने मेरा फ़ोन ले लिया।', start: 1.2, end: 3.4 }]);
    expect(calls[0].url).toMatch(/\/speech-to-text$/);
    expect(calls[0].headers['api-subscription-key']).toBe('sk_test');
    expect(calls[0].form).toMatchObject({ model: 'saaras:v4', mode: 'verbatim', language_code: 'hi-IN', timestamp_granularity: 'segment' });
    expect(calls[0].fileText).toBe('AUDIO'); // the stored bytes, untouched
  });

  it('maps Odia to od-IN (Sarvam does not use or-IN)', async () => {
    const { f, calls } = fakeFetch(() => ({ json: { transcript: 'x' } }));
    await new SarvamSpeechService({ ...settings, fetch: f }).transcribe({ audio: Buffer.from('a'), mimeType: 'audio/wav', languageCode: 'or', hints: { questionId: 'what' } });
    expect(calls[0].form!.language_code).toBe('od-IN');
  });

  it('retries 429/5xx with backoff but never retries 400/403', async () => {
    let n = 0;
    const { f } = fakeFetch(() => (++n < 3 ? { status: n === 1 ? 429 : 503, json: { error: { code: 'rate_limit_exceeded_error' } } } : { json: { translated_text: 'He took my phone.', source_language_code: 'hi-IN' } }));
    const s = new SarvamSpeechService({ ...settings, fetch: f });
    expect((await s.translate('उसने मेरा फ़ोन ले लिया।', 'hi', 'en')).text).toBe('He took my phone.');
    expect(n).toBe(3);

    let m = 0;
    const { f: f2 } = fakeFetch(() => (m++, { status: 403, json: { error: { code: 'invalid_api_key_error' } } }));
    await expect(new SarvamSpeechService({ ...settings, fetch: f2 }).translate('x', 'hi', 'en')).rejects.toThrow(/403/);
    expect(m).toBe(1);
  });

  it('translates with mayura:v1 in formal mode, splitting long text at sentence ends', async () => {
    const { f, calls } = fakeFetch((c) => ({ json: { translated_text: `[${c.json.input.length}]`, source_language_code: 'hi-IN' } }));
    const long = Array.from({ length: 60 }, (_, i) => `यह वाक्य संख्या ${i} है।`).join(' ');
    const out = await new SarvamSpeechService({ ...settings, fetch: f }).translate(long, 'hi', 'en');
    expect(calls.length).toBeGreaterThan(1);
    for (const c of calls) {
      expect(c.json).toMatchObject({ model: 'mayura:v1', mode: 'formal', source_language_code: 'hi-IN', target_language_code: 'en-IN' });
      expect(c.json.input.length).toBeLessThanOrEqual(1000);
      expect(c.json.input.endsWith('।')).toBe(true);
    }
    expect(out.engine).toBe('sarvam:mayura:v1');
  });

  it('synthesizes read-back with bulbul:v4-flash as MP3 at a calm pace', async () => {
    const { f, calls } = fakeFetch(() => ({ json: { audios: [Buffer.from('MP3DATA').toString('base64')] } }));
    const out = await new SarvamSpeechService({ ...settings, fetch: f }).synthesize('घटना कब हुई. पिछले शुक्रवार को।', 'hi');
    expect(out).toMatchObject({ mode: 'bytes', mimeType: 'audio/mpeg' });
    expect((out as any).bytes.toString()).toBe('MP3DATA');
    expect(calls[0].json).toMatchObject({ language_code: 'hi-IN', model: 'bulbul:v4-flash', pace: 0.9, output_audio_codec: 'mp3' });
  });

  it('uses the batch job API for answers over 30 s (upload by PUT to the presigned URL)', async () => {
    const { f, calls } = fakeFetch((c) => {
      if (c.url.startsWith('https://blob.fake/up')) return { status: 201, text: '' };
      if (c.url.startsWith('https://blob.fake/down')) {
        return { json: { transcript: 'लंबी कहानी।', timestamps: { words: ['लंबी', 'कहानी।'], start_time_seconds: [0.5, 31.0], end_time_seconds: [1.0, 32.0] } } };
      }
      if (/upload-files|upload/.test(c.url)) return { json: { job_id: 'J1', job_state: 'Accepted', upload_urls: { 'audio.webm': { file_url: 'https://blob.fake/up' } }, storage_container_type: 'Azure' } };
      if (/download-files|download/.test(c.url)) return { json: { job_id: 'J1', job_state: 'Completed', download_urls: { '0.json': { file_url: 'https://blob.fake/down' } }, storage_container_type: 'Azure' } };
      if (/status/.test(c.url)) return { json: { job_id: 'J1', job_state: 'Completed', created_at: 'x', updated_at: 'x', storage_container_type: 'Azure', job_details: [{ inputs: [{ file_name: 'audio.webm' }], outputs: [{ file_name: '0.json' }], state: 'Success' }] } };
      if (/start/.test(c.url)) return { json: { job_id: 'J1', job_state: 'Running', created_at: 'x', updated_at: 'x', storage_container_type: 'Azure' } };
      return { json: { job_id: 'J1', job_state: 'Accepted', storage_container_type: 'Azure', job_parameters: {} } };
    });
    const out = await new SarvamSpeechService({ ...settings, fetch: f }).transcribe({
      audio: Buffer.from('LONGAUDIO'),
      mimeType: 'audio/webm',
      languageCode: 'hi',
      durationMs: 95_000,
      hints: { questionId: 'free_story' },
    });
    expect(out).toMatchObject({ text: 'लंबी कहानी।', engine: 'sarvam:saaras:v4:verbatim:batch', providerRef: 'job:J1' });
    expect(out.timings?.[1]).toEqual({ text: 'कहानी।', start: 31, end: 32 });
    const put = calls.find((c) => c.url.startsWith('https://blob.fake/up'))!;
    expect(put.method).toBe('PUT');
    expect(put.headers['x-ms-blob-type']).toBe('BlockBlob');
    const init = calls[0];
    expect(init.json.job_parameters).toMatchObject({ model: 'saaras:v4', mode: 'verbatim', language_code: 'hi-IN', timestamp_granularity: 'segment' });
    expect(calls.some((c) => /speech-to-text$/.test(c.url))).toBe(false); // never tried the 30 s sync endpoint
  });

  it('falls back to batch when the sync call rejects the audio as too long', async () => {
    const { f, calls } = fakeFetch((c) => {
      if (/speech-to-text$/.test(c.url)) return { status: 400, json: { error: { message: 'Audio duration exceeds the maximum limit of 30 seconds', code: 'invalid_request_error' } } };
      if (c.url.startsWith('https://blob.fake/up')) return { status: 201, text: '' };
      if (c.url.startsWith('https://blob.fake/down')) return { json: { transcript: 'ठीक है।' } };
      if (/upload/.test(c.url)) return { json: { job_id: 'J2', job_state: 'Accepted', upload_urls: { 'audio.mp3': { file_url: 'https://blob.fake/up' } }, storage_container_type: 'Azure' } };
      if (/download/.test(c.url)) return { json: { job_id: 'J2', job_state: 'Completed', download_urls: { '0.json': { file_url: 'https://blob.fake/down' } }, storage_container_type: 'Azure' } };
      if (/status|start/.test(c.url)) return { json: { job_id: 'J2', job_state: 'Completed', created_at: 'x', updated_at: 'x', storage_container_type: 'Azure', job_details: [{ outputs: [{ file_name: '0.json' }] }] } };
      return { json: { job_id: 'J2', job_state: 'Accepted', storage_container_type: 'Azure', job_parameters: {} } };
    });
    const out = await new SarvamSpeechService({ ...settings, fetch: f }).transcribe({ audio: Buffer.from('x'), mimeType: 'audio/mpeg', languageCode: 'hi', durationMs: 20_000, hints: { questionId: 'what' } });
    expect(out.text).toBe('ठीक है।');
    expect(calls.filter((c) => /speech-to-text$/.test(c.url))).toHaveLength(1); // a 400 is not retried
  });

  it('splits at sentence ends within the limit', () => {
    expect(splitForLimit('एक। दो। तीन।', 6)).toEqual(['एक।', 'दो।', 'तीन।']);
  });
});

describe('GeminiLlmService', () => {
  const segments = [{ segment_id: 'S1', question_id: 'harm', kind: 'answer' as const, masked_transcript: 'उसने मेरा फ़ोन ले लिया।', masked_translation: 'He took my phone.' }];
  const goodOutput = {
    incident_date_time: null, location: null, description: null, reason_for_delay: null, accused: [], witnesses: [],
    property_or_injury: { value: 'He took my phone.', original_language_quote: 'उसने मेरा फ़ोन ले लिया।', source: 'complainant_verbatim', segment_id: 'S1', audio_timestamp: '00:00' },
  };

  it('requests schema-constrained JSON at temperature 0 with the masked prompt', async () => {
    const { f, calls } = fakeFetch(() => ({ json: { candidates: [{ content: { parts: [{ text: JSON.stringify(goodOutput) }] }, finishReason: 'STOP' }] } }));
    const g = new GeminiLlmService({ apiKey: 'AIza_test', model: 'gemini-3.5-flash-lite', fetch: f });
    const call = await g.structure({ language_code: 'hi', segments });
    expect(calls[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
    expect(calls[0].headers['x-goog-api-key']).toBe('AIza_test');
    const body = calls[0].json;
    expect(body.generationConfig).toMatchObject({ temperature: 0, responseMimeType: 'application/json' });
    expect(body.generationConfig.responseJsonSchema.required).toContain('property_or_injury');
    expect(body.systemInstruction.parts[0].text).toMatch(/Use ONLY what the complainant actually said/);
    expect(body.contents[0].parts[0].text).toContain('उसने मेरा फ़ोन ले लिया।');
    expect(call.provider).toBe('gemini:gemini-3.5-flash-lite');
    expect(parseStructureOutput(call.output).property_or_injury?.value).toBe('He took my phone.');
  });

  it('retries a 429 after the retryDelay Google returns', async () => {
    let n = 0;
    const { f } = fakeFetch(() =>
      n++ === 0
        ? { status: 429, text: '{"error":{"code":429,"details":[{"retryDelay":"0.01s"}]}}' }
        : { json: { candidates: [{ content: { parts: [{ text: '{"flags":[]}' }] } }] } },
    );
    const out = await new GeminiLlmService({ apiKey: 'k', model: 'm', fetch: f }).flag({ language_code: 'hi', segments, draft: {} });
    expect(out.output).toEqual({ flags: [] });
    expect(n).toBe(2);
  });

  it('unparseable model text fails schema validation, so the pipeline retries once and then errors (SRS-L-006)', async () => {
    const { f } = fakeFetch(() => ({ json: { candidates: [{ content: { parts: [{ text: 'Sure! Here is the JSON:' }] } }] } }));
    const out = await new GeminiLlmService({ apiKey: 'k', model: 'm', fetch: f }).structure({ language_code: 'hi', segments });
    expect(() => parseStructureOutput(out.output)).toThrow(LlmOutputInvalidError);
  });

  it('reports a blocked prompt clearly', async () => {
    const { f } = fakeFetch(() => ({ json: { promptFeedback: { blockReason: 'SAFETY' } } }));
    await expect(new GeminiLlmService({ apiKey: 'k', model: 'm', fetch: f, retryBaseMs: 1 }).structure({ language_code: 'hi', segments })).rejects.toThrow(/SAFETY/);
  });

  it('the structure schema requires every field (null or [] when not given)', () => {
    const s = structureJsonSchema();
    expect(s.required).toHaveLength(7);
    expect((s.properties as any).accused.type).toBe('array');
    expect((s.properties as any).location.anyOf[1]).toEqual({ type: 'null' });
  });
});

describe('audio timestamps from STT timings', () => {
  const transcript = 'मैं चेन्नई में काम करता हूँ। ठेकेदार सुरेश ने मज़दूरी नहीं दी। उसने मेरा फ़ोन ले लिया।';
  const timings = [
    { text: 'मैं चेन्नई में काम करता हूँ।', start: 0.2, end: 3.1 },
    { text: 'ठेकेदार सुरेश ने मज़दूरी नहीं दी।', start: 3.4, end: 7.9 },
    { text: 'उसने मेरा फ़ोन ले लिया।', start: 68.0, end: 70.5 },
  ];
  it('points a quote at the timed stretch where it starts', () => {
    expect(timestampFor(transcript, timings, 'उसने मेरा फ़ोन ले लिया।')).toBe('01:08');
    expect(timestampFor(transcript, timings, 'ठेकेदार सुरेश ने')).toBe('00:03');
    expect(timestampFor(transcript, timings, transcript)).toBe('00:00');
  });
  it('falls back to 00:00 without timings', () => {
    expect(timestampFor(transcript, null, 'उसने')).toBe('00:00');
  });
});
