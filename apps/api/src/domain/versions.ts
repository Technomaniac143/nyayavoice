// Writing FIR draft versions. Versions are never updated: every correction or officer edit
// inserts a new version that records the previous version's hash (SRS-R-002/003,
// SRS-A-001, SRS-A-003).
import { createHash } from 'node:crypto';
import { LIST_FIELDS, SECTION_ORDER, type FieldName, type FirFieldValue, type StructuredDraft } from '@nyaya/shared';
import type { Queryable } from '../db/pool.js';
import type { GuardFlag } from '../guardrails/grounding.js';

export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

export function sha256Hex(data: string | Uint8Array) {
  return createHash('sha256').update(data).digest('hex');
}

export function entriesOf(draft: StructuredDraft, field: FieldName): FirFieldValue[] {
  const v = draft[field];
  if ((LIST_FIELDS as readonly string[]).includes(field)) return (v as FirFieldValue[] | undefined) ?? [];
  return v ? [v as FirFieldValue] : [];
}

export interface FieldRow {
  field_name: FieldName;
  item_index: number;
  verbatim_text: string;
  english_text: string;
  source_tag: string;
  segment_id: string | null;
  audio_timestamp: string;
  edited_by_officer: boolean;
}

export function rowsFromDraft(draft: StructuredDraft): FieldRow[] {
  return SECTION_ORDER.flatMap((f) =>
    entriesOf(draft, f).map((e, i) => ({
      field_name: f,
      item_index: i,
      verbatim_text: e.original_language_quote,
      english_text: e.value,
      source_tag: e.source,
      segment_id: e.segment_id,
      audio_timestamp: e.audio_timestamp,
      edited_by_officer: false,
    })),
  );
}

export function draftFromRows(rows: FieldRow[]): StructuredDraft {
  const d: Record<string, unknown> = {};
  for (const f of LIST_FIELDS) d[f] = [];
  for (const r of [...rows].sort((a, b) => a.item_index - b.item_index)) {
    const v: FirFieldValue = {
      value: r.english_text,
      original_language_quote: r.verbatim_text,
      source: r.source_tag as FirFieldValue['source'],
      segment_id: r.segment_id ?? '',
      audio_timestamp: r.audio_timestamp,
    };
    if ((LIST_FIELDS as readonly string[]).includes(r.field_name)) (d[r.field_name] as FirFieldValue[]).push(v);
    else d[r.field_name] = v;
  }
  return d as StructuredDraft;
}

export interface WriteVersionInput {
  sessionId: string;
  reason: 'initial' | 'correction' | 'officer_edit';
  createdBy: string;
  rows: FieldRow[];
  maskedDraft: StructuredDraft;
  flags: GuardFlag[];
}

/** Inserts a version, its field rows and its flags. Call inside a transaction. */
export async function writeVersion(db: Queryable, input: WriteVersionInput) {
  const prev = await db.query<{ version_number: number; version_hash: string }>(
    `SELECT version_number, version_hash FROM fir_versions WHERE session_id = $1 ORDER BY version_number DESC LIMIT 1`,
    [input.sessionId],
  );
  const prevRow = prev.rows[0];
  const versionNumber = (prevRow?.version_number ?? 0) + 1;
  const fields = draftFromRows(input.rows);
  const versionHash = sha256Hex(`${prevRow?.version_hash ?? ''}\n${stableStringify({ fields, rows: input.rows })}`);
  const v = await db.query<{ id: string }>(
    `INSERT INTO fir_versions (session_id, version_number, reason, fields_json, masked_fields_json,
       previous_version_hash, version_hash, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [
      input.sessionId,
      versionNumber,
      input.reason,
      JSON.stringify(fields),
      JSON.stringify(input.maskedDraft),
      prevRow?.version_hash ?? null,
      versionHash,
      input.createdBy,
    ],
  );
  const versionId = v.rows[0].id;
  const fieldIds: Record<string, string> = {};
  for (const r of input.rows) {
    const f = await db.query<{ id: string }>(
      `INSERT INTO fir_fields (version_id, field_name, item_index, verbatim_text, english_text, source_tag,
         segment_id, audio_timestamp, edited_by_officer)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [versionId, r.field_name, r.item_index, r.verbatim_text, r.english_text, r.source_tag, r.segment_id || null,
        r.audio_timestamp, r.edited_by_officer],
    );
    fieldIds[`${r.field_name}:${r.item_index}`] = f.rows[0].id;
  }
  for (const fl of input.flags) {
    await db.query(
      `INSERT INTO flags (session_id, version_id, type, field, explanation, quote, origin) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [input.sessionId, versionId, fl.type, fl.field, fl.explanation, fl.quote, fl.origin],
    );
  }
  return { versionId, versionNumber, versionHash, fieldIds };
}

export async function latestVersion(db: Queryable, sessionId: string) {
  const r = await db.query<{
    id: string;
    version_number: number;
    masked_fields_json: StructuredDraft;
    fields_json: StructuredDraft;
  }>(
    `SELECT id, version_number, masked_fields_json, fields_json FROM fir_versions
     WHERE session_id = $1 ORDER BY version_number DESC LIMIT 1`,
    [sessionId],
  );
  return r.rows[0];
}

/** Master hash over the ordered segment hashes (SRS-P-004). */
export async function computeMasterHash(db: Queryable, sessionId: string) {
  const r = await db.query<{ sha256: string }>(
    `SELECT l.sha256 FROM audio_segments s JOIN audio_ledger l ON l.segment_id = s.id
     WHERE s.session_id = $1 ORDER BY s.created_at, s.id`,
    [sessionId],
  );
  const missing = await db.query(
    `SELECT 1 FROM audio_segments s LEFT JOIN audio_ledger l ON l.segment_id = s.id
     WHERE s.session_id = $1 AND l.segment_id IS NULL LIMIT 1`,
    [sessionId],
  );
  if (missing.rowCount) throw new Error('Cannot seal: a segment has no ledger hash yet');
  return sha256Hex(r.rows.map((x) => x.sha256).join('\n'));
}
