// LLM prompts (SRS-L-005, SRS-F-006, PRD section 10). They are written now so the mock
// logs exactly what a real provider would receive. Phase 3 sends them unchanged.
// Both passes run at temperature 0 with schema-enforced JSON (SRS-L-009, SRS-L-006).
import { FIELD_NAMES } from '@nyaya/shared';
import type { FlagRequest, StructureRequest } from './LlmService.js';

export const TEMPERATURE = 0;

const RULES = `Rules you must follow without exception:
1. Use ONLY what the complainant actually said in the segments below. Add no facts, no intent, no motive, no legal conclusions and no emotional framing that were not spoken.
2. Use neutral, dignified wording. Never characterise the accused beyond the complainant's own words.
3. If information for a field was not given, leave that field null (or the list empty). Never guess or fill it in.
4. original_language_quote MUST be copied character-for-character from the masked_transcript of the segment named in segment_id. Do not translate, correct, or re-punctuate it.
5. Placeholders such as [PERSON_1], [PHONE_1] and [ID_1] stand for personal details. Copy them exactly as given. Never guess what they stand for, and never invent new ones.
6. Do not suggest legal sections. Do not give legal advice.
7. Write each value in English using the words of that segment's masked_translation. You may change the person ("I" becomes "the complainant") and the tense, and you may leave words out, but do not introduce any word that is not in the complainant's translated words. The server rejects values that do.
8. Set audio_timestamp to "00:00". The server fills it in from the audio.`;

const FIELD_SHAPE = `Each field value is an object:
{"value": "<English text for the FIR draft>", "original_language_quote": "<exact substring of that segment's masked_transcript>", "source": "complainant_verbatim" | "complainant_paraphrased" | "ai_inferred", "segment_id": "<id>", "audio_timestamp": "mm:ss"}`;

function segmentsBlock(req: { segments: StructureRequest['segments'] }) {
  return JSON.stringify(
    req.segments.map((s) => ({
      segment_id: s.segment_id,
      question: s.question_id,
      kind: s.kind,
      masked_transcript: s.masked_transcript,
      masked_translation: s.masked_translation,
    })),
    null,
    2,
  );
}

export function buildStructurePrompt(req: StructureRequest) {
  const fields = req.only_section ? [req.only_section] : FIELD_NAMES;
  const system = `You turn a complainant's spoken police statement into structured FIR fields. You are a careful scribe, not an investigator.
${RULES}
${FIELD_SHAPE}
Return a single JSON object with exactly these keys: ${fields.join(', ')}. "accused" and "witnesses" are arrays of field objects; the others are a field object or null.`;
  const user = `Statement language: ${req.language_code}
${req.only_section ? `This is a CORRECTION. Structure ONLY the "${req.only_section}" section, using the correction segment.\n` : ''}Segments (masked):
${segmentsBlock(req)}`;
  return { system, user, temperature: TEMPERATURE };
}

export function buildFlagPrompt(req: FlagRequest) {
  const system = `You are an independent checker of an FIR draft. You did not write it. You do not edit it.
Compare the draft with the complainant's segments and return flags only. Flags are advice to an officer (SRS-F-007).
Flag types:
- INCONSISTENCY: the complainant contradicts themselves (e.g. two different times).
- ASSUMPTION: draft wording that is not grounded in what was said (e.g. "robbed at knifepoint" when they said "took my phone").
- ALLEGATION_VS_FACT: label each claim against a person as "allegation (complainant's account)" or "stated as directly witnessed".
- MISSING: required FIR information (incident_date_time, location, description, accused) that was not given. Never supply it.
Placeholders like [PERSON_1] must be copied exactly and never guessed.
Return JSON: {"flags": [{"type": "...", "field": "<field name or null>", "explanation": "<English>", "quote": "<exact quote from a masked_transcript or null>"}]}`;
  const user = `Segments (masked):
${segmentsBlock(req)}

Draft (masked):
${JSON.stringify(req.draft, null, 2)}`;
  return { system, user, temperature: TEMPERATURE };
}
