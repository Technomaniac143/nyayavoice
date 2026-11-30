// Officer dashboard API (UC-2, SRS-O-*). Every route needs an officer token (SRS-O-001,
// SRS-A-004), and access to a statement is logged (SRS-A-007).
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { officerId, requireOfficer, signToken } from '../auth/middleware.js';
import type { Queryable } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { computeMasterHash, latestVersion, writeVersion, type FieldRow } from '../domain/versions.js';
import type { GuardFlag } from '../guardrails/grounding.js';
import type { AppDeps } from '../app.js';

async function logAccess(db: Queryable, officer: string, sessionId: string | null, action: string) {
  await db.query(`INSERT INTO access_logs (session_id, officer_id, action) VALUES ($1,$2,$3)`, [sessionId, officer, action]);
}

/** SRS-O-003 / SRS-A-003: phone and ID numbers are masked in list views. */
export function maskForList(text: string) {
  return text
    .replace(/\[(PHONE|ID)_\d+\]/g, '••••')
    .replace(/[0-9०-९০-৯୦-୯௦-௯౦-౯೦-೯൦-൯](?:[\s-]?[0-9०-९০-৯୦-୯௦-௯౦-౯೦-೯൦-൯]){5,}/g, '••••');
}

export function authRouter({ db }: AppDeps) {
  const r = Router();
  r.post('/login', async (req, res) => {
    const { officer_id, password } = z.object({ officer_id: z.string(), password: z.string() }).parse(req.body);
    const u = await db.query<{ id: string; display_name: string; password_hash: string }>(
      `SELECT id, display_name, password_hash FROM users WHERE id = $1 AND role = 'officer'`,
      [officer_id],
    );
    const ok = u.rowCount && (await bcrypt.compare(password, u.rows[0].password_hash));
    if (!ok) {
      res.status(401).json({ error: 'invalid credentials' });
      return;
    }
    await logAccess(db, u.rows[0].id, null, 'login');
    res.json({ token: signToken({ role: 'officer', oid: u.rows[0].id }), officer: { id: u.rows[0].id, name: u.rows[0].display_name } });
  });
  return r;
}

