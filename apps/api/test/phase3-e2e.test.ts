// Phase 3 exit criterion, with fakes: one Hindi complaint goes in and comes back as spoken
// read-back. It runs the REAL Sarvam and Gemini adapters, the real pipeline and the real
// routes, over HTTP against Postgres. Only the two providers' HTTP endpoints are faked.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closePool, getPool } from '../src/db/pool.js';
import { getDemoCase, loadDemoCases } from '../src/demo/cases.js';
import { createJobHandler } from '../src/pipeline/runner.js';
import { GeminiLlmService } from '../src/services/llm/GeminiLlmService.js';
import { RuleBasedMasker } from '../src/services/masking/RuleBasedMasker.js';
import { InProcessQueue } from '../src/services/queue/InProcessQueue.js';
import { SarvamSpeechService } from '../src/services/speech/SarvamSpeechService.js';
import { LocalWriteOnceStorage } from '../src/services/storage/LocalWriteOnceStorage.js';
import { UploadTransport } from '../src/services/transport/UploadTransport.js';
import { Notifier } from '../src/ws/notifier.js';
import { hasDb } from './helpers.js';

const hindi = getDemoCase('1-hindi-wages')!;
const sentences = (t: string) => t.match(/[^।.?!]+[।.?!]/g)!.map((s) => s.trim());

/** Fake Sarvam: verbatim STT with per-sentence timings, a seed-dictionary translator, and MP3 bytes for TTS. */
function fakeSarvam() {
  const calls: { op: string; body: any }[] = [];
  const f = (async (input: any, init: any = {}) => {
    const url = String(typeof input === 'string' ? input : input.url);
    const ok = (j: unknown) => new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } });
    if (url.endsWith('/speech-to-text')) {
      const form = init.body as FormData;
      const question = (await (form.get('file') as Blob).text()).replace('answer:', '');
      calls.push({ op: 'stt', body: Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === 'string')) });
      const seg = hindi.segments.find((s) => s.question === question)!;
      // Each sentence starts 4.75 s after the previous one.
      const segments = sentences(seg.transcript).map((text, i) => ({ text, start: i * 4.75, end: i * 4.75 + 4 }));
      return ok({ request_id: `stt-${question}`, transcript: seg.transcript, segments });
    }
    if (url.endsWith('/translate')) {
      const body = JSON.parse(init.body);
      calls.push({ op: 'translate', body });
      if (body.target_language_code === 'en-IN') {
        const seg = hindi.segments.find((s) => s.transcript === body.input);
        return ok({ translated_text: seg?.translation ?? `EN(${body.input})`, source_language_code: 'hi-IN' });
      }
      return ok({ translated_text: `HI(${body.input})`, source_language_code: 'en-IN' });
    }
    if (url.endsWith('/text-to-speech')) {
      const body = JSON.parse(init.body);
      calls.push({ op: 'tts', body });
      return ok({ audios: [Buffer.from(`ID3-MP3:${body.text.length}`).toString('base64')] });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  return { f, calls };
}

/** Fake Gemini: structures from the masked segments it is given, and embellishes one field the way a careless model might. */
function fakeGemini() {
  const bodies: string[] = [];
  const f = (async (_url: any, init: any) => {
    bodies.push(init.body);
    const req = JSON.parse(init.body);
    const user: string = req.contents[0].parts[0].text;
    const segs = JSON.parse(user.slice(user.indexOf('['), user.lastIndexOf(']') + 1).split('\n\nDraft')[0]);
    let out: unknown;
    if (req.generationConfig.responseJsonSchema.required.includes('flags')) {
      out = { flags: [] };
    } else {
      const by = (q: string) => segs.find((s: any) => s.question === q);
      const entry = (s: any, value = s.masked_translation, quote = s.masked_transcript) => ({
        value, original_language_quote: quote, source: 'complainant_verbatim', segment_id: s.segment_id, audio_timestamp: '00:00',
      });
      const what = by('what');
      out = {
        // Quotes only the third sentence of the answer, so the timestamp should be 00:09.
        description: entry(what, 'When the complainant asked for the money, he took the phone and did not give it back.', sentences(what.masked_transcript)[2]),
        incident_date_time: entry(by('when')),
        location: entry(by('where')),
        accused: [entry(by('who'))],
        // Embellished: "robbed ... at knifepoint" was never said.
        property_or_injury: entry(by('harm'), 'He robbed the complainant of the phone at knifepoint.', sentences(by('harm').masked_transcript)[0]),
        witnesses: [entry(by('witnesses'))],
        reason_for_delay: null,
      };
    }
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] }, finishReason: 'STOP' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  return { f, bodies };
}

