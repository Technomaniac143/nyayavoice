// Turns a finished Agora Cloud Recording into one evidence segment (SRS-T-006, SRS-T-007,
// SRS-T-012).
//
// What a recording produces: audio-only individual recording v2 with avFileType
// ["hls","mp3"] writes an M3U8 playlist, TS slices, and MP3 file(s) named
// ..._<index>_mp3.mp3 under our unique per-recording prefix. Agora slices the MP3 every
// 30 minutes, so one answer is normally exactly one MP3.
//
// The defined file, fixed procedure "single-mp3-v1": with one MP3, that object is the
// segment. Its S3 version is pinned in the URI. With several slices, procedure
// "concat-mp3-slices-index-order-v1" concatenates them byte for byte in index order into
// one new write-once object. The source keys, sizes and SHA-256s are logged in
// agora_recordings.assembly. Either way, the pipeline then hashes the defined file before
// any AI step.
import { createHash } from 'node:crypto';
import type pg from 'pg';
import type { FieldName } from '@nyaya/shared';
import { withTransaction } from '../db/pool.js';
import type { JobQueue } from '../services/queue/JobQueue.js';
import type { StorageService } from '../services/storage/StorageService.js';
import { enqueueStoredSegment, registerSegment, type SegmentKind } from './ingest.js';

const MP3_INDEX = /_(\d+)_mp3\.mp3$/;

export type IngestOutcome = 'ingested' | 'already' | 'not_ready' | 'not_stopped';

export async function ingestAgoraRecording(
  deps: { db: pg.Pool; storage: StorageService; queue: JobQueue },
  recordingId: string,
  opts: { force?: boolean } = {},
): Promise<IngestOutcome> {
  let enqueue: Parameters<typeof enqueueStoredSegment>[1] | null = null;
  const outcome = await withTransaction<IngestOutcome>(async (db) => {
    const r = await db.query<{
      id: string;
      session_id: string;
      question_id: string;
      kind: SegmentKind;
      correction_of: FieldName | null;
      base_version_id: string | null;
      sid: string | null;
      file_prefix: string;
      status: string;
      uploading_status: string | null;
      client_start_ms: number | null;
      client_end_ms: number | null;
    }>('SELECT * FROM agora_recordings WHERE id = $1 FOR UPDATE', [recordingId]);
    const rec = r.rows[0];
    if (!rec) throw new Error(`unknown recording ${recordingId}`);
    if (rec.status === 'ingested') return 'already';
    if (!['stopped', 'orphaned'].includes(rec.status)) return 'not_stopped';

    // Only ingest once Agora says every file is uploaded: either stop said "uploaded", or the
    // webhook sent 31 (uploaded) or 32 (backuped). A partial MP3 set must never be sealed.
    const uploaded =
      rec.uploading_status === 'uploaded' ||
      (rec.sid &&
        (await db.query(`SELECT 1 FROM agora_events WHERE sid = $1 AND event_type IN (31, 32) LIMIT 1`, [rec.sid])).rowCount);
    if (!uploaded && !opts.force) return 'not_ready';

    const files = await deps.storage.list(rec.file_prefix + '/');
    const mp3s = files
      .filter((f) => MP3_INDEX.test(f.key) && !f.key.includes('/assembled/'))
      .sort((a, b) => Number(MP3_INDEX.exec(a.key)![1]) - Number(MP3_INDEX.exec(b.key)![1]));
    if (!mp3s.length) return 'not_ready';
    const others = files.filter((f) => !mp3s.includes(f)).map((f) => f.key);

    let uri: string;
    let size: number;
    let assembly: unknown;
    if (mp3s.length === 1) {
      const obj = await deps.storage.locate(mp3s[0].key);
      uri = obj.uri;
      size = obj.byteSize;
      assembly = { procedure: 'single-mp3-v1', sources: [{ key: mp3s[0].key, size: obj.byteSize }], other_files: others, forced: !uploaded };
    } else {
      const parts = await Promise.all(mp3s.map((m) => deps.storage.locate(m.key)));
      const bytes = await Promise.all(parts.map((p) => deps.storage.read(p.uri)));
      const combined = Buffer.concat(bytes);
      const obj = await deps.storage.putNew(`${rec.file_prefix}/assembled/${rec.id}.mp3`, combined);
      uri = obj.uri;
      size = obj.byteSize;
      assembly = {
        procedure: 'concat-mp3-slices-index-order-v1',
        sources: parts.map((p, i) => ({
          key: mp3s[i].key,
          uri: p.uri,
          size: bytes[i].byteLength,
          sha256: createHash('sha256').update(bytes[i]).digest('hex'),
        })),
        other_files: others,
        forced: !uploaded,
      };
    }

    const segmentId = await registerSegment(db, {
      sessionId: rec.session_id,
      questionId: rec.question_id,
      kind: rec.kind,
      correctionOf: rec.correction_of,
      storageUri: uri,
      mimeType: 'audio/mpeg',
      byteSize: size,
      startMs: rec.client_start_ms,
      endMs: rec.client_end_ms,
      source: 'agora',
    });
    await db.query(
      `UPDATE agora_recordings SET status = 'ingested', segment_id = $2, assembly = $3, ingested_at = clock_timestamp()
       WHERE id = $1`,
      [rec.id, segmentId, JSON.stringify(assembly)],
    );
    enqueue = {
      sessionId: rec.session_id,
      segmentId,
      kind: rec.kind,
      correctionOf: rec.correction_of,
      baseVersionId: rec.base_version_id,
    };
    return 'ingested';
  });
  if (enqueue) enqueueStoredSegment(deps.queue, enqueue);
  return outcome;
}

/** Ingest every stopped recording whose files have arrived. Used by the sweeper and before structuring. */
export async function ingestPending(deps: { db: pg.Pool; storage: StorageService; queue: JobQueue }, sessionId?: string) {
  const r = await deps.db.query<{ id: string }>(
    `SELECT id FROM agora_recordings WHERE status IN ('stopped','orphaned') ${sessionId ? 'AND session_id = $1' : ''}
     ORDER BY started_at`,
    sessionId ? [sessionId] : [],
  );
  let n = 0;
  for (const { id } of r.rows) if ((await ingestAgoraRecording(deps, id)) === 'ingested') n++;
  return n;
}

/**
 * Before structuring, wait until every recording for the session has arrived and been
 * ingested, so no answer is silently left out (SRS-N-005). Times out with a clear error. The
 * audio is still ingested later by the sweeper.
 */
export async function waitForSessionAudio(
  deps: { db: pg.Pool; storage: StorageService; queue: JobQueue },
  sessionId: string,
  timeoutMs = 90_000,
  pollMs = 2_000,
) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    await ingestPending(deps, sessionId);
    const r = await deps.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM agora_recordings
       WHERE session_id = $1 AND status IN ('starting','recording','stopped','orphaned')`,
      [sessionId],
    );
    if (!r.rows[0].n) return;
    if (Date.now() > deadline) {
      throw new Error(`${r.rows[0].n} recording(s) have not arrived from Agora yet; they will be ingested when they land`);
    }
    await new Promise((res) => setTimeout(res, pollMs));
  }
}
