# NyayaVoice: Product Requirements Document

Version 0.2 (draft) · 30 November 2026 · Status: for team review · Supersedes v0.1 (adds Agora voice transport, evidence capture and data-leakage controls)

## 1. Summary

NyayaVoice is a multilingual, voice-first assistant. It lets a complainant give an FIR (First Information Report) statement in their own language and then verify it by listening to it read back. Its core principle is to **record exactly what the complainant said and never insert assumptions**.

The product has two surfaces:

- a kiosk or tablet experience for the complainant that needs no reading or typing;
- a desktop dashboard where a police officer reviews, edits and approves the final FIR.

Every statement keeps its original audio, a verbatim transcript, an English translation and an append-only history of changes. This means the written record can always be traced back to what was actually said.

**What changed in v0.2:**

- Agora is the voice transport and recording layer. Each FIR session gets an isolated audio channel. Agora Cloud Recording writes the raw audio straight to our own storage in India.
- AI processing runs as a separate, stateless, queue-driven pipeline. We do not keep a real-time conversational agent running for the whole session.
- The audio is hashed before any AI model sees it.
- Personal identifiers are masked before text is sent to an external LLM.

This document describes the product to be built for the hackathon prototype. That includes a Demo Mode that runs with no API keys and no Agora account. It also notes what would be needed before any real-world use.

## 2. Problem and background

### 2.1 The problem

Written FIR records can be inaccurate when the officer taking the complaint and the complainant share no language. Regional dialects, legal terminology, mental health conditions and disabilities all affect what ends up in the record. The difficulty is not only transcription. It is to accurately capture, record and verify exactly what the complainant said, without inserted assumptions.

### 2.2 Who is affected, where and how often

- **Who:** migrant workers, speakers of regional languages, the elderly and persons with disabilities.
- **Where:** police stations in urban, semi-urban and linguistically diverse regions of India where the complainant and officer have no common language. These stations often have weak or firewalled networks.
- **How often:** every time a complaint is filed in that situation. Information is lost whenever a statement given in a native language is turned into a written record in another.
- **Read-back gap:** the FIR is meant to be read to the complainant. If that happens in a language they do not understand, it is a formality, not a verification.

### 2.3 Court context (to be verified before citing)

The team's research notes list the following. None should appear in a submission as fact until the original order has been read.

| Court / case | What the notes say | Status |
| --- | --- | --- |
| Delhi High Court (2019, Vishalakshi Goel plea) | FIR should be in the simplest language possible and in the words of the person filing it | To verify |
| Bombay High Court (Antop Hill police station) | Affidavit sought on why an FIR was lodged in English, not Marathi | To verify |
| Bombay High Court (2017 rape complaint quashed) | Petition asked for statements in the complainant's preferred language; complainant described as "confused" | To verify |
| Bombay High Court (detention order) | Quashed because English and Marathi versions gave different grounds | To verify |
| Madras High Court, Anna University case (2024) | FIR language called victim-blaming; Rs 25 lakh interim compensation; all-women SIT. Notes say "deplorable"; the earlier brief and current deck say "reprehensible" | **Wording conflict: check the order and fix the deck** |
| Delhi High Court, Tenzin Youten v. State of NCT Delhi | Exception taken to the expression "Haath Mara"; recurrent misuse criticised. Only headline detail seen | To verify |
| Allahabad High Court (Justice Rahul Chaturvedi) | Judge criticised the language in a woman's detailed FIR; the case is contested | Do not use without careful review |

## 3. Goals, non-goals and success measures

### 3.1 Goals

1. Let a complainant give a complete statement in their own language without reading or typing.
2. Preserve the original audio, the verbatim transcript and the English translation side by side, never overwriting the original.
3. Structure the statement into FIR fields where every field shows where it came from (quote, source type, audio timestamp).
4. Make read-back a real verification: the complainant hears each section and can confirm or correct it by voice.
5. Prevent invented facts, intent, legal conclusions and emotional framing from entering the statement.
6. Give officers a review surface with flags, original audio per field, and a complete edit log.
7. Keep a tamper-evident record. The SHA-256 hash of the original audio is computed before any AI processing and printed on the FIR.
8. **(new)** Keep audio and statement data inside India and inside our own storage, and keep personal identifiers away from external LLMs.
9. **(new)** Keep the cost per FIR low and predictable. We pay for audio transport and active processing only, never for idle agent time.

