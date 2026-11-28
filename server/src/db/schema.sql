-- NyayaVoice schema. Every table except `statements` is append-only:
-- triggers below block UPDATE and DELETE, so history cannot be rewritten.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('officer')),
  password_hash TEXT NOT NULL
);

-- Only `status` changes after insert; each change is also written to status_events.
CREATE TABLE IF NOT EXISTS statements (
  id TEXT PRIMARY KEY,
  reference TEXT UNIQUE NOT NULL,
  language TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('recording','processing','readback','pending_review','approved','error')),
  created_at TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0,
  complainant_phone TEXT,
  complainant_id_number TEXT
);

CREATE TABLE IF NOT EXISTS status_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  statement_id TEXT NOT NULL REFERENCES statements(id),
  status TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS consents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  statement_id TEXT NOT NULL REFERENCES statements(id),
  given INTEGER NOT NULL,
  text_shown TEXT NOT NULL,
  language TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- original_path: the exact bytes from the browser (hashed, never touched).
-- working_path: 16 kHz mono WAV copy used for speech-to-text and clip playback.
CREATE TABLE IF NOT EXISTS recordings (
  id TEXT PRIMARY KEY,
  statement_id TEXT NOT NULL REFERENCES statements(id),
  kind TEXT NOT NULL CHECK (kind IN ('original','correction')),
  question_key TEXT NOT NULL,
  original_path TEXT NOT NULL,
  original_mime TEXT NOT NULL,
  working_path TEXT,
  sha256 TEXT NOT NULL,
  duration_sec REAL,
  client_transcript TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transcripts (
  id TEXT PRIMARY KEY,
  recording_id TEXT UNIQUE NOT NULL REFERENCES recordings(id),
  language TEXT NOT NULL,
  text TEXT NOT NULL,
  segments_json TEXT NOT NULL,
  provider TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS translations (
  id TEXT PRIMARY KEY,
  transcript_id TEXT UNIQUE NOT NULL REFERENCES transcripts(id),
  english_text TEXT NOT NULL,
  provider TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fir_versions (
  id TEXT PRIMARY KEY,
  statement_id TEXT NOT NULL REFERENCES statements(id),
  version INTEGER NOT NULL,
  fields_json TEXT NOT NULL,
  author TEXT NOT NULL,          -- 'system', 'complainant_correction' or an officer id
  reason TEXT NOT NULL,
  prev_hash TEXT,                -- hash of the previous version (tamper evidence)
  hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (statement_id, version)
);

CREATE TABLE IF NOT EXISTS corrections (
  id TEXT PRIMARY KEY,
  statement_id TEXT NOT NULL REFERENCES statements(id),
  section TEXT NOT NULL,
  recording_id TEXT NOT NULL REFERENCES recordings(id),
  resulting_version_id TEXT NOT NULL REFERENCES fir_versions(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  statement_id TEXT NOT NULL REFERENCES statements(id),
  version_id TEXT NOT NULL REFERENCES fir_versions(id),
  type TEXT NOT NULL CHECK (type IN ('INCONSISTENCY','ASSUMPTION','ALLEGATION_VS_FACT','MISSING')),
  field TEXT NOT NULL,
  explanation TEXT NOT NULL,
  quote TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS officer_edits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  statement_id TEXT NOT NULL REFERENCES statements(id),
  field TEXT NOT NULL,
  item_index INTEGER,
  old_value TEXT,
  new_value TEXT NOT NULL,
  officer_id TEXT NOT NULL REFERENCES users(id),
  resulting_version_id TEXT NOT NULL REFERENCES fir_versions(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS legal_suggestions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  statement_id TEXT NOT NULL REFERENCES statements(id),
  version_id TEXT NOT NULL REFERENCES fir_versions(id),
  suggestions_json TEXT NOT NULL,
  provider TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  statement_id TEXT NOT NULL REFERENCES statements(id),
  version_id TEXT NOT NULL REFERENCES fir_versions(id),
  officer_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS access_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  statement_id TEXT,
  officer_id TEXT NOT NULL,
  action TEXT NOT NULL,
  created_at TEXT NOT NULL
);
