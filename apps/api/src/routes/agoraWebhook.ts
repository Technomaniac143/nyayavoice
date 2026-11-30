// Agora Notifications webhook for Cloud Recording (SRS 10.4: "events reach the backend through
// a webhook, whose source is verified").
// - The source is verified with Agora-Signature-V2, an HMAC-SHA256 of the raw body keyed with
//   the Console signing secret. A missing or bad signature gets 401.
// - Every verified event is stored (agora_events), keyed by noticeId, so redelivery is idempotent.
// - 31 uploaded / 32 backuped: all files are in storage, so ingest → hash → pipeline.
// - 40 recorder_started: noted. 41 recorder_leave: the recorder exited (e.g. maxIdleTime),
//   so mark it stopped.
// Agora needs HTTP 200 within 10 s, so the slow work runs after the response.
import { createHmac, timingSafeEqual } from 'node:crypto';
import express, { Router } from 'express';
import { ingestAgoraRecording } from '../domain/agoraIngest.js';
import type { AppDeps } from '../app.js';

export function verifyAgoraSignature(rawBody: Buffer, header: string | undefined, secret: string): boolean {
  if (!header) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(header.trim().toLowerCase(), 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function agoraWebhookRouter(deps: AppDeps, secret: () => string) {
  const r = Router();
  r.post('/', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    if (!verifyAgoraSignature(raw, req.header('agora-signature-v2'), secret())) {
      res.status(401).json({ error: 'bad signature' });
      return;
    }
    let body: any;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      res.status(400).json({ error: 'bad json' });
      return;
    }
    const p = body?.payload ?? {};
    const ins = await deps.db.query(
      `INSERT INTO agora_events (notice_id, event_type, sid, cname, payload) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (notice_id) DO NOTHING`,
      [String(body?.noticeId ?? ''), Number(body?.eventType ?? -1), p.sid ?? null, p.cname ?? null, JSON.stringify(body)],
    );
    res.json({ ok: true });
    if (!ins.rowCount || !p.sid) return; // duplicate delivery or no session id

    const rec = await deps.db.query<{ id: string; status: string }>('SELECT id, status FROM agora_recordings WHERE sid = $1', [p.sid]);
    const row = rec.rows[0];
    if (!row) return;
    const type = Number(body.eventType);
    try {
      if (type === 40) {
        await deps.db.query(`UPDATE agora_recordings SET recorder_seen_at = clock_timestamp() WHERE id = $1`, [row.id]);
      } else if (type === 41 || type === 31 || type === 32) {
        // The recorder left by itself (e.g. idle timeout), or files arrived before our stop call finished.
        await deps.db.query(
          `UPDATE agora_recordings SET status = 'stopped', stopped_at = coalesce(stopped_at, clock_timestamp())
           WHERE id = $1 AND status = 'recording'`,
          [row.id],
        );
        if (type === 31 || type === 32) await ingestAgoraRecording({ db: deps.db, storage: deps.services.storage, queue: deps.queue }, row.id);
      } else if (type === 1) {
        await deps.db.query(`UPDATE agora_recordings SET error = left(coalesce(error || '; ', '') || $2, 2000) WHERE id = $1`, [
          row.id,
          JSON.stringify(p.details ?? {}),
        ]);
      }
    } catch (e) {
      console.error('[agora-webhook] handling failed:', (e as Error).message);
    }
  });
  return r;
}
