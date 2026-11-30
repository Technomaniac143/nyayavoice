# NyayaVoice: Software Requirements Specification (SRS)

Version 0.2 (draft) · 30 November 2026 · Status: for team review · Companion to the NyayaVoice PRD v0.2

## 1. Introduction

### 1.1 Purpose

This document specifies the software requirements for NyayaVoice, a multilingual, voice-first assistant. NyayaVoice helps a complainant give an FIR (First Information Report) statement in their own language and verify it by hearing it read back. This document is written for the developers, testers and reviewers of the hackathon prototype.

Product rationale lives in the PRD. This document states what the software shall do and how each requirement will be verified.

Version 0.2 adds:

- Agora voice transport and cloud recording;
- hash-before-AI evidence capture;
- queued processing;
- PII masking before external LLM calls;
- database-level append-only enforcement.

It also aligns the priorities that differed between v0.1 of the PRD and the SRS.

### 1.2 Scope

NyayaVoice consists of:

- a **complainant kiosk application** (tablet, portrait) that needs no reading or typing;
- an **officer dashboard** (desktop browser) for review, editing and approval;
- a **voice transport layer** (Agora RTC channel per session, with Agora Cloud Recording into our own storage), and a MediaRecorder fallback;
- a **backend API** and **worker pipeline** that hash and store audio, run speech, translation and LLM processing, and keep an append-only audit trail;
- a **Demo Mode** that runs the whole flow on seeded data and mocked responses, with no API keys and no Agora account.

The core principle governing every requirement is: **record exactly what the complainant said and never insert assumptions.**

Out of scope for this version:

- integration with any official police system;
- production use with real complainant data;
- languages beyond the nine listed;
- legal advice to the complainant;
- a full-duplex conversational AI agent.

### 1.3 Definitions and abbreviations

| Term | Meaning |
| --- | --- |
| FIR | First Information Report, the written record of a police complaint |
| Complainant | The person giving the statement |
| Officer | The police officer who reviews and approves the statement |
| Session | One complainant's filing, from language choice to confirmation |
| Segment | One continuous recording (one answer, the free story, or one correction) |
| Verbatim transcript | Speech-to-text output in the original language, unedited |
| Section | One structured FIR field group read back to the complainant as a unit |
| Ledger | The append-only table of segment hashes |
| PII | Personally identifiable information (names, phone and ID numbers, exact addresses) |
| Placeholder | A stable token such as `[PHONE_1]` that replaces PII before an external LLM call |
| RTC | Real-time communication (Agora voice channel) |
| STT / TTS | Speech-to-text / text-to-speech |
| LLM | Large language model |
| BNS / BNSS | Bharatiya Nyaya Sanhita / Bharatiya Nagarik Suraksha Sanhita |
| Demo Mode | Operating mode using seeded data and mocked service responses |
| Flag | A verification result attached to a statement (section 6) |

### 1.4 References

1. NyayaVoice Product Requirements Document v0.2.
2. Sarvam AI API documentation (speech-to-text, translation, text-to-speech): https://docs.sarvam.ai. Endpoint names, model names and language coverage must be re-checked before implementation.
3. Agora documentation for the Voice SDK (Web), token generation, channel encryption, area restriction, Cloud Proxy, AI Noise Suppression and Cloud Recording. Pricing, area guarantees and recording output formats must be re-checked before implementation.
4. MDN documentation for the MediaRecorder, Web Speech and Web Crypto APIs.
5. IEEE 29148 (requirements engineering) as the structural guide for this document.

### 1.5 Document conventions

- Requirement IDs use the form `SRS-<area>-<number>`.
- "Shall" marks a mandatory requirement; "should" marks a desirable one.
- Priority: **P0** is needed for the prototype, **P1** is should-have, **P2** is later.
- "P0 (full)" means the requirement is P0 when the system runs with Agora, and does not apply in Demo Mode.
- Values marked *(proposed)* are starting targets to be confirmed. Values marked *(verify)* come from research notes and must be checked against vendor documentation.

## 2. Overall description

### 2.1 Product perspective

NyayaVoice is a new, self-contained web system. It depends on these external services:

- Agora, for voice transport and cloud recording;
- Sarvam AI, for speech and language, with the browser Web Speech API as fallback;
- an LLM (Gemini, OpenAI or Anthropic, one configured at a time);
- India-region object storage.

```
Complainant kiosk (React + Agora Web SDK / MediaRecorder)
        │  audio (Agora channel, encrypted)        │ REST + WebSocket
        ▼                                           ▼
Agora RTC ──► Agora Cloud Recording ──► India bucket ◄── API (Node/Express) ── PostgreSQL
                                             │              │
                                             └── webhook ──►│ enqueue
                                                            ▼
                                   Workers: hash → STT → translate → mask → structure → flag → unmask → TTS
                                            │ Sarvam (speech/translation)   │ LLM service (single module)
Officer dashboard (React) ── REST ──► API
```

### 2.2 Product functions (summary)

1. Language selection and consent.
2. Guided or free spoken statement capture, one segment per answer.
3. Encrypted, India-restricted voice transport, with recording into our own storage.
4. SHA-256 hashing of each stored segment before any AI processing.
5. Queued transcription, English translation, PII masking, and LLM structuring with per-field provenance.
6. Verification flags (inconsistency, assumption, allegation vs fact, missing).
7. Spoken section-by-section read-back with voice corrections.
8. Officer review, audio playback per field, editing with an edit log, and approval.
9. Append-only audit trail enforced in the database, and role-based access.
10. Demo Mode with three seeded cases.

### 2.3 User classes

| Class | Characteristics | Interaction |
| --- | --- | --- |
| Complainant | Possibly a migrant worker, elderly, low-literacy, or a person with a disability; may be distressed | Kiosk, touch and voice, no reading or typing |
| Officer | Literate, works at a desktop, accountable for the final FIR | Dashboard with login |
| Developer / tester | Builds and demonstrates the system | Demo Mode, configuration, logs |

### 2.4 Operating environment

- **Complainant app:** a modern tablet browser in portrait orientation, with a microphone and speaker. Chromium-based browsers are the primary target.
- **Officer dashboard:** a current desktop browser.
- **Backend:** Node.js with Express (API) and a Redis-backed job queue (workers), with PostgreSQL. Object storage is S3-compatible and hosted in an India region. Demo Mode uses a local folder.
- **Network:** station networks may be weak or firewalled. Agora Cloud Proxy is used for voice, and MediaRecorder upload over HTTPS is the fallback. Demo Mode needs no external services.

### 2.5 Design and implementation constraints

- **Stack:** React, Vite, TypeScript and Tailwind on the front end; Node and Express on the back end, with a job queue.
- **Secrets:** API keys and the Agora App Certificate are held only in server environment variables, never in client code.
- **LLM access:** the LLM is reached only through one service module.
- **Swappable services:** speech, voice transport and storage each sit behind their own interface, with a mock for Demo Mode.
- **Fonts:** Noto Sans is used so all nine scripts render correctly.
- **Original audio:** it is never deleted or modified by the application.
- **No conversational agent:** Agora's Conversational AI Engine is not used.

### 2.6 Assumptions and dependencies

- Sarvam AI provides usable transcription, translation and speech output for the nine languages. Text-to-speech coverage must be confirmed per language.
- Agora's India area restriction, channel encryption and Cloud Recording to third-party storage work as described in its documentation *(verify)*.
- The browser grants microphone access.
- Tablets have working audio output.
- For the prototype, only seeded or test data is used.

## 3. Complainant application requirements

