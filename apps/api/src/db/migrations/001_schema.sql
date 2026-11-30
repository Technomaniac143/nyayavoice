-- NyayaVoice schema, Phase 1 (SRS section 11).
-- Integrity rules (SRS 11.3):
--   * original audio and original-language transcripts are immutable;
--   * a segment's hash is written before any derived record for it exists
--     (transcripts.segment_id references audio_ledger, not audio_segments);
--   * audit tables are insert-only; UPDATE/DELETE are revoked from the app
--     role in setup.ts (SRS-A-002).
-- Timestamps that prove ordering use clock_timestamp(), not now(), because
-- now() is fixed at transaction start (SRS-N-013).

CREATE TABLE users (
  id            text PRIMARY KEY,
  role          text NOT NULL CHECK (role IN ('officer')),
  display_name  text NOT NULL,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE fir_sessions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_number    text NOT NULL UNIQUE,
  station_id          text NOT NULL,
  language_code       text NOT NULL,
  consent             boolean,                       -- SRS-C-003, PRD A5
  consent_at          timestamptz,
  status              text NOT NULL DEFAULT 'recording'
                      CHECK (status IN ('recording','processing','readback','submitted','approved')),
  transport           text NOT NULL DEFAULT 'upload' CHECK (transport IN ('agora','upload')),
  demo_case_id        text,                          -- set only in Demo Mode (SRS-D-003)
  master_audio_sha256 text CHECK (master_audio_sha256 ~ '^[0-9a-f]{64}$'),  -- SRS-P-004
  created_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  submitted_at        timestamptz,
  approved_at         timestamptz,
  approved_by         text REFERENCES users(id)
);

-- The reference number is generated once, and the master hash is sealed once set (SRS 11.3).
CREATE FUNCTION fir_sessions_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.reference_number IS DISTINCT FROM OLD.reference_number THEN
    RAISE EXCEPTION 'reference_number is immutable';
  END IF;
  IF OLD.master_audio_sha256 IS NOT NULL
     AND NEW.master_audio_sha256 IS DISTINCT FROM OLD.master_audio_sha256 THEN
    RAISE EXCEPTION 'master_audio_sha256 is sealed';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.language_code IS DISTINCT FROM OLD.language_code
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'session identity columns are immutable';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER fir_sessions_guard BEFORE UPDATE ON fir_sessions
  FOR EACH ROW EXECUTE FUNCTION fir_sessions_guard();

-- One row per stored segment (SRS-P-001, SRS-P-002). Never updated or deleted.
CREATE TABLE audio_segments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id         uuid NOT NULL REFERENCES fir_sessions(id),
  question_id        text NOT NULL,
  kind               text NOT NULL CHECK (kind IN ('answer','free_story','correction')),
  storage_uri        text NOT NULL UNIQUE,
  mime_type          text NOT NULL,
  byte_size          bigint NOT NULL,
  start_ms           integer,
  end_ms             integer,
  source             text NOT NULL CHECK (source IN ('agora','upload')),
  is_correction_of   text,             -- the section (field name) this corrects (SRS-R-001)
  client_hint_text   text,             -- browser Web Speech text, fallback only (SRS-P-007)
  created_at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((kind = 'correction') = (is_correction_of IS NOT NULL))
);
CREATE INDEX ON audio_segments (session_id, created_at);

