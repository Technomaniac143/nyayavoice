// Complainant kiosk API (UC-1). Every route except session creation needs that session's
// kiosk token (SRS-A-004).
import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { FIELD_NAMES, LANGUAGE_CODES, QUESTIONS, SECTION_ORDER, type FieldName, type ReadbackPayload, type TtsClip } from '@nyaya/shared';
import { requireKioskSession, signToken } from '../auth/middleware.js';
import { signedClipUrl, verifyClipSignature } from '../auth/signedUrl.js';
import { config } from '../config.js';
import { getDemoCase } from '../demo/cases.js';
import { ingestAgoraRecording } from '../domain/agoraIngest.js';
import { enqueueStoredSegment, ingestSegment, markCorrectionRequested } from '../domain/ingest.js';
import { isServerRecording } from '../services/transport/TransportService.js';
import { computeMasterHash, latestVersion } from '../domain/versions.js';
import type { AppDeps } from '../app.js';
import { limits } from '../security/limits.js';

/** Stored audio is never exposed directly: the kiosk gets a short-lived signed link (SRS-A-010). */
function toClientClip(clipId: string, tts: any): TtsClip {
  if (tts?.mode === 'stored') return { mode: 'audio', url: signedClipUrl(clipId) };
  if (tts?.mode === 'audio') return tts;
  return { mode: 'browser', text: tts?.text ?? '', lang: tts?.lang ?? 'en-IN' };
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: limits.uploadMb * 1024 * 1024, files: 1 } });

const ALLOWED_QUESTIONS: [string, ...string[]] = ['free_story', 'correction', ...QUESTIONS.map((q) => q.id)];

function referenceNumber() {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I, so it can be read aloud clearly
  const tail = [...randomBytes(6)].map((b) => alphabet[b % alphabet.length]).join('');
  return `NV-${d}-${tail}`;
}