| ID | Requirement | Priority |
| --- | --- | --- |
| SRS-C-001 | The system shall present a first screen with nine large language tiles (Tamil, Hindi, Telugu, Bengali, Odia, Marathi, Kannada, English, Malayalam), each showing the language name in its own script. | P0 |
| SRS-C-002 | Each language tile shall play an audio greeting in that language when tapped or focused. | P0 |
| SRS-C-003 | The system shall offer an optional consent screen, read aloud in the chosen language, stating: "Your voice will be recorded to make sure your complaint is written exactly as you say it." The consent choice shall be stored with the statement. | P0 |
| SRS-C-004 | The guided speaking screen shall ask these questions one at a time, as text and audio: what happened; when; where; who was involved; was anyone hurt or anything taken; were there witnesses. | P0 |
| SRS-C-005 | Each question screen shall have one microphone button of at least 120 px, a Done control, and a skip control. | P0 |
| SRS-C-006 | The complainant shall be able to skip any question or choose to tell the story freely in one recording. | P0 |
| SRS-C-007 | After recording, the system shall show a processing screen with a calm animation and play: "Please wait, we are writing down your complaint." in the chosen language. | P0 |
| SRS-C-008 | The read-back screen shall read each section aloud in the chosen language, then show two large buttons: Correct and Change this. | P0 |
| SRS-C-009 | Selecting Change this shall record a spoken correction, re-process only that section, and read the updated section back. | P0 |
| SRS-C-010 | The confirmation screen shall state "Your statement has been sent to an officer for review.", show the reference number in large type, and read it aloud. | P0 |
| SRS-C-011 | Every instruction visible on a complainant screen shall also be played as audio. | P0 |
| SRS-C-012 | Complainant screens shall use text of at least 24 px and high contrast, and shall work on a tablet in portrait orientation. | P0 |
| SRS-C-013 | Each screen shall require one primary action. Controls shall be icons or large buttons with audio labels, so that the flow works without reading. | P0 |
| SRS-C-014 | The complainant app shall not display legal sections, flags or officer-facing content. | P0 |
| SRS-C-015 | If microphone access is denied or fails, the app shall give a spoken and visual message and allow a retry. | P1 |
| SRS-C-016 | If the voice connection drops during an answer, the app shall say so calmly, by audio and visually, keep any audio already stored, and let the complainant repeat that answer. | P1 |

## 4. Voice transport and evidence capture requirements

| ID | Requirement | Priority |
| --- | --- | --- |
| SRS-T-001 | `POST /session/start` shall create a session record with a unique id, station id and language. It shall return an Agora channel name of the form `fir_session_<uuid>` and a token for that channel only. | P0 (full) |
| SRS-T-002 | Agora tokens shall be generated on the server, scoped to one channel and one user, and expire within 15–30 minutes *(proposed)*. The App Certificate shall never be sent to the client. | P0 (full) |
| SRS-T-003 | The client shall configure the Agora SDK for the India area *(verify the exact setting and guarantee)*. | P0 (full) |
| SRS-T-004 | The client and recorder shall join with channel encryption enabled (AES-256-GCM mode *(verify)*), using a per-session key and salt generated by the backend and delivered only to that session. | P0 (full) |
| SRS-T-005 | The client should enable Agora AI Noise Suppression and set Cloud Proxy to automatic mode. | P1 |
| SRS-T-006 | The backend shall start Agora Cloud Recording in individual, audio-only mode. The recording shall write to the project's India-region bucket, and to no Agora-hosted storage. | P0 (full) |
| SRS-T-007 | `POST /session/segment-complete` shall stop or checkpoint the recording for the segment, record its start and end times, and enqueue a hash job. It shall return without waiting for processing. | P0 |
| SRS-T-008 | When the complainant finishes, or after a period of inactivity *(proposed: 2 minutes)*, the client shall leave the channel and the backend shall stop the recording. | P0 (full) |
| SRS-T-009 | A scheduled sweeper shall stop any channel recording older than the token lifetime and log it as orphaned. | P1 |
| SRS-T-010 | Read-back audio should be played locally on the tablet rather than published into the Agora channel. | P1 |
| SRS-T-011 | If Agora is not configured or fails to connect after retry, the client shall record with MediaRecorder and upload the file over HTTPS. Downstream processing shall be identical. | P0 |
| SRS-T-012 | Each stored segment shall be identified by a single, defined file. If the recorder produces several fragments, they shall be combined into one file by a fixed, logged procedure, and that file is the one hashed *(verify the output format)*. | P0 |

## 5. Backend processing requirements

### 5.1 Audio, hashing and transcription

