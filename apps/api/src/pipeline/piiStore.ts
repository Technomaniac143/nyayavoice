// Server-side store for the placeholder map (SRS-M-004).
// - original values are encrypted with AES-256-GCM using PII_ENCRYPTION_KEY;
// - value_key is an HMAC of kind + normalised value, so the same value gets the same
//   placeholder without decrypting (SRS-M-002);
// - rows are insert-only.
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { config } from '../config.js';
import type { Queryable } from '../db/pool.js';
import { MaskingState, type PlaceholderEntry } from '../services/masking/MaskingService.js';

function key(): Buffer {
  const k = Buffer.from(config.piiKeyHex(), 'hex');
  if (k.length !== 32) throw new Error('PII_ENCRYPTION_KEY must be 32 bytes (64 hex characters)');
  return k;
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}

export function decrypt(blob: string): string {
  const b = Buffer.from(blob, 'base64');
  const d = createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

function valueKey(kind: string, k: string) {
  return createHmac('sha256', key()).update(`${kind}:${k}`).digest('hex');
}

export async function loadMaskingState(db: Queryable, sessionId: string): Promise<MaskingState> {
  const r = await db.query<{ placeholder: string; kind: PlaceholderEntry['kind']; original_value_enc: string }>(
    `SELECT placeholder, kind, original_value_enc FROM pii_placeholders WHERE session_id = $1 ORDER BY created_at, placeholder`,
    [sessionId],
  );
  return new MaskingState(
    r.rows.map((row) => {
      const { key: k, original, english } = JSON.parse(decrypt(row.original_value_enc));
      return { placeholder: row.placeholder, kind: row.kind, key: k, original, english };
    }),
  );
}

export async function saveNewEntries(db: Queryable, sessionId: string, before: number, state: MaskingState) {
  for (const e of state.entries.slice(before)) {
    await db.query(
      `INSERT INTO pii_placeholders (session_id, placeholder, kind, value_key, original_value_enc)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
      [sessionId, e.placeholder, e.kind, valueKey(e.kind, e.key), encrypt(JSON.stringify(e))],
    );
  }
}