export function sessionRouter({ db, services, queue, notifier }: AppDeps) {
  const r = Router();

  // SRS-T-001: create the session and start the transport. Upload mode in Phase 1.
  r.post('/', async (req, res) => {
    const body = z
      .object({
        language_code: z.enum(LANGUAGE_CODES as [string, ...string[]]),
        demo_case_id: z.string().nullish(),
      })
      .parse(req.body);
    const demoCase = config.demoMode ? getDemoCase(body.demo_case_id) : undefined;
    let row: { id: string; reference_number: string } | undefined;
    for (let i = 0; i < 5 && !row; i++) {
      const ins = await db.query<{ id: string; reference_number: string }>(
        `INSERT INTO fir_sessions (reference_number, station_id, language_code, transport, demo_case_id)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (reference_number) DO NOTHING RETURNING id, reference_number`,
        [referenceNumber(), config.stationId, body.language_code, services.transport.kind, demoCase?.id ?? null],
      );
      row = ins.rows[0];
    }
    if (!row) throw new Error('Could not allocate a unique reference number');
    const transport = await services.transport.startSession(row.id);
    res.status(201).json({
      session_id: row.id,
      reference_number: row.reference_number,
      token: signToken({ role: 'kiosk', sid: row.id }),
      transport,
      demo_case_id: demoCase?.id ?? null,
    });
  });

  // SRS-C-003: the consent choice is stored with the statement.
  r.post('/:id/consent', requireKioskSession, async (req, res) => {
    const { consent } = z.object({ consent: z.boolean() }).parse(req.body);
    await db.query(`UPDATE fir_sessions SET consent = $2, consent_at = clock_timestamp() WHERE id = $1`, [
      req.params.id,
      consent,
    ]);
    res.json({ ok: true });
  });

  // SRS-T-007 / SRS-T-011: one segment is complete. Store it, queue the hash job, and return
  // without waiting for processing.
  r.post('/:id/segments', requireKioskSession, upload.single('audio'), async (req, res) => {
    const sessionId = String(req.params.id);
    if (!req.file?.buffer?.length) {
      res.status(400).json({ error: 'audio file required' });
      return;
    }
    const meta = z
      .object({
        question_id: z.enum(ALLOWED_QUESTIONS),
        correction_of: z.enum(FIELD_NAMES as [string, ...string[]]).optional(),
        start_ms: z.coerce.number().int().nonnegative().optional(),
        end_ms: z.coerce.number().int().nonnegative().optional(),
        client_text: z.string().max(5000).optional(),
      })
      .parse(req.body);
    const kind = meta.question_id === 'correction' ? 'correction' : meta.question_id === 'free_story' ? 'free_story' : 'answer';
    if (kind === 'correction' && !meta.correction_of) {
      res.status(400).json({ error: 'correction_of required for a correction' });
      return;
    }
    const session = await db.query<{ status: string }>('SELECT status FROM fir_sessions WHERE id = $1', [sessionId]);
    if (!session.rowCount || ['submitted', 'approved'].includes(session.rows[0].status)) {
      res.status(409).json({ error: 'session is closed' });
      return;
    }
    // Cost guard: each segment is a paid transcription and translation.
    if (limits.segmentsPerSession) {
      const n = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM audio_segments WHERE session_id = $1', [sessionId]);
      if (n.rows[0].n >= limits.segmentsPerSession) {
        res.status(429).json({ error: 'rate_limited', limit: 'segments_per_session', retry_after_s: null });
        return;
      }
    }
    const correctionOf = (meta.correction_of ?? null) as FieldName | null;
    if (kind === 'correction' && !(await latestVersion(db, sessionId))) {
      res.status(409).json({ error: 'nothing to correct yet' });
      return;
    }
    // Store first. Even if what follows fails, the audio is kept (SRS-N-005).
    const { segmentId } = await ingestSegment(db, services.storage, {
      sessionId,
      questionId: meta.question_id,
      kind,
      correctionOf,
      bytes: req.file.buffer,
      mimeType: req.file.mimetype || 'application/octet-stream',
      startMs: meta.start_ms,
      endMs: meta.end_ms,
      source: 'upload',
      clientHintText: meta.client_text || null,
    });
    const baseVersionId = kind === 'correction' ? await markCorrectionRequested(db, sessionId, correctionOf!) : null;
    enqueueStoredSegment(queue, { sessionId, segmentId, kind, correctionOf, baseVersionId });
    res.status(202).json({ segment_id: segmentId });
  });

  // ---------------- Agora transport (SRS section 4). These routes exist only when TRANSPORT=agora.

  // SRS-T-002: renew the kiosk's channel token before it expires (token-privilege-will-expire).
  r.post('/:id/agora/token', requireKioskSession, async (req, res) => {
    const t = services.transport;
    if (!isServerRecording(t)) {
      res.status(404).json({ error: 'not using Agora transport' });
      return;
    }
    res.json(await t.renewToken(String(req.params.id)));
  });

  // Mic tapped: start a Cloud Recording for this one answer (SRS-T-006, one segment per answer).
  r.post('/:id/recordings', requireKioskSession, async (req, res) => {
    const t = services.transport;
    if (!isServerRecording(t)) {
      res.status(404).json({ error: 'not using Agora transport' });
      return;
    }
    const sessionId = String(req.params.id);
    const meta = z
      .object({
        question_id: z.enum(ALLOWED_QUESTIONS),
        correction_of: z.enum(FIELD_NAMES as [string, ...string[]]).optional(),
      })
      .parse(req.body);
    const kind = meta.question_id === 'correction' ? 'correction' : meta.question_id === 'free_story' ? 'free_story' : 'answer';
    if (kind === 'correction' && !meta.correction_of) {
      res.status(400).json({ error: 'correction_of required for a correction' });
      return;
    }
    const session = await db.query<{ status: string }>('SELECT status FROM fir_sessions WHERE id = $1', [sessionId]);
    if (!session.rowCount || ['submitted', 'approved'].includes(session.rows[0].status)) {
      res.status(409).json({ error: 'session is closed' });
      return;
    }
    const out = await t.startRecording(sessionId, {
      questionId: meta.question_id,
      kind,
      correctionOf: (meta.correction_of ?? null) as FieldName | null,
    });
    res.status(201).json({ recording_id: out.recordingId, recorder_uid: out.recorderUid });
  });

  // Done tapped: stop that recording (SRS-T-008). If Agora reports the files uploaded, ingest
  // now. Otherwise the webhook or the sweeper ingests them later. Either way the response
  // doesn't wait for processing (SRS-T-007). A repeat call is safe, so the kiosk can retry.
  r.post('/:id/recordings/:rid/complete', requireKioskSession, async (req, res) => {
    const t = services.transport;
    if (!isServerRecording(t)) {
      res.status(404).json({ error: 'not using Agora transport' });
      return;
    }
    const sessionId = String(req.params.id);
    const rid = String(req.params.rid);
    const times = z
      .object({ start_ms: z.coerce.number().int().nonnegative().optional(), end_ms: z.coerce.number().int().nonnegative().optional() })
      .parse(req.body ?? {});
    const rec = await db.query<{ kind: string; correction_of: FieldName | null; base_version_id: string | null }>(
      'SELECT kind, correction_of, base_version_id FROM agora_recordings WHERE id = $1 AND session_id = $2',
      [rid, sessionId],
    );
    if (!rec.rowCount) {
      res.status(404).json({ error: 'unknown recording' });
      return;
    }
    let stop: { uploadingStatus: string | null };
    try {
      stop = await t.stopRecording(sessionId, rid, { startMs: times.start_ms, endMs: times.end_ms });
    } catch (e) {
      // SRS-C-016: tell the kiosk, so the complainant can repeat the answer.
      res.status(502).json({ error: 'recording could not be completed', detail: (e as Error).message });
      return;
    }
    const r0 = rec.rows[0];
    if (r0.kind === 'correction' && !r0.base_version_id) {
      const base = await markCorrectionRequested(db, sessionId, r0.correction_of!);
      await db.query('UPDATE agora_recordings SET base_version_id = $2 WHERE id = $1', [rid, base]);
    }
    const outcome = await ingestAgoraRecording({ db, storage: services.storage, queue }, rid);
    res.status(202).json({ uploading_status: stop.uploadingStatus, ingest: outcome });
  });

  // The kiosk reports transport events: joined, proxy used, fallback to upload, left
  // (SRS-T-011, SRS-N-014). These are kept for audit and cost measurement.
  r.post('/:id/transport-events', requireKioskSession, async (req, res) => {
    const ev = z
      .object({
        event: z.enum(['joined', 'join_failed', 'proxy_enabled', 'fallback_to_upload', 'left', 'connection_lost', 'token_renewed']),
        detail: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(req.body);
    await db.query('INSERT INTO transport_events (session_id, event, detail) VALUES ($1,$2,$3)', [
      req.params.id,
      ev.event,
      ev.detail ? JSON.stringify(ev.detail) : null,
    ]);
    if (ev.event === 'fallback_to_upload') {
      await db.query(`UPDATE fir_sessions SET transport = 'upload' WHERE id = $1`, [req.params.id]);
    }
    res.json({ ok: true });
  });

  // All answers given: structure the statement. The client waits for a WebSocket push.
  r.post('/:id/finish', requireKioskSession, async (req, res) => {
    const sessionId = String(req.params.id);
    const segs = await db.query(
      `SELECT 1 FROM audio_segments WHERE session_id = $1
       UNION ALL SELECT 1 FROM agora_recordings WHERE session_id = $1 AND status <> 'failed' LIMIT 1`,
      [sessionId],
    );
    if (!segs.rowCount) {
      res.status(400).json({ error: 'no answers recorded' });
      return;
    }
    await db.query(`UPDATE fir_sessions SET status = 'processing' WHERE id = $1 AND status = 'recording'`, [sessionId]);
    await services.transport.endSession(sessionId); // SRS-T-008: leave nothing running
    queue.enqueue({ kind: 'statement', sessionId });
    res.status(202).json({ ok: true });
  });

  // Read-back of the latest version (SRS-C-008). It contains no flags or legal content (SRS-C-014).
  r.get('/:id/readback', requireKioskSession, async (req, res) => {
    const sessionId = String(req.params.id);
    const s = await db.query<{ status: string }>('SELECT status FROM fir_sessions WHERE id = $1', [sessionId]);
    const v = await latestVersion(db, sessionId);
    if (!v || s.rows[0].status === 'processing') {
      res.status(202).json({ status: s.rows[0]?.status ?? 'unknown' });
      return;
    }
    const clips = await db.query<{ id: string; section: string; spoken_text: string; tts_json: any }>(
      'SELECT id, section, spoken_text, tts_json FROM readback_clips WHERE version_id = $1',
      [v.id],
    );
    const latest = await db.query<{ section: string; verdict: string }>(
      `SELECT DISTINCT ON (section) section, verdict FROM section_verifications
       WHERE version_id = $1 ORDER BY section, created_at DESC`,
      [v.id],
    );
    const ok = new Set(latest.rows.filter((x) => x.verdict === 'correct').map((x) => x.section));
    const payload: ReadbackPayload = {
      session_id: sessionId,
      version_number: v.version_number,
      sections: clips.rows
        .map((c) => ({ section: c.section as FieldName, spoken_text: c.spoken_text, tts: toClientClip(c.id, c.tts_json), verified: ok.has(c.section) }))
        .sort((a, b) => SECTION_ORDER.indexOf(a.section) - SECTION_ORDER.indexOf(b.section)),
    };
    res.json({ status: s.rows[0].status, ...payload });
  });

  // "Correct" tap on a section (SRS-C-008).
  r.post('/:id/sections/:section/verify', requireKioskSession, async (req, res) => {
    const section = z.enum(FIELD_NAMES as [string, ...string[]]).parse(req.params.section);
    const v = await latestVersion(db, String(req.params.id));
    if (!v) {
      res.status(409).json({ error: 'no draft yet' });
      return;
    }
    await db.query(
      `INSERT INTO section_verifications (session_id, version_id, section, verdict) VALUES ($1,$2,$3,'correct')`,
      [req.params.id, v.id, section],
    );
    res.json({ ok: true, version_number: v.version_number });
  });

  // Send to an officer: seal the master hash (SRS-P-004) and show the reference (SRS-C-010).
  r.post('/:id/submit', requireKioskSession, async (req, res) => {
    const sessionId = String(req.params.id);
    const s = await db.query<{ status: string; reference_number: string }>(
      'SELECT status, reference_number FROM fir_sessions WHERE id = $1',
      [sessionId],
    );
    if (s.rows[0].status !== 'readback') {
      res.status(409).json({ error: `cannot submit while ${s.rows[0].status}` });
      return;
    }
    const master = await computeMasterHash(db, sessionId);
    await db.query(
      `UPDATE fir_sessions SET status = 'submitted', submitted_at = clock_timestamp(),
         master_audio_sha256 = COALESCE(master_audio_sha256, $2) WHERE id = $1`,
      [sessionId, master],
    );
    await services.transport.endSession(sessionId);
    notifier.notify(sessionId, { type: 'statement_submitted', session_id: sessionId });
    res.json({ reference_number: s.rows[0].reference_number, master_audio_sha256: master });
  });

  return r;
}

/** Read-back audio by signed link (SRS-A-010, SRS-T-010). */
export function ttsRouter({ db, services }: AppDeps) {
  const r = Router();
  r.get('/:clipId', async (req, res) => {
    const clipId = String(req.params.clipId);
    if (!/^[0-9a-f-]{36}$/.test(clipId) || !verifyClipSignature(clipId, req.query.exp as string, req.query.sig as string)) {
      res.status(403).json({ error: 'invalid or expired link' });
      return;
    }
    const c = await db.query<{ tts_json: any }>('SELECT tts_json FROM readback_clips WHERE id = $1', [clipId]);
    const tts = c.rows[0]?.tts_json;
    if (tts?.mode !== 'stored') {
      res.status(404).end();
      return;
    }
    const bytes = await services.storage.read(tts.uri);
    res.setHeader('Content-Type', tts.mimeType ?? 'audio/mpeg');
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.send(bytes);
  });
  return r;
}