| ID | Requirement | Priority |
| --- | --- | --- |
| SRS-P-001 | Audio shall arrive either from Agora Cloud Recording or from a MediaRecorder upload. Both paths shall produce a stored segment with the same record shape. | P0 |
| SRS-P-002 | The backend shall store every original audio segment unchanged and shall not delete or overwrite it. | P0 |
| SRS-P-003 | A worker shall compute the SHA-256 hash of each stored segment from its stored bytes and write it to the ledger. **No transcription, translation or LLM job shall start for a segment until its hash is in the ledger.** | P0 |
| SRS-P-004 | When a session is finalised, the system shall compute a master hash over the ordered list of segment hashes and store it on the session. | P0 |
| SRS-P-005 | The backend shall transcribe each segment in its original language and keep the verbatim transcript, unedited. | P0 |
| SRS-P-006 | Transcription and translation shall be separate steps. The English translation shall be stored alongside the original, and the original transcript shall never be overwritten. | P0 (raised from P1) |
| SRS-P-007 | If no Sarvam key is configured, the system shall use the browser Web Speech API for speech recognition and synthesis where the browser supports the language. | P0 |
| SRS-P-008 | If a speech service call fails, the system shall retry, then fall back, then show a clear spoken and visual error. It shall never discard the audio. | P1 |
| SRS-P-009 | All processing shall run as queued jobs in a fixed order: hash, transcribe, translate, mask, structure, flag, unmask, TTS. The client shall be notified over WebSocket when the read-back is ready. | P0 |
| SRS-P-010 | Jobs should be idempotent. Re-running a job for the same segment shall not create duplicate records. | P1 |

### 5.2 PII masking

| ID | Requirement | Priority |
| --- | --- | --- |
| SRS-M-001 | Before any text is sent to an external LLM, the system shall replace phone numbers, Aadhaar and other ID numbers, names and exact addresses with stable placeholders such as `[PERSON_1]`, `[PHONE_1]` and `[ID_1]`. | P0 |
| SRS-M-002 | The same value shall map to the same placeholder throughout a session, in both the original-language transcript and the English translation. | P0 |
| SRS-M-003 | Number patterns shall be detected with rules that handle Indian-script digits and spoken digit sequences. Names and addresses should be detected with NER on the English translation and mapped back to the original text. | P0 (numbers) / P1 (names, addresses) |
| SRS-M-004 | The placeholder map shall be stored only on the server, encrypted, and never sent to any LLM. | P0 |
| SRS-M-005 | Placeholders in LLM output shall be re-hydrated on the server before display. A placeholder in the output that is absent from the input shall cause the field to be rejected. | P0 |
| SRS-M-006 | Requests sent to the LLM shall be logged in masked form so that leakage can be audited. | P1 |

### 5.3 LLM structuring

| ID | Requirement | Priority |
| --- | --- | --- |
| SRS-L-001 | The system shall call the LLM only through a single service module so Gemini, OpenAI or Anthropic can be swapped by configuration. | P0 |
| SRS-L-002 | The LLM shall structure the statement into: incident\_date\_time, location, description, accused\[\], witnesses\[\], property\_or\_injury, reason\_for\_delay. | P0 |
| SRS-L-003 | Every field value shall contain value, original\_language\_quote, source, segment\_id and audio\_timestamp (mm:ss). | P0 |
| SRS-L-004 | The source attribute shall be one of complainant\_verbatim, complainant\_paraphrased or ai\_inferred. | P0 |
| SRS-L-005 | The LLM prompt shall forbid adding facts, intent, legal conclusions or emotional framing that were not spoken. It shall require neutral and dignified language, forbid characterising the accused beyond what was said, and require placeholders to be copied unchanged. | P0 |
| SRS-L-006 | LLM output shall be requested as structured JSON and validated against the schema. Invalid output shall be retried and, if still invalid, reported as a processing error. | P0 |
| SRS-L-007 | The backend shall check that each original\_language\_quote is an exact substring of the masked verbatim transcript of its segment. A field failing the check shall be downgraded to ai\_inferred or rejected. | P0 (raised from P1) |
| SRS-L-008 | Information not spoken shall appear as a MISSING flag. The system shall not invent it. | P0 |
| SRS-L-009 | Structuring shall use a low temperature setting to reduce variation. | P1 |
| SRS-L-010 | LLM and speech providers should be used under zero-data-retention or no-training terms where offered, and the terms in force shall be recorded in configuration documentation. | P1 |

### 5.4 Corrections and re-processing

