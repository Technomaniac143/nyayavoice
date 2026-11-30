-- Phase 2: Agora voice transport and Cloud Recording (SRS section 4).

-- Per-session channel and encryption material (SRS-T-001, SRS-T-004). The key and salt are
-- AES-GCM encrypted at rest with the server key. They are sent only to this session's kiosk
-- and to Agora's recorder.
ALTER TABLE fir_sessions
  ADD COLUMN agora_channel   text UNIQUE,
  ADD COLUMN channel_key_enc text;

-- One Cloud Recording per answer (core technique 2: one segment per answer). This is
-- operational state, not evidence: status changes as the recording progresses, so the app
-- role may UPDATE it. The evidence is the stored MP3 plus its row in audio_ledger.
CREATE TABLE agora_recordings (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id        uuid NOT NULL REFERENCES fir_sessions(id),
  question_id       text NOT NULL,
  kind              text NOT NULL CHECK (kind IN ('answer','free_story','correction')),
  correction_of     text,
  base_version_id   uuid REFERENCES fir_versions(id),
  cname             text NOT NULL,
  recorder_uid      text NOT NULL,
  resource_id       text,
  sid               text,
  file_prefix       text NOT NULL,            -- unique per recording, so the files are easy to find
  status            text NOT NULL DEFAULT 'starting'
                    CHECK (status IN ('starting','recording','stopped','ingested','failed','orphaned')),
  uploading_status  text,                     -- from stop: uploaded | stranded
  client_start_ms   integer,
  client_end_ms     integer,
  started_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  recorder_seen_at  timestamptz,              -- webhook 40 (recorder_started)
  stopped_at        timestamptz,
  ingested_at       timestamptz,
  segment_id        uuid UNIQUE REFERENCES audio_segments(id),
  assembly          jsonb,                    -- SRS-T-012: how the defined file was chosen or combined
  error             text,
  CHECK ((kind = 'correction') = (correction_of IS NOT NULL))
);
CREATE INDEX ON agora_recordings (session_id);
CREATE INDEX ON agora_recordings (status, started_at);
CREATE UNIQUE INDEX ON agora_recordings (sid) WHERE sid IS NOT NULL;

-- Verified webhook notifications, kept insert-only for audit. noticeId makes redelivery idempotent.
CREATE TABLE agora_events (
  notice_id    text PRIMARY KEY,
  event_type   integer NOT NULL,
  sid          text,
  cname        text,
  payload      jsonb NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Transport events per session: joined, proxy used, fallback to upload, left (SRS-T-011, SRS-N-014).
CREATE TABLE transport_events (
  id          bigserial PRIMARY KEY,
  session_id  uuid NOT NULL REFERENCES fir_sessions(id),
  event       text NOT NULL,
  detail      jsonb,
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp()
);