-- The ledger: SHA-256 of the stored bytes (SRS-P-003, SRS-T-007).
CREATE TABLE audio_ledger (
  segment_id  uuid PRIMARY KEY REFERENCES audio_segments(id),
  sha256      text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  byte_size   bigint NOT NULL,
  hashed_at   timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Verbatim transcript. FK to the LEDGER, so Postgres rejects a transcript for an
-- unhashed segment (hash before AI, SRS-P-003). Never updated (SRS-P-005).
CREATE TABLE transcripts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  segment_id     uuid NOT NULL UNIQUE REFERENCES audio_ledger(segment_id),
  original_text  text NOT NULL,
  language_code  text NOT NULL,
  engine         text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- English translation, a separate step and a separate artefact (SRS-P-006).
CREATE TABLE translations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transcript_id  uuid NOT NULL UNIQUE REFERENCES transcripts(id),
  english_text   text NOT NULL,
  engine         text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Masked text for the LLM (SRS-M-001). The SRS sketch puts masked_text on transcripts and
-- translations, but those rows are insert-only, so masking writes its own row instead.
CREATE TABLE masked_segments (
  segment_id          uuid PRIMARY KEY REFERENCES transcripts(segment_id),
  masked_transcript   text NOT NULL,
  masked_translation  text NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Placeholder map: server-only, original value encrypted (SRS-M-004).
-- value_key is an HMAC of the normalised value, so the same value maps to the same
-- placeholder without decrypting (SRS-M-002).
CREATE TABLE pii_placeholders (
  session_id          uuid NOT NULL REFERENCES fir_sessions(id),
  placeholder         text NOT NULL,
  kind                text NOT NULL CHECK (kind IN ('PERSON','PHONE','ID','ADDRESS')),
  value_key           text NOT NULL,
  original_value_enc  text NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (session_id, placeholder),
  UNIQUE (session_id, kind, value_key)
);

-- Every version of the draft (SRS-A-001, SRS-R-002/003). Each stores the previous hash (SRS-A-003).
CREATE TABLE fir_versions (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id             uuid NOT NULL REFERENCES fir_sessions(id),
  version_number         integer NOT NULL CHECK (version_number >= 1),
  reason                 text NOT NULL CHECK (reason IN ('initial','correction','officer_edit')),
  fields_json            jsonb NOT NULL,     -- re-hydrated (server/officer only)
  masked_fields_json     jsonb NOT NULL,     -- what the LLM produced, after guardrails
  previous_version_hash  text,
  version_hash           text NOT NULL,
  created_by             text NOT NULL,      -- 'pipeline' or an officer id
  created_at             timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (session_id, version_number)
);

CREATE TABLE fir_fields (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id        uuid NOT NULL REFERENCES fir_versions(id),
  field_name        text NOT NULL,
  item_index        integer NOT NULL DEFAULT 0,
  verbatim_text     text NOT NULL,
  english_text      text NOT NULL,
  source_tag        text NOT NULL CHECK (source_tag IN ('complainant_verbatim','complainant_paraphrased','ai_inferred')),
  segment_id        uuid REFERENCES audio_segments(id),
  audio_timestamp   text NOT NULL DEFAULT '00:00' CHECK (audio_timestamp ~ '^[0-9]{2,3}:[0-5][0-9]$'),
  edited_by_officer boolean NOT NULL DEFAULT false,   -- SRS-O-009
  created_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (version_id, field_name, item_index)
);

-- Complainant "Correct" / "Change this" taps. Insert-only, so verified_by_complainant is
-- derived from these events rather than updated on fir_fields (SRS-C-008).
CREATE TABLE section_verifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id  uuid NOT NULL REFERENCES fir_sessions(id),
  version_id  uuid NOT NULL REFERENCES fir_versions(id),
  section     text NOT NULL,
  verdict     text NOT NULL CHECK (verdict IN ('correct','change_requested')),
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- SRS-R-001: a correction links its own segment to the section and resulting version.
CREATE TABLE corrections (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id             uuid NOT NULL REFERENCES fir_sessions(id),
  section                text NOT NULL,
  correction_segment_id  uuid NOT NULL REFERENCES audio_segments(id),
  base_version_id        uuid NOT NULL REFERENCES fir_versions(id),
  resulting_version_id   uuid NOT NULL REFERENCES fir_versions(id),
  created_at             timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- SRS-F-001
CREATE TABLE flags (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id   uuid NOT NULL REFERENCES fir_sessions(id),
  version_id   uuid NOT NULL REFERENCES fir_versions(id),
  type         text NOT NULL CHECK (type IN ('INCONSISTENCY','ASSUMPTION','ALLEGATION_VS_FACT','MISSING')),
  field        text,
  explanation  text NOT NULL,
  quote        text,
  origin       text NOT NULL CHECK (origin IN ('grounding','placeholder_check','rules','flag_pass')),
  created_at   timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Spoken read-back per section of a version (SRS-C-008, SRS-T-010).
CREATE TABLE readback_clips (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id   uuid NOT NULL REFERENCES fir_versions(id),
  section      text NOT NULL,
  spoken_text  text NOT NULL,
  tts_json     jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (version_id, section)
);

-- Officer edits (SRS-O-008).
CREATE TABLE audit_logs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id  uuid NOT NULL REFERENCES fir_sessions(id),
  field_id    uuid NOT NULL REFERENCES fir_fields(id),
  field_name  text NOT NULL,
  old_val     text,
  new_val     text NOT NULL,
  officer_id  text NOT NULL REFERENCES users(id),
  timestamp   timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- SRS-A-007
CREATE TABLE access_logs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id  uuid REFERENCES fir_sessions(id),
  officer_id  text NOT NULL REFERENCES users(id),
  action      text NOT NULL,
  timestamp   timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Job event log. Each stage writes 'started' then 'succeeded'/'failed'/'skipped'.
-- Used to prove hash-before-AI ordering (SRS-N-013).
CREATE TABLE pipeline_jobs (
  id          bigserial PRIMARY KEY,
  session_id  uuid NOT NULL REFERENCES fir_sessions(id),
  segment_id  uuid REFERENCES audio_segments(id),
  stage       text NOT NULL CHECK (stage IN ('hash','transcribe','translate','mask','structure','flag','unmask','tts')),
  status      text NOT NULL CHECK (status IN ('started','succeeded','failed','skipped')),
  attempt     integer NOT NULL DEFAULT 1,
  detail      text,
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX ON pipeline_jobs (session_id, id);

-- Masked LLM traffic, so leakage can be audited (SRS-M-006).
CREATE TABLE llm_requests (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id       uuid NOT NULL REFERENCES fir_sessions(id),
  pass             text NOT NULL CHECK (pass IN ('structure','flag')),
  provider         text NOT NULL,
  masked_request   jsonb NOT NULL,
  masked_response  jsonb,
  created_at       timestamptz NOT NULL DEFAULT clock_timestamp()
);