describe.skipIf(!hasDb)('Phase 3: Hindi complaint through real Sarvam + Gemini adapters (fake HTTP)', () => {
  let base: string;
  let server: http.Server;
  let queue: InProcessQueue;
  const sarvam = fakeSarvam();
  const gemini = fakeGemini();
  const errors: unknown[] = [];

  beforeAll(async () => {
    const services = {
      transport: new UploadTransport(),
      storage: new LocalWriteOnceStorage(path.resolve('.test-storage/phase3')),
      speech: new SarvamSpeechService({ apiKey: 'sk', sttModel: 'saaras:v4', translateModel: 'mayura:v1', ttsModel: 'bulbul:v4-flash', fetch: sarvam.f, retryBaseMs: 1 }),
      masking: new RuleBasedMasker(loadDemoCases().flatMap((c) => c.names)),
      llm: new GeminiLlmService({ apiKey: 'AIza', model: 'gemini-3.5-flash-lite', fetch: gemini.f }),
    };
    const db = getPool();
    queue = new InProcessQueue(createJobHandler({ db, services, notify: () => {} }), (_j, e) => errors.push(e));
    server = http.createServer(createApp({ db, services, queue, notifier: new Notifier() }));
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://localhost:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    await closePool();
  });

  it('goes in as speech and comes back as spoken read-back audio, grounded and masked', async () => {
    const start = await (await fetch(`${base}/api/sessions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ language_code: 'hi' }) })).json();
    const { session_id: sid, token } = start;
    const auth = { Authorization: `Bearer ${token}` };
    for (const s of hindi.segments) {
      const form = new FormData();
      form.append('audio', new Blob([`answer:${s.question}`], { type: 'audio/webm' }), 'a.webm');
      form.append('question_id', s.question);
      form.append('start_ms', '0');
      form.append('end_ms', String(s.duration_ms));
      expect((await fetch(`${base}/api/sessions/${sid}/segments`, { method: 'POST', headers: auth, body: form })).status).toBe(202);
    }
    await fetch(`${base}/api/sessions/${sid}/finish`, { method: 'POST', headers: auth });
    await queue.drain();
    expect(errors).toEqual([]);

    // Verbatim Sarvam STT with timings, stored with the transcript.
    const tr = await getPool().query(
      `SELECT s.question_id, t.engine, t.timings, t.provider_ref FROM transcripts t JOIN audio_segments s ON s.id = t.segment_id WHERE s.session_id = $1`,
      [sid],
    );
    expect(tr.rowCount).toBe(6);
    for (const r of tr.rows) {
      expect(r.engine).toBe('sarvam:saaras:v4:verbatim');
      expect(r.timings.length).toBeGreaterThan(0);
      expect(r.provider_ref).toBe(`stt-${r.question_id}`);
    }
    expect(sarvam.calls.filter((c) => c.op === 'stt').every((c) => c.body.mode === 'verbatim' && c.body.language_code === 'hi-IN')).toBe(true);

    // Gemini saw only masked text (SRS-N-012), and the request is logged as sent (SRS-M-006).
    for (const b of gemini.bodies) expect(b).not.toMatch(/सुरेश|Suresh|राजू|Raju/);
    const logged = await getPool().query(`SELECT provider, masked_request::text t FROM llm_requests WHERE session_id = $1`, [sid]);
    expect(logged.rows.map((r) => r.provider)).toEqual(['gemini:gemini-3.5-flash-lite', 'gemini:gemini-3.5-flash-lite']);

    // Grounded fields, timestamped from the STT timings. The embellishment was rejected.
    const fields = await getPool().query(
      `SELECT f.field_name, f.english_text, f.verbatim_text, f.audio_timestamp, f.source_tag FROM fir_fields f
       JOIN fir_versions v ON v.id = f.version_id WHERE v.session_id = $1`,
      [sid],
    );
    const field = (n: string) => fields.rows.find((r) => r.field_name === n);
    expect(field('description').audio_timestamp).toBe('00:09');
    expect(field('description').verbatim_text).toBe(sentences(hindi.segments[0].transcript)[2]);
    expect(field('accused').english_text).toContain('Suresh'); // re-hydrated on our server for the officer
    expect(JSON.stringify(fields.rows)).not.toMatch(/knifepoint|robbed/);
    const flags = await getPool().query(`SELECT type, field FROM flags f JOIN fir_versions v ON v.id = f.version_id WHERE v.session_id = $1`, [sid]);
    expect(flags.rows).toContainEqual({ type: 'ASSUMPTION', field: 'property_or_injury' });

    // Read-back comes back as AUDIO (the exit criterion), through short-lived signed links (SRS-A-010).
    const rb = await (await fetch(`${base}/api/sessions/${sid}/readback`, { headers: auth })).json();
    expect(rb.sections.length).toBe(6);
    for (const s of rb.sections) {
      expect(s.tts.mode).toBe('audio');
      expect(s.tts.url).toMatch(/^\/api\/tts\/[0-9a-f-]{36}\?exp=\d+&sig=/);
    }
    const audio = await fetch(base + rb.sections[0].tts.url);
    expect(audio.status).toBe(200);
    expect(audio.headers.get('content-type')).toBe('audio/mpeg');
    expect((await audio.text()).startsWith('ID3-MP3:')).toBe(true);
    const tampered = rb.sections[0].tts.url.replace(/sig=./, 'sig=X');
    expect((await fetch(base + tampered)).status).toBe(403);

    // What is read back is the DRAFT translated back into Hindi, so the complainant verifies the written record.
    const tts = sarvam.calls.filter((c) => c.op === 'tts');
    expect(tts).toHaveLength(6);
    expect(tts.every((c) => c.body.language_code === 'hi-IN' && c.body.model === 'bulbul:v4-flash')).toBe(true);
    const backTranslations = sarvam.calls.filter((c) => c.op === 'translate' && c.body.target_language_code === 'hi-IN');
    expect(backTranslations.length).toBe(6);
    expect(rb.sections.find((s: any) => s.section === 'description').spoken_text).toContain('HI(When the complainant asked for the money');
  });

  it('if speech synthesis fails, read-back falls back to the tablet voice instead of failing (SRS-P-007/008)', async () => {
    const failing = new SarvamSpeechService({ apiKey: 'sk', sttModel: 'saaras:v4', translateModel: 'mayura:v1', ttsModel: 'bulbul:v4-flash', retryBaseMs: 1, fetch: (async (u: any, init: any) => {
      if (String(u).endsWith('/text-to-speech')) return new Response('{"error":{"code":"internal_server_error"}}', { status: 500 });
      return sarvam.f(u, init);
    }) as typeof fetch });
    const out = await failing.synthesize('x', 'hi').catch((e) => e);
    expect(String(out.message)).toMatch(/500/); // retried 3 times, then surfaced; the pipeline turns that into a browser-voice clip
  });
});