### 3.2 Non-goals (this version)

- Replacing the officer or deciding what is legally actionable. Legal sections are suggestions for the officer only.
- Integration with any official police system (CCTNS or similar).
- Real complainant data in production. The prototype uses seeded sample cases and test recordings.
- Languages beyond the nine listed.
- Automatic legal advice to the complainant.
- A full-duplex conversational AI agent. Agora's Conversational AI Engine is deliberately not used (see section 9.2).

### 3.3 Success measures (proposed targets, to be agreed)

| Measure | Proposed target |
| --- | --- |
| Grounding rate: structured fields whose original quote is an exact match to the transcript | 100% (anything else is downgraded or rejected) |
| Assumption traps: test sentences where the output adds unspoken content | 0 of the test set |
| Hash-before-AI: segments whose SHA-256 is written to the ledger before any STT or LLM job starts | 100% |
| PII leakage: test statements where an unmasked phone, ID number or name reaches the external LLM | 0 of the test set |
| Complainant completes the flow with no reading or typing | Yes, in usability trials with non-readers |
| Correction loop: "Change this" re-processes only the chosen section | 100% of tested cases |
| Officer edits logged with old value, new value, officer ID and timestamp | 100% |
| Orphaned sessions: Agora channels or recordings left running after a session ends | 0 in the test run |
| Demo Mode runs end to end with no API keys and no Agora account | Yes |
| Speech-to-text accuracy on test clips, per language | Measured and reported; threshold set after the first test round |
| Cost per FIR | Measured after the first test round; reported per minute of speech |

## 4. Users

### 4.1 Complainant

The complainant may be a migrant worker, elderly, low-literacy, or have a disability. They use a kiosk or tablet at a police station, in portrait orientation. They need big buttons, icons and audio for every instruction. They may be distressed, so the tone must be calm and non-intimidating.

### 4.2 Police officer

The officer reviews the structured statement on a desktop dashboard. They compare the original-language transcript with the English translation and the FIR draft, and play the audio behind any field. They edit where needed and approve the final FIR.

### 4.3 Out of scope as users (this version)

Supervisors, administrators, legal aid workers and the courts are out of scope. Role handling is limited to the two roles above. A station identifier is stored with each session so that multi-station use is possible later.

## 5. Functional requirements

Priority: **P0** must have for the prototype, **P1** should have, **P2** later.

### 5.1 Complainant flow (five screens, one action per screen)

| ID | Requirement | Priority |
| --- | --- | --- |
| C1 | Welcome and language selection: nine large tiles, each showing the language name in its own script (Tamil, Hindi, Telugu, Bengali, Odia, Marathi, Kannada, English, Malayalam). Each tile plays an audio greeting. | P0 |
| C2 | Optional consent screen read aloud: "Your voice will be recorded to make sure your complaint is written exactly as you say it." | P0 |
| C3 | Guided speaking: short spoken questions, one at a time, in the chosen language: what happened, when, where, who was involved, was anyone hurt or anything taken, were there witnesses. One very large microphone button. The complainant taps to start and taps Done to finish each answer. | P0 |
| C4 | The complainant can skip any question, or tell the story freely instead. | P0 |
| C5 | Processing screen with a calm animation and audio: "Please wait, we are writing down your complaint." | P0 |
| C6 | Read-back, section by section, aloud in the chosen language. After each section, two big buttons: Correct, and Change this. | P0 |
| C7 | "Change this" records a spoken correction, re-processes only that section, and reads it back again. | P0 |
| C8 | Confirmation: "Your statement has been sent to an officer for review." A large, clear reference number, also read aloud. | P0 |
| C9 | Every instruction on a complainant screen is also played as audio. | P0 |
| C10 | Tablet portrait layout, minimum 24 px text, microphone button at least 120 px, high contrast. | P0 |
| C11 | **(new)** If the network drops mid-answer, the app tells the complainant calmly, by audio and visually, and lets them repeat that answer. Audio already recorded is kept. | P1 |

### 5.2 Voice transport and evidence capture (new)

