// End-to-end pipeline on the seed cases, against the real test database, as the app role.
// SRS-P-003 / SRS-N-013 (hash before AI), SRS-N-012 (no PII reaches the LLM),
// SRS-D-003 (expected flags), SRS-R-001..003 (corrections create new versions).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WsMessage } from '@nyaya/shared';
import { closePool, getPool } from '../src/db/pool.js';
import { getDemoCase } from '../src/demo/cases.js';
import { ingestSegment } from '../src/domain/ingest.js';
import { createJobHandler, type PipelineContext } from '../src/pipeline/runner.js';
import { createServices } from '../src/services/index.js';
import { InProcessQueue } from '../src/services/queue/InProcessQueue.js';
import { hasDb, insertSession } from './helpers.js';

describe.skipIf(!hasDb)('pipeline (Demo Mode services)', () => {
  let ctx: PipelineContext;
  let queue: InProcessQueue;
  const messages: WsMessage[] = [];
  const errors: unknown[] = [];

  beforeAll(() => {
    ctx = { db: getPool(), services: createServices(), notify: (_s, m) => messages.push(m) };
    queue = new InProcessQueue(createJobHandler(ctx), (_j, e) => errors.push(e));
  });
  afterAll(closePool);

  async function runCase(caseId: string) {
    const c = getDemoCase(caseId)!;
    const sessionId = await insertSession(c.language, c.id);
    for (const [i, s] of c.segments.entries()) {
      const { segmentId } = await ingestSegment(getPool(), ctx.services.storage, {
        sessionId,
        questionId: s.question,
        kind: 'answer',
        bytes: new TextEncoder().encode(`fake audio ${caseId} ${i}`),
        mimeType: 'audio/webm',
        source: 'upload',
      });
      queue.enqueue({ kind: 'segment', sessionId, segmentId });
    }
    await getPool().query(`UPDATE fir_sessions SET status = 'processing' WHERE id = $1`, [sessionId]);
    queue.enqueue({ kind: 'statement', sessionId });
    await queue.drain();
    expect(errors).toEqual([]);
    return sessionId;
  }

  async function flagsOf(sessionId: string, version = 1) {
    const r = await getPool().query(
      `SELECT f.type, f.field, f.origin, f.explanation FROM flags f JOIN fir_versions v ON v.id = f.version_id
       WHERE v.session_id = $1 AND v.version_number = $2`,
      [sessionId, version],
    );
    return r.rows;
  }

  it('hashes every segment before any transcription starts (SRS-N-013)', async () => {
    const sessionId = await runCase('2-tamil-chain');
    const r = await getPool().query(
      `SELECT segment_id,
         MIN(created_at) FILTER (WHERE stage = 'hash' AND status IN ('succeeded','skipped')) AS hashed,
         MIN(created_at) FILTER (WHERE stage = 'transcribe' AND status = 'started') AS transcribe_started,
         (SELECT hashed_at FROM audio_ledger l WHERE l.segment_id = j.segment_id) AS ledger_at
       FROM pipeline_jobs j WHERE session_id = $1 AND segment_id IS NOT NULL GROUP BY segment_id`,
      [sessionId],
    );
    expect(r.rowCount).toBe(6);
    for (const row of r.rows) {
      expect(row.ledger_at.getTime()).toBeLessThanOrEqual(row.transcribe_started.getTime());
      expect(row.hashed.getTime()).toBeLessThanOrEqual(row.transcribe_started.getTime());
    }
    const order = await getPool().query(
      `SELECT stage FROM pipeline_jobs WHERE session_id = $1 AND status = 'succeeded' ORDER BY id`,
      [sessionId],
    );
    const stages = order.rows.map((x) => x.stage);
    expect(stages.slice(-4)).toEqual(['structure', 'flag', 'unmask', 'tts']);
    expect(stages.indexOf('transcribe')).toBeGreaterThan(stages.indexOf('hash'));
  });

  it('case 2 (Tamil): INCONSISTENCY on time; a correction creates v2 and keeps v1 (SRS-R-001..003)', async () => {
    const sessionId = await runCase('2-tamil-chain');
    expect((await flagsOf(sessionId)).map((f) => f.type)).toContain('INCONSISTENCY');
    expect(messages).toContainEqual({ type: 'readback_ready', session_id: sessionId, version_number: 1 });

    const v1 = await getPool().query(`SELECT id FROM fir_versions WHERE session_id = $1 AND version_number = 1`, [sessionId]);
    const { segmentId } = await ingestSegment(getPool(), ctx.services.storage, {
      sessionId,
      questionId: 'correction',
      kind: 'correction',
      correctionOf: 'incident_date_time',
      bytes: new TextEncoder().encode('fake correction audio'),
      mimeType: 'audio/webm',
      source: 'upload',
    });
    queue.enqueue({ kind: 'segment', sessionId, segmentId });
    queue.enqueue({ kind: 'correction', sessionId, segmentId, section: 'incident_date_time', baseVersionId: v1.rows[0].id });
    await queue.drain();
    expect(errors).toEqual([]);

    const fields = await getPool().query(
      `SELECT v.version_number, f.field_name, f.verbatim_text FROM fir_fields f JOIN fir_versions v ON v.id = f.version_id
       WHERE v.session_id = $1 ORDER BY v.version_number, f.field_name`,
      [sessionId],
    );
    const time = (n: number) => fields.rows.find((r) => r.version_number === n && r.field_name === 'incident_date_time');
    expect(time(1).verbatim_text).toContain('காலை சுமார் பத்து'); // v1 unchanged
    expect(time(2).verbatim_text).toContain('மாலை சுமார் ஆறு');
    const other = (n: number) => fields.rows.find((r) => r.version_number === n && r.field_name === 'location').verbatim_text;
    expect(other(2)).toBe(other(1)); // only the corrected section changed
    expect((await flagsOf(sessionId, 2)).map((f) => f.type)).not.toContain('INCONSISTENCY');
    const corr = await getPool().query(`SELECT * FROM corrections WHERE session_id = $1`, [sessionId]);
    expect(corr.rows[0]).toMatchObject({ section: 'incident_date_time', correction_segment_id: segmentId });
  });

  it('case 1 (Hindi): the embellished wording is rejected with an ASSUMPTION flag', async () => {
    const sessionId = await runCase('1-hindi-wages');
    const flags = await flagsOf(sessionId);
    expect(flags).toContainEqual(expect.objectContaining({ type: 'ASSUMPTION', field: 'property_or_injury', origin: 'grounding' }));
    const draft = await getPool().query(`SELECT fields_json FROM fir_versions WHERE session_id = $1`, [sessionId]);
    expect(JSON.stringify(draft.rows[0].fields_json)).not.toMatch(/knifepoint|robbed/);
    // Names are re-hydrated for the officer, never sent to the LLM.
    expect(draft.rows[0].fields_json.accused[0].value).toContain('Suresh');
    const llm = await getPool().query(`SELECT masked_request::text AS t FROM llm_requests WHERE session_id = $1`, [sessionId]);
    for (const row of llm.rows) expect(row.t).not.toMatch(/Suresh|सुरेश|Raju|राजू/);
  });

  it('case 3 (Odia): MISSING flags, and the Aadhaar number never reaches the LLM (SRS-N-012)', async () => {
    const sessionId = await runCase('3-odia-documents');
    const missing = (await flagsOf(sessionId)).filter((f) => f.type === 'MISSING').map((f) => f.field);
    expect(missing.sort()).toEqual(['incident_date_time', 'location']);
    const llm = await getPool().query(`SELECT masked_request::text AS t FROM llm_requests WHERE session_id = $1`, [sessionId]);
    expect(llm.rowCount).toBeGreaterThanOrEqual(2); // structure + flag passes
    for (const row of llm.rows) {
      expect(row.t).not.toMatch(/4567|୪୫୬୭|8912|Sunita|ସୁନୀତା/);
      expect(row.t).toContain('[ID_1]');
    }
    const t = await getPool().query(
      `SELECT t.original_text FROM transcripts t JOIN audio_segments s ON s.id = t.segment_id
       WHERE s.session_id = $1 AND s.question_id = 'what'`,
      [sessionId],
    );
    expect(t.rows[0].original_text).toContain('୪୫୬୭'); // the verbatim transcript is kept unmasked
    const pii = await getPool().query(`SELECT original_value_enc FROM pii_placeholders WHERE session_id = $1`, [sessionId]);
    for (const row of pii.rows) expect(row.original_value_enc).not.toMatch(/4567|Sunita/); // encrypted at rest
  });

  it('refuses to process a segment whose audio cannot be hashed (hash gate)', async () => {
    const sessionId = await insertSession('hi');
    const seg = await getPool().query<{ id: string }>(
      `INSERT INTO audio_segments (session_id, question_id, kind, storage_uri, mime_type, byte_size, source)
       VALUES ($1, 'what', 'answer', 'local://missing/file.webm', 'audio/webm', 10, 'upload') RETURNING id`,
      [sessionId],
    );
    const before = errors.length;
    queue.enqueue({ kind: 'segment', sessionId, segmentId: seg.rows[0].id });
    await queue.drain();
    expect(errors.length).toBe(before + 1);
    errors.length = before;
    const stages = await getPool().query(`SELECT DISTINCT stage FROM pipeline_jobs WHERE segment_id = $1`, [seg.rows[0].id]);
    expect(stages.rows.map((r) => r.stage)).toEqual(['hash']);
    const t = await getPool().query(`SELECT 1 FROM transcripts WHERE segment_id = $1`, [seg.rows[0].id]);
    expect(t.rowCount).toBe(0);
  });

  it('re-running a segment job creates no duplicate records (SRS-P-010)', async () => {
    const sessionId = await runCase('3-odia-documents');
    const seg = await getPool().query<{ id: string }>(`SELECT id FROM audio_segments WHERE session_id = $1 LIMIT 1`, [sessionId]);
    queue.enqueue({ kind: 'segment', sessionId, segmentId: seg.rows[0].id });
    await queue.drain();
    const counts = await getPool().query(
      `SELECT (SELECT count(*) FROM audio_ledger WHERE segment_id = $1) AS l,
              (SELECT count(*) FROM transcripts WHERE segment_id = $1) AS t,
              (SELECT count(*) FROM masked_segments WHERE segment_id = $1) AS m`,
      [seg.rows[0].id],
    );
    expect(counts.rows[0]).toEqual({ l: '1', t: '1', m: '1' });
  });
});
