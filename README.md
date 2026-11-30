# NyayaVoice

A multilingual, voice-first assistant for giving an FIR statement in your own language and checking it by hearing it read back. This is a hackathon prototype.

**Core principle: record exactly what the complainant said, and never insert assumptions.**

The specs are in [`docs/`](docs/): the PRD, the SRS, the phases, the APIs and the core techniques. Requirement IDs (`SRS-<area>-<n>`) appear in code comments and commit messages.

## Status

- **Phase 1 (done): Demo Mode end to end.** The kiosk and officer dashboard run with **no API keys and no Agora account**. Audio is captured with MediaRecorder, and speech and the LLM are mocked behind the real interfaces.
- **Phase 2 (built; needs your Agora account and S3 bucket for the live test): Agora transport and evidence capture.** See [Phase 2](#phase-2-agora-transport-and-evidence-capture) below.

| Service | Interface | Implementations | Later |
| --- | --- | --- | --- |
| Transport (server) | `apps/api/src/services/transport/TransportService.ts` | `UploadTransport`, `AgoraTransport` (Cloud Recording) | |
| Capture (client) | `apps/web/src/capture/CaptureTransport.ts` | `MediaRecorderCapture`, `AgoraCapture` (Web SDK 4.24) | |
| Speech | `apps/api/src/services/speech/SpeechService.ts` | `MockSpeechService` (seed scripts, browser TTS) | Sarvam (Phase 3) |
| Masking | `apps/api/src/services/masking/MaskingService.ts` | `RuleBasedMasker` (Indic digits, spoken digits, phone/Aadhaar/PAN/EPIC, name list) | plus NER (P1) |
| LLM | `apps/api/src/services/llm/LlmService.ts` | `MockLlmService`, plus the real prompts in `prompts.ts` | Gemini, OpenAI or Anthropic (Phase 3) |
| Storage | `apps/api/src/services/storage/StorageService.ts` | `LocalWriteOnceStorage`, `S3WriteOnceStorage` | |
| Queue | `apps/api/src/services/queue/JobQueue.ts` | `InProcessQueue` | BullMQ once Redis is available |

## The three rules, and where they are enforced

1. **Never overwrite original audio or transcripts.**
   - `StorageService` has no update or delete method. Files are opened with the `wx` flag and set read-only.
   - The API connects as `nyaya_app`, which has **UPDATE, DELETE and TRUNCATE revoked** on all 16 audit tables at the database level (`apps/api/src/db/setup.ts`).
   - Corrections and officer edits insert new versions. Each version records the previous version's hash.
2. **Hash the audio before any processing.**
   - The first pipeline stage hashes the bytes read back from storage into `audio_ledger`.
   - The transcribe stage refuses to run without a ledger row.
   - `transcripts.segment_id` is a foreign key to `audio_ledger`, so Postgres itself rejects a transcript for an unhashed segment.
   - `pipeline_jobs` timestamps (`clock_timestamp()`) prove the ordering.
3. **The LLM never adds what the complainant didn't say** (`apps/api/src/guardrails/`):
   - output is validated against the schema;
   - every quote must be an exact substring of the masked transcript;
   - unknown placeholders are rejected;
   - a **no-addition check** rejects English wording that uses words the complainant never said. This catches "took my phone" being written up as "robbed at knifepoint" even when the quote is genuine.
   - Failing fields are **rejected, not downgraded**. The complainant's own words replace them, and an ASSUMPTION flag tells the officer what was removed.
   - MISSING information is flagged in code and never filled in.

## Run it

You need Node 20 or later and **PostgreSQL 14 or later**. Redis is not needed in Phase 1.

```bash
npm install
cp .env.example .env          # then edit: ADMIN_DATABASE_URL, DB_PORT, passwords,
                              # JWT_SECRET, PII_ENCRYPTION_KEY (64 hex chars)
npm run db:setup              # creates the DB, the owner and app roles, migrations, grants and the demo officer
npm run seed                  # pushes the 3 seed cases through the real pipeline
npm run dev                   # API on :4000, web on :5173
```

- **Kiosk:** http://localhost:5173. Use a tablet, or Chrome DevTools in portrait device mode.
  - Pick a seed case in the orange Demo banner, tap the matching language, agree, then tap **"Use seed audio"** on each question (or speak; the seed transcript is used either way).
  - Tap Skip where the case has no answer.
  - On the read-back, try **Change this** on the Tamil time section.
- **Officer:** http://localhost:5173/officer, logging in as `officer1` / `demo1234`.

### Checks

```bash
npm test          # 67 tests: append-only grants, hash gate, masking, guardrails, pipeline, Agora flow (fake Cloud Recording)
npm run smoke     # with `npm run dev` running: 63 HTTP/WebSocket checks as kiosk and officer
npm run typecheck
```

`npm test` uses a separate `<DB_NAME>_test` database and recreates it on every run.

To get a clean demo database (Demo Mode only), run `npm run db:setup -- --reset && npm run seed`. Running the smoke test adds statements to the dev database, so reset afterwards if you want only the three seeds. A reset leaves the stored audio files in `apps/api/storage/`, because nothing in the app deletes evidence. You can remove that folder by hand if you want.

## Seed cases (`apps/api/seed/cases/`)

| Case | Language | Shows |
| --- | --- | --- |
| 1-hindi-wages | Hindi | The scripted LLM output embellishes "took my phone" into "robbed at knifepoint". The guardrail rejects it and raises an **ASSUMPTION** flag. |
| 2-tamil-chain | Tamil | "10 in the morning" vs "6 in the evening" raises **INCONSISTENCY**. It has a scripted spoken correction. |
| 3-odia-documents | Odia | No time or place, so **MISSING** ×2. The Aadhaar number spoken in Odia digits is masked to `[ID_1]` before the LLM sees it. |

The seed text in Hindi, Tamil and Odia, and the kiosk prompts, were drafted for the demo and **need native-speaker review**. The seed audio files are generated tone placeholders, not speech. You can drop real recordings into `apps/api/seed/audio/` under the same file names.

## Known Phase 1 limits

- Speech and the LLM are mocked. Live-mic answers without a seed case have no transcript unless you enable browser speech recognition in the Demo banner. It is off by default because Chrome sends that audio to the browser vendor.
- `audio_timestamp` is per-answer (`00:00`). Finer offsets need STT timestamps (SRS open item 2).
- Names are masked from a fixed list (the seed names). NER is P1.
- Officer accounts are seeded; there is no user management.

## Phase 2: Agora transport and evidence capture

Set `DEMO_MODE=false`, `TRANSPORT=agora` and `STORAGE=s3`, and fill in the Phase 2 block of `.env` (see `.env.example`). Then run `npm run db:setup`, which applies migration `002`.

**How one answer is recorded:**
1. **Session start.** The server creates the channel `fir_session_<uuid>` and a fresh AES-256-GCM2 key and salt (stored encrypted). It mints a 30-minute token for that channel and the kiosk's uid only. The App Certificate never leaves the server (SRS-T-001/002/004).
2. **Join.** The kiosk calls `setArea([INDIA])` and `setEncryptionConfig('aes-256-gcm2', …)`, then joins. If the join fails, it retries through Agora's cloud proxy on TLS 443 (`startProxyServer(5)`). If that also fails, it falls back to MediaRecorder upload, and the fallback is recorded in `transport_events` (SRS-T-003/005/011).
3. **Mic tap.** The server starts a Cloud Recording for this one answer: individual v2 (`mode/raw`), audio only, subscribed to the kiosk's uid only, `decryptionMode: 8`, and `avFileType: ["hls","mp3"]`. Files go straight to S3 Mumbai (vendor 1, region 14) with server-side encryption (SRS-T-006). The kiosk shows "Listening" only once the recorder has joined, so the first words aren't lost.
4. **Done.** The kiosk unpublishes the mic and the server stops the recording (SRS-T-008).
5. **Ingest.** Once Agora confirms the upload (stop returns `uploaded`, or webhook event 31/32 arrives), the **MP3 is the single defined evidence file**. It is pinned by its S3 versionId. If Agora sliced it, the slices are concatenated in index order by a logged procedure. It is then hashed into the ledger before any AI step (SRS-T-007, SRS-T-012).
6. **Housekeeping.** A sweeper stops recordings older than the token lifetime and picks up late uploads. Audio that arrives is never discarded (SRS-T-009). The kiosk leaves the channel after its answers, or after 2 minutes idle. Read-back plays locally (SRS-T-010).

**Webhook:** in the Agora Console (Notifications, Cloud Recording), point to `https://<public-host>/api/agora/webhook`. Requests are verified with `Agora-Signature-V2`. For local development you need a tunnel. Without one, ingestion still works from the stop response and the sweeper.

**What is verified, and how:**
- **Server flow:** 8 end-to-end tests run over HTTP against Postgres with a **fake** Cloud Recording service at the documented paths. The ledger hash equals the bytes "Agora" uploaded and precedes transcription. They also cover webhook auth and redelivery, the orphan sweep, slice assembly, the code-435 retry, corrections and token isolation.
- **Real Agora Web SDK in headless Chrome, with a bogus App ID:** the SDK reached Agora's gateway (directly and through the TLS 443 proxy), was rejected ("invalid vendor key"), and the kiosk fell back to upload and completed the flow.
- **Not yet verified, because it needs your accounts:** a real recording landing in a real Mumbai bucket. The fake was built from Agora's docs (checked 2026-11-30). The object key naming, the MP3 output and the encryption with `decryptionMode: 8` must be confirmed on the first live run.

**Claims to keep out of the pitch until confirmed:** Agora documents `setArea(INDIA)` but states **no India-only routing guarantee** (SRS-T-003 stays *verify*). AI Noise Suppression (`agora-extension-ai-denoiser`, P1) is not enabled yet. Its effect on speech-to-text accuracy should be measured first.