| ID | Requirement | Priority |
| --- | --- | --- |
| T1 | Each FIR session uses its own Agora voice channel, named `fir_session_<uuid>`, with only the complainant's device publishing audio. | P0 (full mode) |
| T2 | The backend mints a short-lived Agora token for each session (15–30 minutes). It never ships the App Certificate to the client. | P0 (full mode) |
| T3 | Agora AI Noise Suppression is enabled. Cloud Proxy is set to automatic so the channel still connects behind strict station firewalls. | P1 |
| T4 | The SDK is restricted to Agora's India area, so traffic should not route outside India. The exact guarantee must be confirmed in Agora's documentation before it is claimed. | P0 (full mode) |
| T5 | Agora's built-in channel encryption is enabled with a per-session key generated by the backend. | P0 (full mode) |
| T6 | Agora Cloud Recording (individual, audio-only) writes each answer straight to our storage bucket in India. | P0 (full mode) |
| T7 | When a segment is stored, a worker computes the SHA-256 hash of the stored file and writes it to the append-only ledger. **No transcription or LLM job may start for that segment until its hash is recorded.** | P0 |
| T8 | When the complainant taps Done, or the session ends, the client leaves the channel and the backend stops the recording, so that no channel or recording is left running. A server-side sweeper stops anything older than the token lifetime. | P0 (full mode) |
| T9 | Read-back audio is played locally on the tablet rather than pushed into the Agora channel. | P1 |
| T10 | If Agora is unavailable or not configured, the app records with the browser MediaRecorder and uploads directly. The rest of the pipeline is unchanged. | P0 |

### 5.3 Processing pipeline (backend)

| ID | Requirement | Priority |
| --- | --- | --- |
| P1 | Store the original file for every recording, in segments with start and end times. Never discard or overwrite it. | P0 |
| P2 | Transcribe in the original language and keep the verbatim transcript. | P0 |
| P3 | Translate to English as a separate step; store both versions side by side; never overwrite the original. | P0 |
| P4 | An LLM structures the content into the field set in section 6, each field carrying its source and audio timestamp. | P0 |
| P5 | Verification checks return flags: INCONSISTENCY, ASSUMPTION, ALLEGATION\_VS\_FACT, MISSING (see section 7). | P0 |
| P6 | The LLM prompt strictly forbids adding facts, intent, legal conclusions or emotional framing that were not spoken. Neutral, dignified language only. The accused is never characterised beyond what was said. | P0 |
| P7 | Speech-to-text, translation and text-to-speech use Sarvam AI APIs, with keys in environment variables. If no key is set, the system falls back to the browser Web Speech API. | P0 |
| P8 | The LLM sits behind a single service file so Gemini, OpenAI or Anthropic can be swapped. | P0 |
| P9 | Code-level grounding check: each `original_language_quote` must be an exact substring of the verbatim transcript, or the field is downgraded to `ai_inferred` or rejected. | P0 (raised from P1) |
| P10 | Re-processing a correction touches only the affected section and writes a new version. | P0 |
| P11 | **(new)** Processing runs as queued jobs (hash → transcribe → translate → mask → structure → flag → unmask → TTS). The HTTP request that ends a segment returns immediately. The client is notified when the read-back is ready. | P0 |
| P12 | **(new)** Before any text is sent to an external LLM, phone numbers, Aadhaar and other ID numbers, names and exact addresses are replaced with stable placeholders (`[PERSON_1]`, `[PHONE_1]`). Placeholders are re-hydrated on our server when the draft is rendered. The placeholder map never leaves our server. | P0 |
| P13 | **(new)** Jobs are idempotent: re-running a job for the same segment does not create duplicate records. | P1 |

### 5.4 Officer dashboard

| ID | Requirement | Priority |
| --- | --- | --- |
| O1 | List of pending statements showing language, time received and flag count. Phone and ID numbers are masked in this view. | P0 |
| O2 | Detail view in three columns: original-language transcript, English translation, structured FIR draft. | P0 |
| O3 | Clicking any FIR field plays the exact audio clip it came from, using its segment and audio timestamp. | P0 |
| O4 | Flags appear as coloured chips: red for inconsistency, amber for assumption, blue for missing information, grey for allegation. | P0 |
| O5 | A separate "AI suggestions" panel, visually distinct from the statement, may suggest possible BNS/BNSS sections for the officer's consideration only. These never appear inside the complainant's statement. | P1 |
| O6 | Officers can edit fields. Every edit is logged with old value, new value, officer ID and timestamp. Edited fields show an "officer edit" badge. | P0 |
| O7 | An Approve action produces the final FIR view, with an option to trigger a read-back of the final version to the complainant. | P0 (approval) / P1 (final read-back) |
| O8 | The final FIR shows the SHA-256 hash of the original audio (master hash and per-segment hashes). | P0 |

