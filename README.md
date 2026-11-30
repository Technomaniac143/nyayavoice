<div align="center">

# 🎙️ NyayaVoice

**Give an FIR statement in your own language, by voice, and check it by hearing it read back.**

*Record exactly what the complainant said. Never insert assumptions.*

[![Live demo](https://img.shields.io/badge/Live_demo-nyayavoice--lgkt.onrender.com-2f3a8f?style=for-the-badge&logo=render&logoColor=white)](https://nyayavoice-lgkt.onrender.com/)
[![Demo video](https://img.shields.io/badge/Demo_video-YouTube-c4302b?style=for-the-badge&logo=youtube&logoColor=white)](https://youtu.be/sHlD6amnyNQ)
[![Run with Docker](https://img.shields.io/badge/Run_locally-Docker-1d63ed?style=for-the-badge&logo=docker&logoColor=white)](#-run-it-yourself-with-docker)

![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-20232a?logo=react&logoColor=61dafb)
![Node.js](https://img.shields.io/badge/Node.js-339933?logo=nodedotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL_16-4169e1?logo=postgresql&logoColor=white)
![Sarvam AI](https://img.shields.io/badge/Speech-Sarvam_AI-ff7a00)
![Gemini](https://img.shields.io/badge/LLM-Gemini-8e75b2?logo=googlegemini&logoColor=white)
![Hackathon prototype](https://img.shields.io/badge/status-hackathon_prototype-e8a33d)

</div>

---

## 🎬 Watch the demo

<div align="center">

[![NyayaVoice demo video](https://img.youtube.com/vi/sHlD6amnyNQ/maxresdefault.jpg)](https://youtu.be/sHlD6amnyNQ)

*Click to watch on YouTube.*

</div>

## 🚀 Try it

| | Where | What you get |
| --- | --- | --- |
| 🌐 **Live link** | **https://nyayavoice-lgkt.onrender.com/** | The real pipeline: Sarvam speech and Gemini. Speak your answers into the mic. |
| 👮 **Officer dashboard** | **https://nyayavoice-lgkt.onrender.com/officer** | Log in as `officer1` / `demo1234`. |
| 🐳 **Docker on your machine** | [See below](#-run-it-yourself-with-docker) | Demo Mode: three seed cases, one-tap demo, no keys needed. |

> **The live link runs on Render's free plan.** If nobody has used it for 15 minutes, the first visit takes about a minute to wake it up. Open it in **Chrome** and allow the microphone. Usage is capped (see [Security and usage limits](#-security-and-usage-limits)), so if it says the service is busy, try again later or use Docker.

**On the live link:**
1. Choose a language (Hindi, Tamil and Odia have native prompts) and agree to recording.
2. Answer each question by tapping the mic, speaking, then tapping Done.
3. Listen to the read-back, in your language, of what was written down. Tap **Correct** or **Change this** for each part.
4. Open the officer dashboard in another tab. The statement appears with flags, masked personal data and the audio of each answer.

## ✨ What it does

- 🗣️ **Voice-first, in Indian languages.** The kiosk speaks every instruction in the complainant's language, with large text and one action per screen.
- 📝 **Structured FIR draft.** The answers become a structured draft: what happened, when, where, who, harm and witnesses. Each field keeps the complainant's own quote and plays the audio it came from.
- 🔁 **Read-back and correction.** The draft is translated back and read aloud. A correction creates a new version; nothing is ever overwritten.
- 🚩 **Flags for the officer:** **MISSING**, **ASSUMPTION**, **INCONSISTENCY** and **ALLEGATION_VS_FACT**.
- 🔒 **Privacy by design.** Phone, Aadhaar and other ID numbers are masked before the LLM sees anything.
- 🧾 **Tamper-evident evidence.** Audio is hashed before any processing, and the database itself refuses updates and deletes on audit tables.

## 🧭 How it works

```mermaid
flowchart LR
    A[🎙️ Complainant<br/>answers by voice] --> B[(Write-once<br/>audio storage)]
    B --> C[SHA-256 hash<br/>into the ledger]
    C --> D[Sarvam STT<br/>verbatim]
    D --> E[Sarvam<br/>translation]
    E --> F[🔒 Mask PII]
    F --> G[Gemini<br/>structuring + flags]
    G --> H{🛡️ Guardrails}
    H -->|rejects additions| F2[Complainant's<br/>own words + flag]
    H -->|passes| I[Unmask]
    F2 --> I
    I --> J[🔊 Read-back<br/>in their language]
    J --> K{Correct?}
    K -->|Change this| A
    K -->|Yes| L[👮 Officer<br/>dashboard]
```

## 🛡️ The three rules, and where they're enforced

<details open>
<summary><b>1. Never overwrite original audio or transcripts</b></summary>

- `StorageService` has no update or delete method. Files are opened with the `wx` flag and set read-only.
- The API connects as `nyaya_app`, which has **UPDATE, DELETE and TRUNCATE revoked** on all audit tables at the database level (`apps/api/src/db/setup.ts`).
- Corrections and officer edits insert new versions. Each version records the previous version's hash.
</details>

<details open>
<summary><b>2. Hash the audio before any processing</b></summary>

- The first pipeline stage hashes the bytes read back from storage into `audio_ledger`.
- The transcribe stage refuses to run without a ledger row.
- `transcripts.segment_id` is a foreign key to `audio_ledger`, so Postgres itself rejects a transcript for an unhashed segment.
- `pipeline_jobs` timestamps (`clock_timestamp()`) prove the ordering.
</details>

<details open>
<summary><b>3. The LLM never adds what the complainant didn't say</b> (<code>apps/api/src/guardrails/</code>)</summary>

- Output is validated against the schema.
- Every quote must be an exact substring of the masked transcript.
- Unknown placeholders are rejected.
- A **no-addition check** rejects English wording that uses words the complainant never said. It catches "took my phone" being written up as "robbed at knifepoint", even when the quote is genuine.
- Failing fields are **rejected, not downgraded**. The complainant's own words replace them, and an ASSUMPTION flag tells the officer what was removed.
- MISSING information is flagged in code and never filled in.
</details>

## 🐳 Run it yourself with Docker

You need only [Docker Desktop](https://www.docker.com/products/docker-desktop/), installed and running. No Node, no PostgreSQL, no API keys and no `.env`. It works on Windows, macOS (Intel and Apple Silicon) and Linux.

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

**⚡ The 30-second run:** open the officer dashboard in a second tab first, so you can watch the statement arrive.
1. Pick a case in the dark Demo banner (for example `2-tamil-chain`), tap the matching language, then tap Agree.
2. Tap **Demo: answer all questions with seed audio**. The read-back appears in under a second.
3. Tap **Demo: confirm all remaining sections and submit**. The reference number appears, and the statement shows up in the officer tab straight away.

The dashed "Demo:" buttons are presenter shortcuts. Each answer is still its own recording: it is hashed, transcribed and checked exactly as in the full flow.

<details>
<summary><b>The full walkthrough (3 minutes)</b></summary>

1. **Kiosk:** pick a seed case and its language as above, then agree. On each question, tap **"Use seed audio"** (or speak into the mic). Tap **Skip** where the case has no answer. Turn your sound on: the questions are read aloud.
2. **Read-back:** the statement is read back in the complainant's language. In the Tamil case, try **Change this** on the time section: the correction becomes a new version, and the original is never overwritten.
3. **Officer dashboard:** log in. The three seed cases are already there. Open one to see:
   - the structured statement next to the complainant's own words;
   - the flags;
   - masked personal data, and the audio for each answer.
</details>

<details>
<summary><b>If something goes wrong</b></summary>

- *`Cannot connect to the Docker daemon` or `pipe ... not found`:* Docker Desktop isn't running. Start it, wait until it says it's running, then run the command again.
- *Port 8080 is already in use:* run `WEB_PORT=8090 docker compose up --build` instead (PowerShell: `$env:WEB_PORT=8090; docker compose up --build`), then use port 8090 in the URLs.
- *`env_file` or `required` errors:* your Docker is older than Compose v2.24. Update Docker Desktop.
- *Stop:* press Ctrl+C, or run `docker compose down`. *Start over with fresh demo data:* `docker compose down -v`.
</details>

<details>
<summary><b>What runs, and the settings</b></summary>

The stack is three containers:
- `db`: PostgreSQL 16, in its own volume.
- `api`: the Node API and pipeline worker. On every start it runs `db:setup` (idempotent: roles, migrations, insert-only grants, officer login), seeds the three demo cases if they are missing, then serves on port 4000.
- `web`: nginx serving the built app and proxying `/api` and `/ws` to the API.

On first start, the API generates `JWT_SECRET` and `PII_ENCRYPTION_KEY` and keeps them in the `secrets` volume. Evidence audio is kept in the `evidence` volume. To use your own settings, copy `.env.example` to `.env`.

- `WEB_PORT` changes the host port. `SEED_ON_START=false` skips the demo seeds.
- `docker compose down` keeps the data. `docker compose down -v` wipes the database, the evidence and the generated secrets.
- The Sarvam, Gemini, Agora and S3 settings in `.env` pass through to the API container.
</details>

## 🔐 Security and usage limits

The live link uses real, paid services, so the server protects them:

- **Keys stay on the server.** The Sarvam and Gemini keys are Render environment variables. They are never sent to the browser, and nothing in the built app contains them.
- **Only masked text reaches Gemini.** Phone, Aadhaar, PAN and voter-ID numbers are replaced with placeholders first.
- **Usage limits** (every one is an environment variable; `0` turns it off):

| Limit | Default | Variable |
| --- | --- | --- |
| New sessions per visitor (IP) per hour | 10 | `LIMIT_SESSIONS_PER_IP_HOUR` |
| New sessions per day, for everyone (counted in the database, so a restart doesn't reset it) | 60 | `LIMIT_SESSIONS_PER_DAY` |
| Audio answers and corrections per session | 20 | `LIMIT_SEGMENTS_PER_SESSION` |
| Largest audio answer | 10 MB | `LIMIT_UPLOAD_MB` |
| Officer login attempts per IP per 15 minutes | 10 | `LIMIT_LOGINS_PER_IP_15MIN` |
| API requests per IP per minute | 300 | `LIMIT_API_PER_IP_MINUTE` |

The two session limits apply only when a paid service is on, so Demo Mode is never throttled. When a limit is reached, the kiosk tells the complainant calmly, in their language, that the service isn't available right now. `TRUST_PROXY` sets how many proxy hops sit in front of the API, so the limits see the real visitor IP and can't be bypassed with a forged `X-Forwarded-For` header. Every response also carries basic security headers, and only this site may use the microphone.

## 🏗️ Architecture

Each external service sits behind its own interface, so the real versions swap in by configuration.

| Service | Interface | Implementations | Later |
| --- | --- | --- | --- |
| Transport (server) | `apps/api/src/services/transport/TransportService.ts` | `UploadTransport`, `AgoraTransport` (Cloud Recording) | |
| Capture (client) | `apps/web/src/capture/CaptureTransport.ts` | `MediaRecorderCapture`, `AgoraCapture` (Web SDK 4.24) | |
| Speech | `apps/api/src/services/speech/SpeechService.ts` | `MockSpeechService`, `SarvamSpeechService` (saaras verbatim, mayura, bulbul) | |
| Masking | `apps/api/src/services/masking/MaskingService.ts` | `RuleBasedMasker` (Indic digits, spoken digits, phone/Aadhaar/PAN/EPIC, name list) | plus NER (P1) |
| LLM | `apps/api/src/services/llm/LlmService.ts` | `MockLlmService`, `GeminiLlmService` | OpenAI / Anthropic adapters |
| Storage | `apps/api/src/services/storage/StorageService.ts` | `LocalWriteOnceStorage`, `S3WriteOnceStorage` | |
| Queue | `apps/api/src/services/queue/JobQueue.ts` | `InProcessQueue` | BullMQ once Redis is available |

**Status:**
- ✅ **Phase 1: Demo Mode end to end.** The kiosk and officer dashboard run with no API keys. Speech and the LLM are mocked behind the real interfaces.
- 🟡 **Phase 2: Agora transport and S3 evidence capture.** Built and tested against a fake Cloud Recording service; needs an Agora account and an S3 bucket for a live run.
- ✅ **Phase 3: real speech (Sarvam) and LLM (Gemini).** Live-checked with real keys, and running on the live link.

The specs are in [`docs/`](docs/): the PRD, the SRS, the phases, the APIs and the core techniques. Requirement IDs (`SRS-<area>-<n>`) appear in code comments and commit messages.

## 🧑‍💻 For developers

<details>
<summary><b>Run without Docker</b></summary>

You need Node 20 or later and **PostgreSQL 14 or later**.

```bash
npm install
cp .env.example .env          # then edit: ADMIN_DATABASE_URL, DB_PORT, passwords,
                              # JWT_SECRET, PII_ENCRYPTION_KEY (64 hex chars)
npm run db:setup              # creates the DB, the owner and app roles, migrations, grants and the demo officer
npm run seed                  # pushes the 3 seed cases through the real pipeline
npm run dev                   # API on :4000, web on :5173
```

- **Kiosk:** http://localhost:5173. Use a tablet, or Chrome DevTools in portrait device mode.
- **Officer:** http://localhost:5173/officer, logging in as `officer1` / `demo1234`.
</details>

<details>
<summary><b>Checks</b></summary>

```bash
npm test          # 84 tests: append-only grants, hash gate, masking, guardrails, pipeline, Agora flow, Sarvam + Gemini adapters (fake HTTP)
npm run smoke     # with `npm run dev` running: 63 HTTP/WebSocket checks as kiosk and officer
npm run typecheck
```

`npm test` needs a local PostgreSQL, and uses a separate `<DB_NAME>_test` database that it recreates on every run.

To get a clean demo database (Demo Mode only), run `npm run db:setup -- --reset && npm run seed`. A reset leaves the stored audio files in `apps/api/storage/`, because nothing in the app deletes evidence. You can remove that folder by hand.
</details>

<details>
<summary><b>Deploying (Render or any single-port host)</b></summary>

The last stage of the `Dockerfile`, `render`, is one service that is both the API and the web app: the API serves the built bundle when `WEB_DIST_DIR` is set. `docker compose` builds its own named `api` and `web` stages and is unaffected.

On a managed PostgreSQL such as Render's, set `ADMIN_DATABASE_URL` to the provided connection string. Its user can create roles but isn't a superuser, and `db:setup` handles that. Set `API_PORT` to the port the host expects, `TRUST_PROXY` to the number of proxy hops, and either `DEMO_MODE=true` or your Sarvam and Gemini keys.
</details>

<details>
<summary><b>Seed cases</b> (<code>apps/api/seed/cases/</code>)</summary>

| Case | Language | Shows |
| --- | --- | --- |
| 1-hindi-wages | Hindi | The scripted LLM output embellishes "took my phone" into "robbed at knifepoint". The guardrail rejects it and raises an **ASSUMPTION** flag. |
| 2-tamil-chain | Tamil | "10 in the morning" vs "6 in the evening" raises **INCONSISTENCY**. It has a scripted spoken correction. |
| 3-odia-documents | Odia | No time or place, so **MISSING** ×2. The Aadhaar number spoken in Odia digits is masked to `[ID_1]` before the LLM sees it. |

The seed text in Hindi, Tamil and Odia, and the kiosk prompts, were drafted for the demo and **need native-speaker review**. The seed audio files are generated tone placeholders, not speech. You can drop real recordings into `apps/api/seed/audio/` under the same file names.
</details>

<details>
<summary><b>Phase 2: Agora transport and evidence capture</b></summary>

Set `DEMO_MODE=false`, `TRANSPORT=agora` and `STORAGE=s3`, and fill in the Phase 2 block of `.env` (see `.env.example`). Then run `npm run db:setup`, which applies migration `002`.

**How one answer is recorded:**
1. **Session start.** The server creates the channel `fir_session_<uuid>` and a fresh AES-256-GCM2 key and salt (stored encrypted). It mints a 30-minute token for that channel and the kiosk's uid only. The App Certificate never leaves the server (SRS-T-001/002/004).
2. **Join.** The kiosk calls `setArea([INDIA])` and `setEncryptionConfig('aes-256-gcm2', …)`, then joins. If the join fails, it retries through Agora's cloud proxy on TLS 443 (`startProxyServer(5)`). If that also fails, it falls back to MediaRecorder upload, and the fallback is recorded in `transport_events` (SRS-T-003/005/011).
3. **Mic tap.** The server starts a Cloud Recording for this one answer: individual v2 (`mode/raw`), audio only, subscribed to the kiosk's uid only, `decryptionMode: 8`, and `avFileType: ["hls","mp3"]`. Files go straight to S3 Mumbai (vendor 1, region 14) with server-side encryption (SRS-T-006). The kiosk shows "Listening" only once the recorder has joined, so the first words aren't lost.
4. **Done.** The kiosk unpublishes the mic and the server stops the recording (SRS-T-008).
5. **Ingest.** Once Agora confirms the upload (stop returns `uploaded`, or webhook event 31/32 arrives), the **MP3 is the single defined evidence file**. It is pinned by its S3 versionId. If Agora sliced it, the slices are concatenated in index order by a logged procedure. It is then hashed into the ledger before any AI step (SRS-T-007, SRS-T-012).
6. **Housekeeping.** A sweeper stops recordings older than the token lifetime and picks up late uploads. Audio that arrives is never discarded (SRS-T-009). The kiosk leaves the channel after its answers, or after 2 minutes idle. Read-back plays locally (SRS-T-010).

**Webhook:** in the Agora Console (Notifications, Cloud Recording), point to `https://<public-host>/api/agora/webhook`. Requests are verified with `Agora-Signature-V2`. Without a public URL, ingestion still works from the stop response and the sweeper.

**What is verified, and how:**
- **Server flow:** 8 end-to-end tests run over HTTP against Postgres with a **fake** Cloud Recording service at the documented paths. The ledger hash equals the bytes "Agora" uploaded and precedes transcription. They also cover webhook auth and redelivery, the orphan sweep, slice assembly, the code-435 retry, corrections and token isolation.
- **Real Agora Web SDK in headless Chrome, with a bogus App ID:** the SDK reached Agora's gateway (directly and through the TLS 443 proxy), was rejected ("invalid vendor key"), and the kiosk fell back to upload and completed the flow.
- **Not yet verified, because it needs accounts:** a real recording landing in a real Mumbai bucket. The object key naming, the MP3 output and the encryption with `decryptionMode: 8` must be confirmed on the first live run.

**Claims to keep out of the pitch until confirmed:** Agora documents `setArea(INDIA)` but states **no India-only routing guarantee** (SRS-T-003 stays *verify*). AI Noise Suppression (`agora-extension-ai-denoiser`, P1) is not enabled yet.
</details>

<details>
<summary><b>Phase 3: real speech (Sarvam) and LLM (Gemini)</b></summary>

Set `DEMO_MODE=false`, `SPEECH=sarvam`, `LLM=gemini`, `TRANSPORT=upload` and `STORAGE=local`, and add `SARVAM_API_KEY` and `GEMINI_API_KEY`. Then run `npm run db:setup`, which applies migration `003`.

**Live check:** `npm run live:check`. Sarvam reads seed case 1 aloud in Hindi (synthetic voice). That audio goes through the real pipeline: store, hash, verbatim STT, translate, mask, Gemini structuring and flags, unmask, and read-back TTS. The script prints each stage and saves the read-back MP3s under `apps/api/storage/live-check/<reference>/`. Use `npm run live:check -- ta` for Tamil.

**What each stage does:**
- **Speech-to-text:** Sarvam `saaras:v4` in **verbatim** mode, which keeps fillers and spoken numbers exactly as said. It requests segment timestamps, so each FIR field plays from the moment its quote was spoken. Answers over 30 s use Sarvam's batch job API. If Sarvam fails and the browser recognised the speech, that text is used and labelled (SRS-P-007/008).
- **Translation:** `mayura:v1` in formal mode, in a separate step from transcription. The read-back is the **draft translated back** into the complainant's language, so they verify the written record rather than their own words.
- **Read-back:** `bulbul:v4-flash` MP3, stored write-once and played on the tablet through 15-minute signed links. If speech synthesis fails, the tablet's own voice reads the text.
- **LLM:** Gemini `gemini-3.5-flash-lite`, with schema-constrained JSON and temperature 0. It sees masked text only. The prompt asks it to reuse the complainant's translated words, and the no-addition check rejects anything else.

**What's verified:**
- **Without keys:** 84 tests with fake Sarvam and Gemini HTTP servers that check every request we send.
- **With real keys (2026-11-30):** the Hindi live check passed end to end. Transcription was near-verbatim, names were masked before Gemini, the guardrails rejected a paraphrase, and all six read-back MP3s were produced. The same flow then ran on the live Render deployment.
</details>

## ⚠️ Known gaps

We'd rather say these plainly:

- **Translation can change meaning.** In the live check, "साइट के ऑफिस के बाहर" (*outside the site office*) was translated as "at the outskirts of the site". The guardrails compare the draft with the English translation, so they can't catch an error in the translation itself.
- **Names are masked only if they're in the dictionary.** Phone and ID numbers are always masked, but name and address NER is P1, so **real names can reach Gemini**.
- **Sarvam receives the raw audio.** Its data policy is per workspace and should be set to 0 days retention. No "no training" term was found.
- **Gemini's free tier may use prompts** for product improvement, so use a billing-enabled project.
- **The kiosk's spoken instructions use the browser's voice.** Only the read-back uses Sarvam.
- **The live link is on Render's free plan:** audio files are lost when it restarts or sleeps (statements stay), and its database expires on 2026-12-30.
- **The Indian-language prompts and seed text need native-speaker review.**

---

<div align="center">

Built for a hackathon. Every line of the pipeline is designed around one rule: **the complainant's words, and nothing else.**

[Live demo](https://nyayavoice-lgkt.onrender.com/) · [Demo video](https://youtu.be/sHlD6amnyNQ) · [Specs](docs/)

</div>