| ID | Requirement | Priority |
| --- | --- | --- |
| SRS-R-001 | A spoken correction shall be stored as its own segment, with its own hash and transcript, linked by is\_correction\_of to the section it corrects. | P0 |
| SRS-R-002 | Re-processing shall affect only the corrected section and shall create a new version of the FIR draft. | P0 |
| SRS-R-003 | Earlier versions shall remain stored and retrievable. | P0 |

## 6. Verification flags

| ID | Requirement | Priority |
| --- | --- | --- |
| SRS-F-001 | The system shall run verification checks after structuring and store each result as a flag with type, affected field, explanation and supporting quote. | P0 |
| SRS-F-002 | INCONSISTENCY: the system shall flag contradictions within the statement, for example two different times. | P0 |
| SRS-F-003 | ASSUMPTION: the system shall flag any draft wording not grounded in what the complainant said, for example "robbed at knifepoint" where the complainant said "took my phone". | P0 |
| SRS-F-004 | ALLEGATION\_VS\_FACT: the system shall label each claim as "allegation (complainant's account)" or "stated as directly witnessed". | P0 |
| SRS-F-005 | MISSING: the system shall flag required FIR information that was not given and shall not supply it. | P0 |
| SRS-F-006 | Flag generation should use a separate LLM call from structuring, so the checker is independent of the writer. It shall also receive masked text only. | P1 |
| SRS-F-007 | Flags shall advise the officer only. They shall not change the statement. | P0 |

## 7. Officer dashboard requirements

| ID | Requirement | Priority |
| --- | --- | --- |
| SRS-O-001 | Officers shall log in with credentials. The officer area shall be inaccessible in kiosk mode. | P0 |
| SRS-O-002 | The dashboard shall list pending statements with language, time received and flag count. | P0 |
| SRS-O-003 | The list view shall mask the complainant's phone and ID numbers. | P0 |
| SRS-O-004 | The detail view shall show three columns: original-language transcript, English translation, structured FIR draft. Re-hydrated values shall be shown to the officer; placeholders shall not. | P0 |
| SRS-O-005 | Clicking any FIR field shall play the audio clip identified by that field's segment\_id and audio\_timestamp, streamed through the backend under the officer's role. | P0 |
| SRS-O-006 | Flags shall appear as coloured chips: red for inconsistency, amber for assumption, blue for missing information, grey for allegation. | P0 |
| SRS-O-007 | An "AI suggestions" panel, visually separate from the statement, may suggest possible BNS/BNSS sections for the officer's consideration only. Suggestions shall never be written into the complainant's statement. | P1 |
| SRS-O-008 | Officers shall be able to edit fields. Each edit shall be logged with old value, new value, officer ID and timestamp. | P0 |
| SRS-O-009 | Edited fields shall show an "officer edit" badge. | P0 |
| SRS-O-010 | An Approve action shall produce the final FIR view, which shall include the master hash and the per-segment SHA-256 hashes of the original audio. | P0 |
| SRS-O-011 | The final FIR view shall offer an option to trigger a read-back of the final version to the complainant. | P1 |

## 8. Audit, privacy and security requirements

| ID | Requirement | Priority |
| --- | --- | --- |
| SRS-A-001 | For every statement, the system shall store original audio, segment hashes, verbatim transcript, translation, every version of the FIR draft, all corrections, all flags and all officer edits. | P0 |
| SRS-A-002 | Audit records (ledger, FIR versions, corrections, flags, officer edits) shall be append-only. The application shall expose no update or delete operation on them. UPDATE and DELETE privileges shall be revoked from the application's database role on those tables. | P0 |
| SRS-A-003 | Each draft version should store the hash of the previous version so that tampering is detectable. | P2 |
| SRS-A-004 | The system shall support two roles, complainant kiosk and officer, and enforce them on every API route and on the WebSocket. | P0 |
| SRS-A-005 | API keys, the Agora App Certificate and encryption keys shall be read from environment variables and never sent to the client. | P0 |
| SRS-A-006 | Data shall be encrypted in transit (Agora channel encryption, HTTPS, TLS to the database). Audio and statements should be encrypted at rest in any deployment beyond the demo. | P0 (transit) / P1 (rest) |
| SRS-A-007 | Officer access to a statement should be logged. | P1 |
| SRS-A-008 | Before any real deployment, data-protection obligations (for example the DPDP Act) and police-record retention rules shall be reviewed. | P1 |
| SRS-A-009 | Audio shall be stored in an India-region bucket. The bucket should have server-side encryption and object lock (write-once) retention enabled. | P0 (region) / P1 (lock) |
| SRS-A-010 | Audio files shall never be served from public URLs. Playback shall go through the backend or through short-lived signed URLs. | P0 |