### 5.5 Audit trail, privacy and access

| ID | Requirement | Priority |
| --- | --- | --- |
| A1 | For every statement, the system stores the original audio, verbatim transcript, translation, every version of the FIR draft, all corrections and all officer edits. Append-only. | P0 |
| A2 | Simple role-based login: complainant kiosk mode and officer login. | P0 |
| A3 | Complainant phone and ID numbers are masked in the list view. | P0 |
| A4 | Each version records the hash of the one before it, so tampering with history is detectable. | P2 |
| A5 | Consent is recorded with the statement. | P1 |
| A6 | **(new)** UPDATE and DELETE are revoked on audit tables at the database-role level, not only in application code. | P0 |
| A7 | **(new)** Audio is stored in an India-region bucket with server-side encryption and write-once (object lock) retention. | P1 |
| A8 | **(new)** Speech and LLM providers are used under zero-data-retention or no-training terms where the provider offers them. The terms are recorded per provider. | P1 |
| A9 | **(new)** Officer access to a statement is logged. | P1 |

### 5.6 Demo Mode

| ID | Requirement | Priority |
| --- | --- | --- |
| D1 | A Demo Mode toggle uses pre-recorded sample data and mocked API responses, so the whole flow works with no API keys **and no Agora account**. Audio is captured with MediaRecorder or loaded from seed files. | P0 |
| D2 | Three seeded cases (see Appendix A). | P0 |

Build order: the complainant flow and Demo Mode first, so that the product runs end to end. Then the officer dashboard. Agora transport goes in once the pipeline works with MediaRecorder.

## 6. Data model: structured FIR draft

Fields: `incident_date_time`, `location`, `description`, `accused[]`, `witnesses[]`, `property_or_injury`, `reason_for_delay`.

Every value has the same shape:

| Property | Meaning |
| --- | --- |
| `value` | The text placed in the FIR draft |
| `original_language_quote` | The exact words the complainant said, in their language |
| `source` | `complainant_verbatim`, `complainant_paraphrased` or `ai_inferred` |
| `segment_id` | The audio segment the quote came from |
| `audio_timestamp` | `mm:ss` position of the clip within that segment |
| `verified_by_complainant` | Whether the complainant tapped Correct for this section |

Main tables (PostgreSQL):

- `fir_sessions` (id, reference_number, station_id, language_code, master_audio_sha256, consent, status)
- `audio_segments` (id, session_id, storage_uri, sha256_hash, start_ms, end_ms, is_correction_of)
- `transcripts`, `translations`
- `fir_versions` (id, session_id, version_number, fields_json, previous_version_hash)
- `fir_fields` (id, version_id, field_name, verbatim_text, english_text, source_tag, segment_id, audio_timestamp, verified_by_complainant)
- `flags`, `corrections`
- `audit_logs` (id, field_id, old_val, new_val, officer_id, timestamp), which is append-only
- `pii_placeholders` (session_id, placeholder, original_value), which is server-only, encrypted and never sent to an LLM

## 7. Verification flags

