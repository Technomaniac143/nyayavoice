import { randomInt, randomUUID } from 'node:crypto';
import type { DB } from './db/db.ts';
import { now } from './db/db.ts';
import type { FirFields, Flag, LegalSuggestion, Segment, TranscribedAnswer } from './types.ts';
import type { GroundingSource } from './services/grounding.ts';
import { versionHash } from './util/hash.ts';

export type StatementStatus = 'recording' | 'processing' | 'readback' | 'pending_review' | 'approved' | 'error';

export interface StatementRow {
  id: string;
  reference: string;
  language: string;
  status: StatementStatus;
  created_at: string;
  is_demo: number;
  complainant_phone: string | null;
  complainant_id_number: string | null;
}

export interface RecordingRow {
  id: string;
  statement_id: string;
  kind: 'original' | 'correction';
  question_key: string;
  original_path: string;
  original_mime: string;
  working_path: string | null;
  sha256: string;
  duration_sec: number | null;
  client_transcript: string | null;
  created_at: string;
}

export interface VersionRow {
  id: string;
  statement_id: string;
  version: number;
  fields_json: string;
  author: string;
  reason: string;
  prev_hash: string | null;
  hash: string;
  created_at: string;
}

export function createStatement(
  db: DB,
  opts: { language: string; isDemo?: boolean; phone?: string | null; idNumber?: string | null; createdAt?: string },
): StatementRow {
  const id = randomUUID();
  let reference = '';
  do {
    reference = `NV-${new Date().getFullYear()}-${String(randomInt(0, 1_000_000)).padStart(6, '0')}`;
  } while (db.prepare('SELECT 1 FROM statements WHERE reference = ?').get(reference));
  const created = opts.createdAt ?? now();
  db.prepare(
    `INSERT INTO statements (id, reference, language, status, created_at, is_demo, complainant_phone, complainant_id_number)
     VALUES (?, ?, ?, 'recording', ?, ?, ?, ?)`,
  ).run(id, reference, opts.language, created, opts.isDemo ? 1 : 0, opts.phone ?? null, opts.idNumber ?? null);
  db.prepare('INSERT INTO status_events (statement_id, status, note, created_at) VALUES (?, ?, ?, ?)').run(id, 'recording', 'created', created);
  return getStatement(db, id)!;
}

export function getStatement(db: DB, id: string): StatementRow | undefined {
  return db.prepare('SELECT * FROM statements WHERE id = ?').get(id) as StatementRow | undefined;
}

export function setStatus(db: DB, id: string, status: StatementStatus, note: string | null = null) {
  db.prepare('UPDATE statements SET status = ? WHERE id = ?').run(status, id);
  db.prepare('INSERT INTO status_events (statement_id, status, note, created_at) VALUES (?, ?, ?, ?)').run(id, status, note, now());
}

export function addConsent(db: DB, statementId: string, given: boolean, textShown: string, language: string) {
  db.prepare('INSERT INTO consents (statement_id, given, text_shown, language, created_at) VALUES (?, ?, ?, ?, ?)').run(
    statementId,
    given ? 1 : 0,
    textShown,
    language,
    now(),
  );
}

