// Ingest one audio segment. Both transports end here, so every stored segment has the
// same record shape (SRS-P-001, SRS-T-011). The bytes are stored exactly as received,
// write-once (SRS-P-002). Hashing happens in the pipeline's first stage, over the bytes
// read back from storage (SRS-P-003).
import { randomUUID } from 'node:crypto';
import type { FieldName } from '@nyaya/shared';
import type { Queryable } from '../db/pool.js';
import type { StorageService } from '../services/storage/StorageService.js';

const EXT: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
};

export interface IngestInput {
  sessionId: string;
  questionId: string;
  kind: 'answer' | 'free_story' | 'correction';
  correctionOf?: FieldName | null;
  bytes: Uint8Array;
  mimeType: string;
  startMs?: number | null;
  endMs?: number | null;
  source: 'upload' | 'agora';
  clientHintText?: string | null;
}

export async function ingestSegment(db: Queryable, storage: StorageService, input: IngestInput) {
  const id = randomUUID();
  const base = input.mimeType.split(';')[0].trim().toLowerCase();
  const ext = EXT[base] ?? 'bin';
  const stored = await storage.putNew(`sessions/${input.sessionId}/${id}.${ext}`, input.bytes);
  await db.query(
    `INSERT INTO audio_segments (id, session_id, question_id, kind, storage_uri, mime_type, byte_size,
       start_ms, end_ms, source, is_correction_of, client_hint_text)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      id,
      input.sessionId,
      input.questionId,
      input.kind,
      stored.uri,
      input.mimeType,
      stored.byteSize,
      input.startMs ?? null,
      input.endMs ?? null,
      input.source,
      input.kind === 'correction' ? input.correctionOf : null,
      input.clientHintText ?? null,
    ],
  );
  return { segmentId: id, storageUri: stored.uri };
}
