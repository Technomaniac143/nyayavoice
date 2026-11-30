import { createHash, randomUUID } from 'node:crypto';
import { getPool } from '../src/db/pool.js';

export const hasDb = !!process.env.ADMIN_DATABASE_URL;

export async function insertSession(language = 'hi', demoCase: string | null = null) {
  const r = await getPool().query<{ id: string }>(
    `INSERT INTO fir_sessions (reference_number, station_id, language_code, demo_case_id)
     VALUES ($1, 'TEST', $2, $3) RETURNING id`,
    ['T-' + randomUUID().slice(0, 12), language, demoCase],
  );
  return r.rows[0].id;
}

export async function insertSegment(sessionId: string, question = 'what') {
  const r = await getPool().query<{ id: string }>(
    `INSERT INTO audio_segments (session_id, question_id, kind, storage_uri, mime_type, byte_size, source)
     VALUES ($1, $2, 'answer', $3, 'audio/wav', 4, 'upload') RETURNING id`,
    [sessionId, question, 'local://test/' + randomUUID()],
  );
  return r.rows[0].id;
}

export async function insertLedger(segmentId: string) {
  await getPool().query(`INSERT INTO audio_ledger (segment_id, sha256, byte_size) VALUES ($1, $2, 4)`, [
    segmentId,
    createHash('sha256').update(segmentId).digest('hex'),
  ]);
}