## 9. Demo Mode requirements

| ID | Requirement | Priority |
| --- | --- | --- |
| SRS-D-001 | A Demo Mode toggle shall make the full flow work with no API keys and no Agora account, using MediaRecorder or pre-recorded sample audio, mocked service responses and local file storage. | P0 |
| SRS-D-002 | Mocked services shall implement the same interfaces as the real transport, speech, masking and LLM services. | P0 |
| SRS-D-003 | Demo Mode shall include three seeded cases: (1) a Hindi-speaking migrant construction worker in Chennai, unpaid wages and a snatched phone, with one ASSUMPTION flag; (2) an elderly Tamil woman, chain snatching near a bus stop, with an INCONSISTENCY flag about the time; (3) an Odia-speaking domestic worker, employer withheld her ID documents, with MISSING information flags and a spoken ID number that exercises masking. | P0 |
| SRS-D-004 | The interface shall show clearly when Demo Mode is active. | P1 |

## 10. External interface requirements

### 10.1 User interfaces

- **Visual style:** calm, trustworthy and non-intimidating; deep navy with a warm saffron accent; generous white space.
- **Complainant screens:** minimum 24 px text, microphone button at least 120 px, high contrast, portrait tablet layout.
- **Fonts:** the Noto Sans family, covering all nine scripts.
- **Officer dashboard:** a dense but readable desktop layout, with the AI suggestions panel visually distinct from statement content.

### 10.2 Hardware interfaces

The complainant side needs a tablet or kiosk with a microphone and speaker. Officers use a desktop.

### 10.3 Software interfaces

| Interface | Purpose | Notes |
| --- | --- | --- |
| Agora Voice SDK (Web) | Encrypted voice transport from the tablet | One channel per session; India area; noise suppression; Cloud Proxy *(verify settings)* |
| Agora token builder (server) | Short-lived channel tokens | App Certificate stays server-side |
| Agora Cloud Recording REST API | Record each segment into our bucket | Individual, audio-only mode; confirm output file format and webhook events |
| S3-compatible object storage (India region) | Audio evidence | Server-side encryption; object lock; no public access |
| Sarvam speech-to-text | Transcription in the original language | Verbatim mode; verify model names and timestamp support |
| Sarvam translation | Original language to English | Keep original and translation stored separately |
| Sarvam text-to-speech | Spoken prompts and read-back | Confirm voice coverage for each of the nine languages |
| LLM provider (Gemini, OpenAI or Anthropic) | Structuring and verification flags | Behind one service module; masked text only |
| NER library (for example Presidio or spaCy) | Name and address detection on English text | Runs on our server |
| Browser MediaRecorder | Fallback audio capture and Demo Mode | Chromium primary target |
| Browser Web Speech API | Fallback recognition and synthesis | Language support varies by browser and device |
| Node crypto | SHA-256 hashing | Computed server-side over the stored file |

### 10.4 Communication interfaces

- Audio travels over the Agora channel, with encryption on. In fallback, it is uploaded over HTTPS as multipart form data.
- The API uses HTTPS REST with JSON responses.
- The client is notified that a read-back is ready over a WebSocket, authenticated with the session's role.
- Agora Cloud Recording events reach the backend through a webhook, whose source is verified.

## 11. Data requirements

### 11.1 Logical entities (PostgreSQL)

