# NyayaVoice

A multilingual, voice-first assistant for giving an FIR statement in your own language and checking it by hearing it read back. This is a hackathon prototype.

**Core principle: record exactly what the complainant said, and never insert assumptions.**

## For judges: try it in 5 minutes

The prototype runs in Demo Mode with **no API keys and no accounts**. You need only [Docker Desktop](https://www.docker.com/products/docker-desktop/), installed and running. It works on Windows, macOS (Intel and Apple Silicon) and Linux.

```bash
git clone https://github.com/Technomaniac143/nyayavoice.git
cd nyayavoice
docker compose up --build
```

The first build takes about 3–5 minutes. It's ready when the log shows `NyayaVoice API on http://localhost:4000`. Then open **Chrome**:

| | URL | Login |
| --- | --- | --- |
| Complainant kiosk | http://localhost:8080 | none |
| Officer dashboard | http://localhost:8080/officer | `officer1` / `demo1234` |

**The 30-second run:** open the officer dashboard in a second tab first, so you can watch the statement arrive.
1. Pick a case in the dark Demo banner (for example `2-tamil-chain`), tap the matching language, then tap Agree.
2. Tap **Demo: answer all questions with seed audio**. The read-back appears in under a second.
3. Tap **Demo: confirm all remaining sections and submit**. The reference number appears, and the statement shows up in the officer tab straight away.

The dashed "Demo:" buttons are presenter shortcuts. Each answer is still its own recording: it is hashed, transcribed and checked exactly as in the full flow.

**The full walkthrough (3 minutes):**
1. **Kiosk:** pick a seed case and its language as above, then agree. On each question, tap **"Use seed audio"** (or speak into the mic). Tap **Skip** where the case has no answer. Turn your sound on: the questions are read aloud.
2. **Read-back:** the statement is read back in the complainant's language. In the Tamil case, try **Change this** on the time section: the correction becomes a new version, and the original is never overwritten.
3. **Officer dashboard:** log in. The three seed cases are already there. Open one to see:
   - the structured statement next to the complainant's own words;
   - the flags (**MISSING**, **ASSUMPTION**, **INCONSISTENCY**, **ALLEGATION_VS_FACT**);
   - masked personal data, and the audio for each answer.

**If something goes wrong:**
- *`Cannot connect to the Docker daemon` or `pipe ... not found`:* Docker Desktop isn't running. Start it, wait for it to say it's running, then run the command again.
- *Port 8080 is already in use:* run `WEB_PORT=8090 docker compose up --build` instead (PowerShell: `$env:WEB_PORT=8090; docker compose up --build`), then use port 8090 in the URLs.
- *`env_file` or `required` errors:* your Docker is older than Compose v2.24. Update Docker Desktop.
- *Stop:* press Ctrl+C, or run `docker compose down`. *Start over with fresh demo data:* `docker compose down -v`.

Everything below is for developers.

The specs are in [`docs/`](docs/): the PRD, the SRS, the phases, the APIs and the core techniques. Requirement IDs (`SRS-<area>-<n>`) appear in code comments and commit messages.

## Status

- **Phase 1 (done): Demo Mode end to end.** The kiosk and officer dashboard run with **no API keys and no Agora account**. Audio is captured with MediaRecorder, and speech and the LLM are mocked behind the real interfaces.
- **Phase 2 (built; needs your Agora account and S3 bucket for the live test): Agora transport and evidence capture.** See [Phase 2](#phase-2-agora-transport-and-evidence-capture) below.
- **Phase 3 (built; needs Sarvam and Gemini keys for the live check): Hindi through real Sarvam speech and Gemini.** See [Phase 3](#phase-3-one-real-language-hindi-through-the-full-pipeline) below.

| Service | Interface | Implementations | Later |
| --- | --- | --- | --- |
| Transport (server) | `apps/api/src/services/transport/TransportService.ts` | `UploadTransport`, `AgoraTransport` (Cloud Recording) | |
| Capture (client) | `apps/web/src/capture/CaptureTransport.ts` | `MediaRecorderCapture`, `AgoraCapture` (Web SDK 4.24) | |
| Speech | `apps/api/src/services/speech/SpeechService.ts` | `MockSpeechService`, `SarvamSpeechService` (saaras verbatim, mayura, bulbul) | |
| Masking | `apps/api/src/services/masking/MaskingService.ts` | `RuleBasedMasker` (Indic digits, spoken digits, phone/Aadhaar/PAN/EPIC, name list) | plus NER (P1) |
| LLM | `apps/api/src/services/llm/LlmService.ts` | `MockLlmService`, `GeminiLlmService` | OpenAI / Anthropic adapters |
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

### Run it with Docker

Only Docker is needed: no Node, no PostgreSQL and no `.env`.

```bash
git clone https://github.com/Technomaniac143/nyayavoice.git
cd nyayavoice
docker compose up --build
```

The first build takes a few minutes. On first start, the API generates `JWT_SECRET` and `PII_ENCRYPTION_KEY` and keeps them in the `secrets` volume. To use your own, set them in `.env` (copy `.env.example`).

- **Kiosk:** http://localhost:8080
- **Officer dashboard:** http://localhost:8080/officer, logging in as `officer1` / `demo1234`.

**What runs:** the stack is three containers.
- `db`: PostgreSQL 16, in its own volume.
- `api`: the Node API and pipeline worker. On every start it runs `db:setup` (idempotent: roles, migrations, insert-only grants, officer login), seeds the three demo cases if they are missing, then serves on port 4000.
- `web`: nginx serving the built app and proxying `/api` and `/ws` to the API.

**Evidence audio:** it is kept in the `evidence` volume, so it survives rebuilds.

**Settings:**
- `WEB_PORT` changes the host port.
- `SEED_ON_START=false` skips the demo seeds.
- `docker compose down` stops everything and keeps the data. `docker compose down -v` wipes the database, the evidence volume and the generated secrets. Demo data only.
- If port 8080 is taken, run `WEB_PORT=8090 docker compose up --build` (PowerShell: `$env:WEB_PORT=8090; docker compose up --build`).
- The Phase 2/3 settings in `.env` (Agora, S3, Sarvam, Gemini) pass through to the API container. The database host, ports and storage path are overridden for Docker.

Needs Docker Compose v2.24 or later (for the optional `.env` file).

### Checks

```bash
npm test          # 84 tests: append-only grants, hash gate, masking, guardrails, pipeline, Agora flow, Sarvam + Gemini adapters (fake HTTP)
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

## Phase 3: one real language (Hindi) through the full pipeline

Set `DEMO_MODE=false`, `SPEECH=sarvam`, `LLM=gemini`, `TRANSPORT=upload` and `STORAGE=local`, and add `SARVAM_API_KEY` and `GEMINI_API_KEY`. Then run `npm run db:setup`, which applies migration `003`.

**Live check (the Phase 3 exit criterion):** `npm run live:check`. Sarvam reads seed case 1 aloud in Hindi (synthetic voice). That audio goes through the real pipeline: store, hash, verbatim STT, translate, mask, Gemini structuring and flags, unmask, and read-back TTS. The script prints each stage and saves the read-back MP3s under `apps/api/storage/live-check/<reference>/`. Use `npm run live:check -- ta` for Tamil. For a real voice, use the kiosk with the settings above.

**What each stage does:**
- **Speech-to-text:** Sarvam `saaras:v4` in **verbatim** mode, which keeps fillers and spoken numbers exactly as said. It requests segment timestamps, so each FIR field plays from the moment its quote was spoken. Answers over 30 s use Sarvam's batch job API (up to 2 h). If Sarvam fails and the browser recognised the speech, that text is used and labelled (SRS-P-007/008).
- **Translation:** `mayura:v1` in formal mode, in a separate step from transcription. The read-back is the **draft translated back** into the complainant's language, so they verify the written record rather than their own words.
- **Read-back:** `bulbul:v4-flash` MP3, stored write-once and played on the tablet through 15-minute signed links. If speech synthesis fails, the tablet's own voice reads the text.
- **LLM:** Gemini `gemini-3.5-flash-lite` through `generateContent`, with schema-constrained JSON and temperature 0. It sees masked text only. The prompt asks it to reuse the complainant's translated words, and the no-addition check rejects anything else.

**What's verified:**
- **Without keys:** 84 tests. Fake Sarvam and Gemini HTTP check every request we send: model names, verbatim mode, `od-IN` for Odia, mayura's 1,000-character split, bulbul MP3 at pace 0.9, the batch path with the PUT upload, retry rules, Gemini's schema and temperature, and `retryDelay` handling. An end-to-end Hindi run then proves: masked-only Gemini traffic, timestamps from STT timings (`00:09`), rejection of embellished wording, and read-back delivered as MP3 behind signed links.
- **With keys:** run `npm run live:check`. That has not been run yet.

**Known gaps (be honest in the pitch):**
- Real **names** are masked only if they are in the dictionary. Phone, Aadhaar and other ID numbers are always masked (P0), but name and address NER is P1, so **real names currently reach Gemini**.
- Sarvam receives the raw audio, and batch jobs upload to Sarvam's Azure storage. Sarvam's data policy is per workspace: set it to 0 days. No "no training" term was found.
- Gemini on the free tier may use prompts for product improvement. Use a billing-enabled project.
- The kiosk's spoken *instructions* still use the browser's voice. Only the read-back uses Sarvam.
