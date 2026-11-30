// Ingest one audio segment. Both transports end here, so every stored segment has the same
// record shape (SRS-P-001, SRS-T-011). Bytes are stored exactly as received, write-once
// (SRS-P-002). Hashing happens in the pipeline's first stage, over the bytes read back from
// storage (SRS-P-003).
import { randomUUID } from 'node:crypto';
import type { FieldName } from '@nyaya/shared';
import type { Queryable } from '../db/pool.js';
import type { JobQueue } from '../services/queue/JobQueue.js';
import type { StorageService } from '../services/storage/StorageService.js';
import { latestVersion } from './versions.js';

const EXT: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
};

export type SegmentKind = 'answer' | 'free_story' | 'correction';

export interface RegisterInput {
  id?: string;
  sessionId: string;
  questionId: string;
  kind: SegmentKind;
  correctionOf?: FieldName | null;
  storageUri: string;
  mimeType: string;
  byteSize: number;
  startMs?: number | null;
  endMs?: number | null;
  source: 'upload' | 'agora';
  clientHintText?: string | null;
}

/** Records an already-stored object as a segment. */
export async function registerSegment(db: Queryable, input: RegisterInput) {
  const id = input.id ?? randomUUID();
  await db.query(
    `INSERT INTO audio_segments (id, session_id, question_id, kind, storage_uri, mime_type, byte_size,
       start_ms, end_ms, source, is_correction_of, client_hint_text)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      id,
      input.sessionId,
      input.questionId,
      input.kind,
      input.storageUri,
      input.mimeType,
      input.byteSize,
      input.startMs ?? null,
      input.endMs ?? null,
      input.source,
      input.kind === 'correction' ? input.correctionOf : null,
      input.clientHintText ?? null,
    ],
  );
  return id;
}

export interface IngestInput extends Omit<RegisterInput, 'storageUri' | 'byteSize' | 'id'> {
  bytes: Uint8Array;
}

/** Upload path: store the bytes write-once, then record the segment. */
export async function ingestSegment(db: Queryable, storage: StorageService, input: IngestInput) {
  const id = randomUUID();
  const base = input.mimeType.split(';')[0].trim().toLowerCase();
  const ext = EXT[base] ?? 'bin';
  const stored = await storage.putNew(`sessions/${input.sessionId}/${id}.${ext}`, input.bytes);
  const { bytes: _b, ...rest } = input;
  await registerSegment(db, { ...rest, id, storageUri: stored.uri, byteSize: stored.byteSize });
  return { segmentId: id, storageUri: stored.uri };
}

/**
 * A spoken correction was requested. Record the "change requested" tap and show the session
 * as processing. Returns the version being corrected (SRS-R-001).
 */
export async function markCorrectionRequested(db: Queryable, sessionId: string, section: FieldName) {
  const base = await latestVersion(db, sessionId);
  if (!base) return null;
  await db.query(
    `INSERT INTO section_verifications (session_id, version_id, section, verdict) VALUES ($1,$2,$3,'change_requested')`,
    [sessionId, base.id, section],
  );
  await db.query(`UPDATE fir_sessions SET status = 'processing' WHERE id = $1`, [sessionId]);
  return base.id;
}

/** Queue processing for a stored segment: hash first, always (SRS-P-003, SRS-P-009). */
export function enqueueStoredSegment(
  queue: JobQueue,
  s: { sessionId: string; segmentId: string; kind: SegmentKind; correctionOf?: FieldName | null; baseVersionId?: string | null },
) {
  queue.enqueue({ kind: 'segment', sessionId: s.sessionId, segmentId: s.segmentId });
  if (s.kind === 'correction' && s.correctionOf && s.baseVersionId) {
    queue.enqueue({
      kind: 'correction',
      sessionId: s.sessionId,
      segmentId: s.segmentId,
      section: s.correctionOf,
      baseVersionId: s.baseVersionId,
    });
  }
}