| Table | Key contents |
| --- | --- |
| fir\_sessions | id, reference\_number, station\_id, language\_code, consent, status, master\_audio\_sha256, created\_at |
| audio\_segments | id, session\_id, storage\_uri, sha256\_hash, start\_ms, end\_ms, source (agora or upload), is\_correction\_of |
| transcripts | segment\_id, original\_text, masked\_text, language\_code |
| translations | transcript\_id, english\_text, masked\_text |
| pii\_placeholders | session\_id, placeholder, original\_value (encrypted), kind |
| fir\_versions | id, session\_id, version\_number, fields\_json, previous\_version\_hash, created\_at |
| fir\_fields | id, version\_id, field\_name, verbatim\_text, english\_text, source\_tag, segment\_id, audio\_timestamp, verified\_by\_complainant |
| corrections | id, session\_id, section, correction\_segment\_id, resulting\_version\_id |
| flags | id, session\_id, version\_id, type, field, explanation, quote |
| audit\_logs | id, field\_id, old\_val, new\_val, officer\_id, timestamp |
| legal\_suggestions | id, session\_id, suggested\_sections, shown only to officers |
| access\_logs | id, session\_id, officer\_id, action, timestamp |
| users | id, role, credentials (officers only) |

### 11.2 Structured field schema

Each of incident\_date\_time, location, description, property\_or\_injury and reason\_for\_delay, and each entry in accused\[\] and witnesses\[\], is an object:

```
{
  "value": "...",
  "original_language_quote": "...",
  "source": "complainant_verbatim | complainant_paraphrased | ai_inferred",
  "segment_id": "...",
  "audio_timestamp": "mm:ss"
}
```

### 11.3 Data integrity rules

- Original audio and original-language transcripts are immutable.
- A segment's hash is written before any derived record for that segment exists.
- The ledger, FIR versions, corrections, flags, officer edits and access logs are insert-only, and this is enforced by database privileges.
- A statement's reference number is unique and is generated once.

## 12. Non-functional requirements

| ID | Category | Requirement | Priority |
| --- | --- | --- | --- |
| SRS-N-001 | Usability | A first-time complainant shall be able to complete the flow without reading or typing. Verified by usability trial. | P0 |
| SRS-N-002 | Accessibility | Text, contrast and target sizes shall meet SRS-C-012; all instructions shall be available as audio. | P0 |
| SRS-N-003 | Localisation | UI text, prompts and audio shall exist for all nine languages. Scripts shall render correctly. | P0 |
| SRS-N-004 | Performance | The processing screen shall give feedback within 1 second of the Done tap. The target processing time shall be set after the first measurement. | P1 |
| SRS-N-005 | Reliability | A failed service call or network drop shall never cause loss of stored audio. | P0 |
| SRS-N-006 | Integrity | The grounding rate of structured fields against the transcript shall be 100%, with failures downgraded or rejected. | P0 |
| SRS-N-007 | Safety of language | On the assumption-trap test set, the system shall add no unspoken facts, intent, legal conclusions or emotional framing. | P0 |
| SRS-N-008 | Maintainability | LLM, speech, transport and storage providers shall each be replaceable by changing one module and configuration. | P0 |
| SRS-N-009 | Portability | The system shall run locally with Node, PostgreSQL and Redis, and no paid service, when in Demo Mode. | P0 |
| SRS-N-010 | Security | Role checks shall apply to every API route and the WebSocket; secrets shall stay server-side. | P0 |
| SRS-N-011 | Auditability | Any change to a statement shall be reconstructable from stored versions, corrections and edits. | P0 |
| SRS-N-012 | Data leakage | On the PII trap set, no unmasked phone number, ID number or name shall appear in any request sent to the LLM. | P0 |
| SRS-N-013 | Evidence order | For 100% of segments, the ledger hash timestamp shall precede the first processing job timestamp. | P0 |
| SRS-N-014 | Cost | No Agora channel or recording shall remain active after its session ends. Cost per FIR shall be measured and reported. | P1 |
| SRS-N-015 | Scalability | The API and workers shall be stateless, so that capacity is added by running more instances. | P1 |
| SRS-N-016 | Network resilience | The complainant flow shall complete on a network that allows only outbound HTTPS on port 443. | P1 |

## 13. Key use cases

### UC-1: Give and verify a statement