| Flag | Meaning | Example | Chip colour |
| --- | --- | --- | --- |
| INCONSISTENCY | The complainant contradicts themselves | Two different times given | Red |
| ASSUMPTION | Wording not grounded in what was said | Complainant says "he took my phone"; draft says "he robbed me at knifepoint" | Amber |
| ALLEGATION\_VS\_FACT | Each claim labelled as an allegation (complainant's account) or stated as directly witnessed | | Grey |
| MISSING | Required FIR information was not given. Flag only; never invent it | No location stated | Blue |

Flags are advice to the officer. They do not change the statement by themselves. The officer decides what to edit, and every edit is logged.

## 8. Non-functional requirements

**Accessibility and design.** Calm, trustworthy and non-intimidating: deep navy with a warm saffron accent and plenty of white space. Noto Sans fonts so every Indian script renders correctly. Works without reading: large buttons, icons and audio prompts.

**Language coverage.** All nine languages are covered in the UI, prompts, speech-to-text, translation and read-back. Text-to-speech voice coverage must be confirmed per language, with the browser voice as fallback.

**Performance.** Processing should feel short and calm. Agree a target processing time after the first measurement, and show progress and play audio during the wait. Queued processing means the client never waits on a blocked HTTP request.

**Network resilience.** The system must work on weak or firewalled station networks. Agora Cloud Proxy and the MediaRecorder upload fallback cover this. Any answer interrupted by a network drop can be repeated.

**Reliability.** If a Sarvam call fails, the system degrades gracefully: it retries, then uses the browser fallback, then gives a clear spoken message. It never silently drops audio.

**Data residency and leakage.** Audio and statements stay in India-region storage we control. Personal identifiers are masked before external LLM calls. Before any real deployment, review data-protection obligations (for example India's DPDP Act) and the retention rules for police records.

**Security and privacy.** Encrypt in transit (Agora channel encryption, HTTPS) and at rest (bucket and database encryption). Restrict access by role, keep keys in environment variables, mask identifiers in list views, and log access.

**Integrity.** Original audio is immutable and hashed before AI processing. Versions and edits are append-only, enforced at the database level.

**Cost.** Pay only for audio transport, recording and active processing. Do not run an always-on conversational agent. Measure the cost per FIR.

**Scalability.** Stateless API and workers. Scaling from one tablet to many stations should mean adding workers and stations, not rewriting the system.

## 9. Architecture and integrations

### 9.1 Components

- **Frontend:** React, Vite, TypeScript, Tailwind. Agora Web SDK for voice, with browser MediaRecorder as fallback and for Demo Mode.
- **API service:** Node and Express. Endpoints include `POST /session/start` (creates the session, mints the Agora token and starts Cloud Recording) and `POST /session/segment-complete` (stops or checkpoints the recording and enqueues the job).
- **Workers:** a Redis-backed job queue (for example BullMQ) running hash → STT → translate → mask → structure → flag → unmask → TTS.
- **Client notification:** WebSocket push when the read-back clip is ready.
- **Storage:** PostgreSQL (Supabase is acceptable) for records. S3-compatible object storage in an India region for audio, with encryption and object lock. A local folder is used in Demo Mode.
- **Speech and language:** Sarvam AI for speech-to-text (verbatim mode), translation and text-to-speech, with transcription and translation kept as separate steps.
- **LLM:** one service file wrapping Gemini, OpenAI or Anthropic. Structured JSON output, low temperature, and two separate prompts: one to structure the statement and one to produce the flags.
- **Fallback:** browser Web Speech API when no Sarvam key is set.
- **Demo Mode:** mock implementations behind the same service interfaces, with Agora bypassed.

The research note proposed FastAPI with Celery for the backend. Nothing in the Agora design requires Python, so v0.2 keeps the Node stack from v0.1 to avoid rework. The team may switch if most of its members prefer Python.

### 9.2 Why not Agora's Conversational AI Engine

The research note says the Conversational AI Engine is billed per minute of session time even when you bring your own model keys. A distressed complainant who takes 25 minutes would run up agent charges for the whole session, mostly for silence. A tap-to-record, tap-Done flow with queued processing pays only for transport, recording and the seconds of speech actually processed. The per-minute prices quoted in the note must be checked on Agora's pricing page before they appear in the pitch.

## 10. AI guardrails and evaluation

**Rules the prompts must enforce:**

- Use only what was spoken.
- Add no facts, intent, legal conclusions or emotional framing.
- Use neutral, dignified wording.
- Never characterise the accused beyond what was said.
- Flag missing information instead of filling it in.
- Keep legal suggestions out of the statement.
- Placeholders such as `[PERSON_1]` must be kept exactly as given and never guessed at.

**Evaluation set (build early):**

- Assumption traps, such as "took my phone" versus "robbed at knifepoint".
- Contradictory times or places within one statement.
- Statements missing required information.
- Allegation versus directly witnessed events.
- PII traps: names, phone numbers, Aadhaar numbers and addresses spoken in each language, checked against what the LLM actually received.
- Test audio per language and dialect, including elderly and non-standard speech and noisy station backgrounds.

**Pass criteria:** every trap produces no unsupported claim, the grounding check passes for every field, and no PII trap leaks an unmasked identifier.

## 11. Milestones

| Phase | Focus | Exit criteria |
| --- | --- | --- |
| 0 | Verify court sources, fix deck wording, draft impact statement; verify Agora pricing, India area restriction and recording format | Every cited case and vendor claim marked verified |
| 1 | Generate the app, fix build errors, run Demo Mode end to end | Complainant flow and officer dashboard run with no keys |
| 2 | Agora transport and evidence capture | A recording lands in the India bucket and its hash is in the ledger before any AI job runs |
| 3 | One real language through the full queued pipeline | A real recording comes back as spoken read-back |
| 4 | Guardrails, PII masking, two-pass flags, correction loop, test set | All trap and PII cases pass |
| 5 | Officer features: audio per field, chips, suggestions panel, edit log, approval | Edits logged; audio plays from each field |
| 6 | All nine languages, tablet testing, firewall and fallback checks | Each language passes the same end-to-end test |
| 7 | Polish, demo video, final deck, impact statement | Submission pack complete |

## 12. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Speech-to-text errors on dialects or elderly speech | Test early with real recordings; verbatim transcript is always reviewable; flag low-confidence segments |
| Text-to-speech missing for some languages | Confirm coverage per language; browser voice fallback |
| LLM adds unspoken wording | Strict prompt, grounding check, separate flag pass, trap test set |
| Orphaned Agora channels or recordings run up charges | Short token expiry, explicit stop on Done, server-side sweeper, usage alerts |
| Station firewall blocks voice traffic | Agora Cloud Proxy; MediaRecorder upload fallback |
| Recording file format or fragmenting makes the hash ambiguous | Decide exactly which stored file is hashed; test it in Phase 2 |
| PII masking misses identifiers in Indian-language text | Regex for numbers in every script; NER on the English translation; PII trap tests; masking errors visible to the officer |
| PII still reaches the speech provider | Choose providers with India hosting and no-retention terms; state this honestly in the pitch |
| Agora adds too much setup for a hackathon | Keep the MediaRecorder path fully working; Agora is a transport swap, not a rewrite |
| Over-claiming in the pitch | Do not cite court cases or vendor guarantees until verified; mark prototype limits clearly |
| Distressed complainant abandons the flow | One action per screen, skippable questions, calm audio, free-telling option |
| Officers over-trust AI suggestions | Keep the suggestions panel visually separate and labelled "for consideration only" |

## 13. Open questions

1. What is the submission deadline, and how many people are on the team?
2. Which language gets built end to end first?
3. Does the speech-to-text response provide usable word or segment timestamps, or must audio be chunked further?
4. Are all nine languages covered by Sarvam text-to-speech?
5. Which LLM provider will be configured for the demo, and does it offer zero data retention on our plan?
6. How should the final FIR be rendered: on screen only, or also as a printable or PDF document?
7. Which court sources are verified, and which will be cited in the pitch?
8. **(new)** Which file does Agora Cloud Recording produce for an audio-only individual recording, and is that the file we hash?
9. **(new)** Node or Python for the backend?
10. **(new)** Is the Agora free tier enough for development and the demo, or do we need a paid account?

## Appendix A: Demo Mode seed cases

1. **Hindi-speaking migrant construction worker in Chennai** reports unpaid wages and his phone being snatched by a contractor. Includes one ASSUMPTION flag.
2. **Elderly Tamil woman** reports a chain snatching near a bus stop. Includes an INCONSISTENCY flag about the time.
3. **Odia-speaking domestic worker** reports her employer withheld her ID documents. Includes MISSING information flags, and an ID number in the audio to exercise PII masking.

## Appendix B: Product principles

1. The complainant's words come first. Everything else is derived from them and traceable to them.
2. Never overwrite, only add. Originals and history are kept.
3. Hash first, process second. Evidence is sealed before any AI touches it.
4. Flag, do not fill. Missing or doubtful information is shown to the officer, never invented.
5. Keep the legal layer separate. Suggestions live only in an officer-only panel.
6. Keep identities home. Personal identifiers stay on our servers, in India.
7. Calm and dignified. Neutral language, simple screens, spoken guidance.
