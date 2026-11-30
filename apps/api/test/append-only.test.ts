// SRS-A-002: UPDATE and DELETE are revoked from the app role on audit tables.
// SRS-P-003 / SRS 11.3: a transcript cannot exist before its segment's hash is in the ledger.
import { afterAll, describe, expect, it } from 'vitest';
import { closePool, getPool } from '../src/db/pool.js';
import { APPEND_ONLY_TABLES } from '../src/db/setup.js';
import { hasDb, insertLedger, insertSegment, insertSession } from './helpers.js';

describe.skipIf(!hasDb)('database-level integrity (as the app role)', () => {
  afterAll(closePool);

  it('connects as the restricted app role, not the owner', async () => {
    const r = await getPool().query('SELECT current_user');
    expect(r.rows[0].current_user).toBe(process.env.DB_APP_USER || 'nyaya_app');
  });

  it.each(APPEND_ONLY_TABLES)('UPDATE, DELETE and TRUNCATE on %s are denied', async (table) => {
    const pool = getPool();
    const col = ({ audio_ledger: 'hashed_at', audit_logs: 'timestamp', access_logs: 'timestamp', agora_events: 'received_at' } as Record<string, string>)[table] ?? 'created_at';
    await expect(pool.query(`UPDATE ${table} SET ${col} = ${col} WHERE false`)).rejects.toThrow(
      /permission denied/,
    );
    await expect(pool.query(`DELETE FROM ${table} WHERE false`)).rejects.toThrow(/permission denied/);
    await expect(pool.query(`TRUNCATE ${table}`)).rejects.toThrow(/permission denied/);
  });

  it('rejects a transcript for a segment with no ledger hash (hash before AI)', async () => {
    const session = await insertSession();
    const segment = await insertSegment(session);
    await expect(
      getPool().query(
        `INSERT INTO transcripts (segment_id, original_text, language_code, engine) VALUES ($1, 'x', 'hi', 'test')`,
        [segment],
      ),
    ).rejects.toThrow(/foreign key/);
    await insertLedger(segment);
    await getPool().query(
      `INSERT INTO transcripts (segment_id, original_text, language_code, engine) VALUES ($1, 'x', 'hi', 'test')`,
      [segment],
    );
  });

  it('an existing transcript cannot be overwritten', async () => {
    const session = await insertSession();
    const segment = await insertSegment(session);
    await insertLedger(segment);
    await getPool().query(
      `INSERT INTO transcripts (segment_id, original_text, language_code, engine) VALUES ($1, 'original', 'hi', 'test')`,
      [segment],
    );
    await expect(
      getPool().query(`UPDATE transcripts SET original_text = 'tampered' WHERE segment_id = $1`, [segment]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      getPool().query(
        `INSERT INTO transcripts (segment_id, original_text, language_code, engine) VALUES ($1, 'second', 'hi', 'test')`,
        [segment],
      ),
    ).rejects.toThrow(/duplicate key/);
  });

  it('seals the reference number and master hash on fir_sessions', async () => {
    const session = await insertSession();
    const pool = getPool();
    await expect(pool.query(`UPDATE fir_sessions SET reference_number = 'X' WHERE id = $1`, [session])).rejects.toThrow(
      /immutable/,
    );
    await pool.query(`UPDATE fir_sessions SET master_audio_sha256 = $2 WHERE id = $1`, [session, 'a'.repeat(64)]);
    await expect(
      pool.query(`UPDATE fir_sessions SET master_audio_sha256 = $2 WHERE id = $1`, [session, 'b'.repeat(64)]),
    ).rejects.toThrow(/sealed/);
    await expect(pool.query(`DELETE FROM fir_sessions WHERE id = $1`, [session])).rejects.toThrow(/permission denied/);
  });
});