export function addRecording(db: DB, r: Omit<RecordingRow, 'created_at'>): RecordingRow {
  db.prepare(
    `INSERT INTO recordings (id, statement_id, kind, question_key, original_path, original_mime, working_path, sha256, duration_sec, client_transcript, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(r.id, r.statement_id, r.kind, r.question_key, r.original_path, r.original_mime, r.working_path, r.sha256, r.duration_sec, r.client_transcript, now());
  return getRecording(db, r.id)!;
}

export function getRecording(db: DB, id: string): RecordingRow | undefined {
  return db.prepare('SELECT * FROM recordings WHERE id = ?').get(id) as RecordingRow | undefined;
}

export function listRecordings(db: DB, statementId: string): RecordingRow[] {
  return db.prepare('SELECT * FROM recordings WHERE statement_id = ? ORDER BY created_at, rowid').all(statementId) as unknown as RecordingRow[];
}

export function addTranscript(db: DB, recordingId: string, language: string, text: string, segments: Segment[], provider: string): string {
  const id = randomUUID();
  db.prepare('INSERT INTO transcripts (id, recording_id, language, text, segments_json, provider, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    id,
    recordingId,
    language,
    text,
    JSON.stringify(segments),
    provider,
    now(),
  );
  return id;
}

export function addTranslation(db: DB, transcriptId: string, english: string, provider: string) {
  db.prepare('INSERT INTO translations (id, transcript_id, english_text, provider, created_at) VALUES (?, ?, ?, ?, ?)').run(
    randomUUID(),
    transcriptId,
    english,
    provider,
    now(),
  );
}

export interface AnswerRow {
  recording: RecordingRow;
  transcript_id: string | null;
  transcript: string | null;
  segments: Segment[];
  stt_provider: string | null;
  translation: string | null;
  translation_provider: string | null;
}

export function listAnswers(db: DB, statementId: string, kind?: 'original' | 'correction'): AnswerRow[] {
  const rows = db
    .prepare(
      `SELECT r.id AS rid, t.id AS tid, t.text, t.segments_json, t.provider AS tp, tr.english_text, tr.provider AS trp
       FROM recordings r
       LEFT JOIN transcripts t ON t.recording_id = r.id
       LEFT JOIN translations tr ON tr.transcript_id = t.id
       WHERE r.statement_id = ? ${kind ? 'AND r.kind = ?' : ''}
       ORDER BY r.created_at, r.rowid`,
    )
    .all(...(kind ? [statementId, kind] : [statementId])) as any[];
  return rows.map((row) => ({
    recording: getRecording(db, row.rid)!,
    transcript_id: row.tid ?? null,
    transcript: row.text ?? null,
    segments: row.segments_json ? JSON.parse(row.segments_json) : [],
    stt_provider: row.tp ?? null,
    translation: row.english_text ?? null,
    translation_provider: row.trp ?? null,
  }));
}

export function toTranscribed(rows: AnswerRow[]): TranscribedAnswer[] {
  return rows
    .filter((r) => r.transcript && r.transcript.trim())
    .map((r) => ({
      recording_id: r.recording.id,
      question_key: r.recording.question_key,
      transcript: r.transcript!,
      translation: r.translation ?? '',
      segments: r.segments,
    }));
}

export function toGroundingSources(rows: AnswerRow[]): GroundingSource[] {
  return rows
    .filter((r) => r.transcript)
    .map((r) => ({ recording_id: r.recording.id, transcript: r.transcript!, segments: r.segments, duration_sec: r.recording.duration_sec }));
}

export function addVersion(db: DB, statementId: string, fields: FirFields, author: string, reason: string): VersionRow {
  const prev = latestVersion(db, statementId);
  const version = (prev?.version ?? 0) + 1;
  const fieldsJson = JSON.stringify(fields);
  const createdAt = now();
  const prevHash = prev?.hash ?? null;
  const hash = versionHash({ statementId, version, fieldsJson, author, reason, prevHash, createdAt });
  const id = randomUUID();
  db.prepare(
    'INSERT INTO fir_versions (id, statement_id, version, fields_json, author, reason, prev_hash, hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, statementId, version, fieldsJson, author, reason, prevHash, hash, createdAt);
  return db.prepare('SELECT * FROM fir_versions WHERE id = ?').get(id) as unknown as VersionRow;
}

export function latestVersion(db: DB, statementId: string): VersionRow | undefined {
  return db.prepare('SELECT * FROM fir_versions WHERE statement_id = ? ORDER BY version DESC LIMIT 1').get(statementId) as VersionRow | undefined;
}

export function listVersions(db: DB, statementId: string): VersionRow[] {
  return db.prepare('SELECT * FROM fir_versions WHERE statement_id = ? ORDER BY version').all(statementId) as unknown as VersionRow[];
}

/** Recompute every version hash and check each one points at the one before it (SRS-A-003). */
export function verifyChain(db: DB, statementId: string): { valid: boolean; brokenAt: number | null } {
  let prevHash: string | null = null;
  for (const v of listVersions(db, statementId)) {
    const expected = versionHash({
      statementId,
      version: v.version,
      fieldsJson: v.fields_json,
      author: v.author,
      reason: v.reason,
      prevHash,
      createdAt: v.created_at,
    });
    if (v.prev_hash !== prevHash || v.hash !== expected) return { valid: false, brokenAt: v.version };
    prevHash = v.hash;
  }
  return { valid: true, brokenAt: null };
}

export function addFlags(db: DB, statementId: string, versionId: string, flags: Flag[]) {
  const stmt = db.prepare('INSERT INTO flags (statement_id, version_id, type, field, explanation, quote, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const t = now();
  for (const f of flags) stmt.run(statementId, versionId, f.type, f.field, f.explanation, f.quote, t);
}

/** Flags for the newest version that has flags (officer edits do not re-run the checker). */
export function currentFlags(db: DB, statementId: string): (Flag & { version_id: string })[] {
  const row = db
    .prepare(
      `SELECT f.version_id FROM flags f JOIN fir_versions v ON v.id = f.version_id
       WHERE f.statement_id = ? ORDER BY v.version DESC LIMIT 1`,
    )
    .get(statementId) as { version_id: string } | undefined;
  if (!row) return [];
  return db.prepare('SELECT type, field, explanation, quote, version_id FROM flags WHERE version_id = ? ORDER BY id').all(row.version_id) as any[];
}

export function addSuggestions(db: DB, statementId: string, versionId: string, s: LegalSuggestion[], provider: string) {
  db.prepare('INSERT INTO legal_suggestions (statement_id, version_id, suggestions_json, provider, created_at) VALUES (?, ?, ?, ?, ?)').run(
    statementId,
    versionId,
    JSON.stringify(s),
    provider,
    now(),
  );
}

export function latestSuggestions(db: DB, statementId: string): { suggestions: LegalSuggestion[]; provider: string } | null {
  const row = db.prepare('SELECT suggestions_json, provider FROM legal_suggestions WHERE statement_id = ? ORDER BY id DESC LIMIT 1').get(statementId) as any;
  return row ? { suggestions: JSON.parse(row.suggestions_json), provider: row.provider } : null;
}

export function addCorrection(db: DB, statementId: string, section: string, recordingId: string, versionId: string) {
  db.prepare('INSERT INTO corrections (id, statement_id, section, recording_id, resulting_version_id, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    randomUUID(),
    statementId,
    section,
    recordingId,
    versionId,
    now(),
  );
}

export function listCorrections(db: DB, statementId: string) {
  return db.prepare('SELECT * FROM corrections WHERE statement_id = ? ORDER BY created_at').all(statementId) as any[];
}

export function addOfficerEdit(
  db: DB,
  e: { statementId: string; field: string; index: number | null; oldValue: string | null; newValue: string; officerId: string; versionId: string },
) {
  db.prepare(
    'INSERT INTO officer_edits (statement_id, field, item_index, old_value, new_value, officer_id, resulting_version_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(e.statementId, e.field, e.index, e.oldValue, e.newValue, e.officerId, e.versionId, now());
}

export function listOfficerEdits(db: DB, statementId: string) {
  return db
    .prepare(
      `SELECT e.*, u.display_name AS officer_name FROM officer_edits e JOIN users u ON u.id = e.officer_id
       WHERE e.statement_id = ? ORDER BY e.id`,
    )
    .all(statementId) as any[];
}

export function addApproval(db: DB, statementId: string, versionId: string, officerId: string) {
  db.prepare('INSERT INTO approvals (statement_id, version_id, officer_id, created_at) VALUES (?, ?, ?, ?)').run(statementId, versionId, officerId, now());
}

export function latestApproval(db: DB, statementId: string) {
  return db
    .prepare(
      `SELECT a.*, u.display_name AS officer_name FROM approvals a JOIN users u ON u.id = a.officer_id
       WHERE a.statement_id = ? ORDER BY a.id DESC LIMIT 1`,
    )
    .get(statementId) as any;
}

export function logAccess(db: DB, officerId: string, statementId: string | null, action: string) {
  db.prepare('INSERT INTO access_log (statement_id, officer_id, action, created_at) VALUES (?, ?, ?, ?)').run(statementId, officerId, action, now());
}

export function latestConsent(db: DB, statementId: string) {
  return db.prepare('SELECT * FROM consents WHERE statement_id = ? ORDER BY id DESC LIMIT 1').get(statementId) as any;
}