1. The complainant taps a language tile and hears a greeting.
2. The complainant listens to or skips the consent screen.
3. The app calls `/session/start` and joins the encrypted Agora channel. Recording starts.
4. The system asks each guided question. The complainant taps the microphone, answers and taps Done, or skips, or tells the story freely.
5. Each Done ends a segment. The segment is stored, then hashed, and queued jobs transcribe, translate, mask, structure and flag it.
6. The system reads each section aloud. The complainant taps Correct or Change this.
7. For Change this, the complainant speaks a correction. A new segment is hashed, that section is re-processed and read back.
8. The app leaves the channel and the recording stops. The system shows and reads the reference number.

**Alternate flows:**

- microphone denied (SRS-C-015);
- network drop (SRS-C-016);
- Agora unavailable (SRS-T-011);
- service failure (SRS-P-008);
- no key configured (SRS-P-007, Demo Mode).

### UC-2: Officer review and approval

1. The officer logs in and opens a pending statement from the masked list. The access is logged.
2. The officer compares transcript, translation and draft, checks the flags, and plays the audio behind any field.
3. The officer edits fields where needed. Each edit is logged.
4. The officer may consult the AI suggestions panel.
5. The officer approves. The final FIR shows the master hash and segment hashes, and the officer may trigger a final read-back.

## 14. Verification and traceability

Methods: **T** test, **D** demonstration, **I** inspection, **A** analysis.

| Requirement group | Method | How verified |
| --- | --- | --- |
| SRS-C-001 to 016 | D, T | Walk through the flow on a portrait tablet; check sizes and audio on every screen; cut the network mid-answer |
| SRS-T-001 to 012 | T, I | Start and end sessions; confirm token expiry, encryption settings and India area setting; confirm files land only in our bucket; kill a client mid-session and check the sweeper; block UDP and test Cloud Proxy; disable Agora and test the upload fallback |
| SRS-P-001 to 010 | T | Upload test recordings; confirm stored file, hash, master hash, transcript and translation; check job order timestamps; re-run jobs to test idempotency |
| SRS-M-001 to 006 | T | PII trap set in each language; inspect logged LLM requests for unmasked values; inject an unknown placeholder and confirm rejection |
| SRS-L-001 to 010 | T, I | Schema validation tests; grounding-check unit tests; inspect the prompt and the service module |
| SRS-F-001 to 007 | T | Seeded cases and trap sentences produce the expected flags |
| SRS-R-001 to 003 | T | Correct one section; confirm other sections and prior versions are unchanged |
| SRS-O-001 to 011 | D, T | Walk through the dashboard; verify masking, audio playback, chips, edit log and approval |
| SRS-A-001 to 010 | T, I | Attempt UPDATE and DELETE on audit tables as the app role; inspect role checks, bucket region, encryption and lock settings, and URL handling |
| SRS-D-001 to 004 | D | Run the full flow with no keys and no Agora account on all three seeded cases |
| SRS-N-001 to 016 | T, A | Usability trial, evaluation set results, PII trap results, job timestamp analysis, cost report, configuration review |

**Traceability to the PRD:**

| PRD | SRS |
| --- | --- |
| Complainant flow C1–C11 | SRS-C |
| Voice transport T1–T10 | SRS-T |
| Pipeline P1–P13 | SRS-P, SRS-M, SRS-L and SRS-R |
| Officer dashboard O1–O8 | SRS-O |
| Audit and privacy A1–A9 | SRS-A |
| Demo Mode D1–D2 | SRS-D |

## 15. Open items

1. Confirm Sarvam model names, modes and per-language coverage for speech-to-text, translation and text-to-speech.
2. Confirm whether the speech-to-text response gives usable word or segment timestamps. If it does not, the system must chunk audio to obtain audio\_timestamp values.
3. Choose the LLM provider for the demo and confirm its data-retention terms.
4. Decide whether the final FIR is shown on screen only or also exported as a printable or PDF document.
5. Agree numeric targets for processing time and speech accuracy after the first measurements.
6. Verify the court sources before any is cited in submission material.
7. Confirm Agora's India area guarantee, encryption modes, Cloud Recording output format for audio-only individual mode, webhook events and current pricing.
8. Confirm the backend language (Node, as specified here, or Python as proposed in the research note).
9. Decide how far NER-based masking of names and addresses can go in Indian-language text for the prototype, and how masking misses are shown to the officer.
