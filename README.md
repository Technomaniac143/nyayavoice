# NyayaVoice (prototype)

Voice-first FIR statements in 9 Indian languages. Core rule: **write down exactly what was said, add nothing.**

## Run it

Needs Node 24+ (uses built-in `node:sqlite` and TypeScript type stripping).

```bash
npm run install:all
npm run build        # builds the kiosk + officer UI
npm start            # http://localhost:8787
```

- Kiosk (tablet, portrait): `http://localhost:8787/`
- Officer dashboard: `http://localhost:8787/officer` (demo login `officer1` / `demo1234`)

For development, run `npm run dev:server` and `npm run dev:client` (Vite on :5173, with `/api` proxied).

## Demo Mode vs real keys

With no keys, **Demo Mode** is on: 3 seeded cases (Hindi, Tamil, Odia) appear on the dashboard, and the kiosk
uses scripted answers per language (Kannada, Hindi, Tamil, Odia; English for the rest). Officers can toggle it in the header.

To go live, copy `server/.env.example` to `server/.env` and set:

| Key | Used for |
| --- | --- |
| `GEMINI_API_KEY` | Structuring, flags, suggestions (free tier, `gemini-3.5-flash-lite` by default) |
| `SARVAM_API_KEY` | Speech-to-text (`saaras:v4`, verbatim), translation (`mayura:v1`), text-to-speech (`bulbul:v4-flash`), via the `sarvamai` SDK |

Without a Sarvam key, the browser's Web Speech API is used for recognition and voice (coverage varies by device).

## Tests

```bash
npm test                                 # 14 unit/integration tests (grounding, masking, append-only DB, hash chain, demo flow)
npm run eval                             # assumption-trap set against the configured LLM (eval/traps.json)
npm --prefix server run sarvam:check     # one Kannada TTS -> STT -> translate round trip
npm --prefix server run sarvam:languages # the same for all 9 languages
```

## Design notes from testing

- **Translation model:** `mayura:v1`. In tests, `sarvam-translate:v1` added events never spoken (e.g. "he called me at midnight").
- **Read-back** is the English draft translated back into the complainant's language, so they verify what is actually written.
- **Grounding** ignores only punctuation, Latin letter case and spacing; every letter must match. Flag quotes are checked the same way.
- **Sarvam timestamps:** short clips come back as one segment, so clip playback covers the whole answer.

## Where things are

| Path | What |
| --- | --- |
| `server/src/pipeline.ts` | transcribe → translate → structure → grounding → flags |
| `server/src/services/llm.ts` | the one swappable LLM file (Gemini / OpenAI / Anthropic / demo) |
| `server/src/services/prompts.ts` | the no-assumption prompts |
| `server/src/services/grounding.ts` | quote must be an exact substring of the transcript |
| `server/src/services/speech.ts` | Sarvam / browser / demo speech |
| `server/src/db/schema.sql` | append-only tables (triggers block UPDATE/DELETE) |
| `server/src/demo/scripts.ts` | demo cases |
| `client/src/kiosk/Kiosk.tsx` | complainant flow |
| `client/src/officer/` | officer dashboard |
| `client/src/i18n.ts` | UI text in 9 languages (needs native-speaker review) |
