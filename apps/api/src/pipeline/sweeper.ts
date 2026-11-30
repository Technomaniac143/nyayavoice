// Recording sweeper (SRS-T-009, SRS-N-014: nothing left running after a session ends).
// Every interval it:
//  1. stops recordings older than the token lifetime and logs them as orphaned;
//  2. ingests stopped recordings whose files have arrived (covers missed webhooks);
//  3. after 15 minutes without upload confirmation, ingests any MP3 already present
//     ("forced", and recorded in the assembly log);
//  4. after 2 hours with no file at all, marks the recording failed, loudly. Audio that did
//     arrive is never discarded (SRS-N-005).
import type pg from 'pg';
import { ingestAgoraRecording, ingestPending } from '../domain/agoraIngest.js';
import type { JobQueue } from '../services/queue/JobQueue.js';
import type { StorageService } from '../services/storage/StorageService.js';
import { isServerRecording, type TransportService } from '../services/transport/TransportService.js';

export interface SweepDeps {
  db: pg.Pool;
  storage: StorageService;
  queue: JobQueue;
  transport: TransportService;
}

export async function sweepOnce(d: SweepDeps) {
  const out = { orphansStopped: 0, ingested: 0, forced: 0, failed: 0 };
  if (!isServerRecording(d.transport)) return out;
  out.orphansStopped = await d.transport.stopOrphans();
  out.ingested = await ingestPending(d);
  const stale = await d.db.query<{ id: string }>(
    `SELECT id FROM agora_recordings WHERE status IN ('stopped','orphaned')
       AND coalesce(stopped_at, started_at) < clock_timestamp() - interval '15 minutes'`,
  );
  for (const { id } of stale.rows) if ((await ingestAgoraRecording(d, id, { force: true })) === 'ingested') out.forced++;
  const dead = await d.db.query(
    `UPDATE agora_recordings SET status = 'failed', error = coalesce(error || '; ', '') || 'no recording file arrived within 2 hours'
     WHERE status IN ('stopped','orphaned') AND coalesce(stopped_at, started_at) < clock_timestamp() - interval '2 hours'`,
  );
  out.failed = dead.rowCount ?? 0;
  if (out.failed) console.error(`[sweeper] ${out.failed} recording(s) produced no file: investigate Agora and S3 configuration`);
  return out;
}

export function startSweeper(d: SweepDeps, intervalMs = 30_000) {
  if (!isServerRecording(d.transport)) return () => {};
  let running = false;
  const t = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const r = await sweepOnce(d);
      if (r.orphansStopped || r.ingested || r.forced) console.log('[sweeper]', r);
    } catch (e) {
      console.error('[sweeper] failed:', (e as Error).message);
    } finally {
      running = false;
    }
  }, intervalMs);
  return () => clearInterval(t);
}
