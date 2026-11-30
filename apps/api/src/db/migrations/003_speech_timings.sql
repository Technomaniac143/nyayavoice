-- Phase 3: real speech-to-text.
-- Timestamps come with the transcript, so they are written in the same insert. The row stays
-- insert-only (SRS-P-005). They let each FIR field play from the moment its words were spoken
-- (SRS-L-003 audio_timestamp, SRS-O-005), not from the start of the answer.
ALTER TABLE transcripts ADD COLUMN timings jsonb;  -- [{ "text": "...", "start": 1.2, "end": 3.4 }, ...] in seconds

-- How each transcript was produced: sync REST (≤30 s) or a batch job, plus the provider request id.
ALTER TABLE transcripts ADD COLUMN provider_ref text;