export function officerRouter({ db, services }: AppDeps) {
  const r = Router();
  r.use(requireOfficer);

  // SRS-O-002 / SRS-O-003
  r.get('/statements', async (req, res) => {
    const rows = await db.query(
      `SELECT s.id, s.reference_number, s.language_code, s.status, s.submitted_at, s.created_at, s.demo_case_id,
              v.version_number, v.masked_fields_json->'description'->>'value' AS masked_description,
              (SELECT count(*)::int FROM flags f WHERE f.version_id = v.id) AS flag_count,
              (SELECT json_object_agg(t, n) FROM (SELECT type AS t, count(*) AS n FROM flags f WHERE f.version_id = v.id GROUP BY type) x) AS flag_types
       FROM fir_sessions s
       LEFT JOIN LATERAL (SELECT * FROM fir_versions WHERE session_id = s.id ORDER BY version_number DESC LIMIT 1) v ON true
       WHERE s.status IN ('submitted','approved')
       ORDER BY s.submitted_at DESC NULLS LAST`,
    );
    await logAccess(db, officerId(req), null, 'list');
    res.json(
      rows.rows.map((x) => ({
        ...x,
        // The list never re-hydrates PII: the masked draft is shown, with numbers hidden.
        summary: x.masked_description ? maskForList(String(x.masked_description)).slice(0, 160) : null,
        masked_description: undefined,
      })),
    );
  });

  // SRS-O-004: transcript, translation and draft, plus flags, versions, edits and hashes.
  r.get('/statements/:id', async (req, res) => {
    const id = String(req.params.id);
    const s = await db.query('SELECT * FROM fir_sessions WHERE id = $1', [id]);
    if (!s.rowCount) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    const v = await latestVersion(db, id);
    const [segments, fields, flags, versions, edits, corrections] = await Promise.all([
      db.query(
        `SELECT s.id, s.question_id, s.kind, s.is_correction_of, s.start_ms, s.end_ms, s.mime_type, s.byte_size,
                s.source, s.created_at, l.sha256, l.hashed_at, t.original_text, t.engine AS stt_engine,
                tr.english_text, tr.engine AS translate_engine
         FROM audio_segments s
         LEFT JOIN audio_ledger l ON l.segment_id = s.id
         LEFT JOIN transcripts t ON t.segment_id = s.id
         LEFT JOIN translations tr ON tr.transcript_id = t.id
         WHERE s.session_id = $1 ORDER BY s.created_at`,
        [id],
      ),
      v ? db.query('SELECT * FROM fir_fields WHERE version_id = $1 ORDER BY field_name, item_index', [v.id]) : { rows: [] },
      v
        ? db.query('SELECT type, field, explanation, quote, origin FROM flags WHERE version_id = $1 ORDER BY type, field', [v.id])
        : { rows: [] },
      db.query(
        `SELECT version_number, reason, created_by, created_at, version_hash, previous_version_hash
         FROM fir_versions WHERE session_id = $1 ORDER BY version_number`,
        [id],
      ),
      db.query('SELECT field_name, old_val, new_val, officer_id, timestamp FROM audit_logs WHERE session_id = $1 ORDER BY timestamp', [id]),
      db.query('SELECT section, correction_segment_id, created_at FROM corrections WHERE session_id = $1 ORDER BY created_at', [id]),
    ]);
    await logAccess(db, officerId(req), id, 'view');
    res.json({
      session: s.rows[0],
      version_number: v?.version_number ?? null,
      segments: segments.rows,
      fields: fields.rows,
      flags: flags.rows,
      versions: versions.rows,
      edits: edits.rows,
      corrections: corrections.rows,
    });
  });

  // SRS-O-005 / SRS-A-010: audio goes through the backend under the officer's role. It is never a public URL.
  r.get('/segments/:segmentId/audio', async (req, res) => {
    const seg = await db.query<{ session_id: string; storage_uri: string; mime_type: string }>(
      'SELECT session_id, storage_uri, mime_type FROM audio_segments WHERE id = $1',
      [req.params.segmentId],
    );
    if (!seg.rowCount) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    const bytes = await services.storage.read(seg.rows[0].storage_uri);
    await logAccess(db, officerId(req), seg.rows[0].session_id, `play_audio:${req.params.segmentId}`);
    res.setHeader('Content-Type', seg.rows[0].mime_type.split(';')[0]);
    res.setHeader('Cache-Control', 'no-store');
    res.send(bytes);
  });

  // SRS-O-008 / SRS-O-009: an edit inserts a new version. The old value, new value, officer and
  // time go to audit_logs.
  r.post('/statements/:id/fields/:fieldId', async (req, res) => {
    const sessionId = String(req.params.id);
    const { value } = z.object({ value: z.string().trim().min(1).max(5000) }).parse(req.body);
    const officer = officerId(req);
    const out = await withTransaction(async (client) => {
      const s = await client.query<{ status: string }>('SELECT status FROM fir_sessions WHERE id = $1 FOR UPDATE', [sessionId]);
      if (s.rows[0]?.status !== 'submitted') return { error: 'only submitted, unapproved statements can be edited' };
      const v = await latestVersion(client, sessionId);
      const rows = await client.query<FieldRow & { id: string }>('SELECT * FROM fir_fields WHERE version_id = $1', [v.id]);
      const target = rows.rows.find((x) => x.id === req.params.fieldId);
      if (!target) return { error: 'field is not in the latest version' };
      if (target.english_text === value) return { error: 'no change' };
      const flags = await client.query<GuardFlag>('SELECT type, field, explanation, quote, origin FROM flags WHERE version_id = $1', [v.id]);
      const newRows: FieldRow[] = rows.rows.map(({ id, ...row }) =>
        id === target.id ? { ...row, english_text: value, edited_by_officer: true } : { ...row },
      );
      const w = await writeVersion(client, {
        sessionId,
        reason: 'officer_edit',
        createdBy: officer,
        rows: newRows,
        maskedDraft: v.masked_fields_json,
        flags: flags.rows,
      });
      await client.query(
        `INSERT INTO audit_logs (session_id, field_id, field_name, old_val, new_val, officer_id) VALUES ($1,$2,$3,$4,$5,$6)`,
        [sessionId, w.fieldIds[`${target.field_name}:${target.item_index}`], target.field_name, target.english_text, value, officer],
      );
      await logAccess(client, officer, sessionId, 'edit');
      return { version_number: w.versionNumber };
    });
    if ('error' in out) {
      res.status(409).json(out);
      return;
    }
    res.json(out);
  });

  // SRS-O-010: approve, then the final FIR carries the master hash and the per-segment hashes.
  r.post('/statements/:id/approve', async (req, res) => {
    const sessionId = String(req.params.id);
    const officer = officerId(req);
    const master = await computeMasterHash(db, sessionId);
    const u = await db.query(
      `UPDATE fir_sessions SET status = 'approved', approved_at = clock_timestamp(), approved_by = $2,
         master_audio_sha256 = COALESCE(master_audio_sha256, $3)
       WHERE id = $1 AND status = 'submitted'`,
      [sessionId, officer, master],
    );
    if (!u.rowCount) {
      res.status(409).json({ error: 'statement is not awaiting approval' });
      return;
    }
    await logAccess(db, officer, sessionId, 'approve');
    res.json({ ok: true });
  });

  r.get('/statements/:id/final', async (req, res) => {
    const sessionId = String(req.params.id);
    const s = await db.query(
      `SELECT s.*, u.display_name AS approved_by_name FROM fir_sessions s LEFT JOIN users u ON u.id = s.approved_by WHERE s.id = $1`,
      [sessionId],
    );
    if (s.rows[0]?.status !== 'approved') {
      res.status(409).json({ error: 'not approved yet' });
      return;
    }
    const v = await latestVersion(db, sessionId);
    const [fields, segments] = await Promise.all([
      db.query('SELECT * FROM fir_fields WHERE version_id = $1 ORDER BY field_name, item_index', [v.id]),
      db.query(
        `SELECT s.id, s.question_id, s.kind, l.sha256, l.hashed_at FROM audio_segments s JOIN audio_ledger l ON l.segment_id = s.id
         WHERE s.session_id = $1 ORDER BY s.created_at, s.id`,
        [sessionId],
      ),
    ]);
    await logAccess(db, officerId(req), sessionId, 'view_final');
    res.json({ session: s.rows[0], version_number: v.version_number, fields: fields.rows, segments: segments.rows });
  });

  return r;
}
