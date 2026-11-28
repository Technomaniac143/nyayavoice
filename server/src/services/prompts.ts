/**
 * NyayaVoice prompt guard. Core principle: record exactly what the complainant said and never
 * insert assumptions. Structuring and checking are separate prompts so the checker is
 * independent of the writer (SRS-F-006). All calls run at temperature 0 with JSON output.
 */
import type { FirFields, TranscribedAnswer } from '../types.ts';

export const GUARD_RULES = `
NON-NEGOTIABLE RULES
1. Use ONLY what the complainant actually said in the transcript. Nothing else.
2. Never add facts, times, places, names, numbers, weapons, force, threats, motives or intent that were not spoken.
3. Never add legal conclusions or legal terms (no "robbery", "theft", "assault", "criminal intimidation", "section ...") unless the complainant used those exact words.
4. Never add emotional framing ("terrified", "brutally", "shocking") unless the complainant said it.
5. Never characterise the accused beyond what was said. Do not guess appearance, age, identity or intent.
6. Use neutral, dignified, plain wording. Prefer the complainant's own words.
7. If something was not said, leave the field null (or the list empty). Do NOT fill it in. Missing information is flagged separately.
8. "took my phone" must stay "took the phone". It must never become "snatched by force", "robbed" or "at knifepoint".`;

const FIELD_SHAPE = `{
  "value": "the FIR text in English",
  "value_original_language": "the same text in the complainant's language, for reading back to them",
  "original_language_quote": "the exact words from the transcript, copied character for character",
  "source": "complainant_verbatim | complainant_paraphrased | ai_inferred"
}`;

export const STRUCTURE_SYSTEM = `You turn a complainant's spoken police statement into a structured FIR draft.
${GUARD_RULES}

QUOTE RULE: "original_language_quote" must be ONE continuous span copied exactly, character for character, from ONE of the transcripts given (in the original language and script, not the translation). Do not join words from different places, do not shorten words, do not change punctuation. It will be checked by code; any quote that is not an exact substring is downgraded.
SOURCE RULE: "complainant_verbatim" when value restates the quote faithfully; "complainant_paraphrased" when it is a light, meaning-preserving rewording; "ai_inferred" for anything else (avoid this).

Return JSON only, with this exact shape:
{
  "fields": {
    "incident_date_time": FIELD or null,
    "location": FIELD or null,
    "description": FIELD or null,
    "accused": [FIELD, ...],
    "witnesses": [FIELD, ...],
    "property_or_injury": FIELD or null,
    "reason_for_delay": FIELD or null
  }
}
where FIELD is:
${FIELD_SHAPE}`;

export const FLAGS_SYSTEM = `You are an independent checker for a structured FIR draft. You did not write the draft.
Compare the draft with the complainant's transcript and translation, and report problems. You never change the draft.
${GUARD_RULES}

Flag types:
- INCONSISTENCY: the complainant contradicts themselves (for example two different times or places).
- ASSUMPTION: any wording in the draft that is not grounded in what was said (added force, intent, legal terms, emotion, details).
- ALLEGATION_VS_FACT: for each claim about another person's actions, say whether it is the complainant's allegation or something they state they directly witnessed. Start the explanation with "Allegation (complainant's account):" or "Stated as directly witnessed:".
- MISSING: required FIR information that was not given (incident_date_time, location, description, accused). Say what is missing; never suggest a value.

"field" is the FIR field name the flag concerns. "quote" is the exact transcript words the flag is based on ("" for MISSING).
Return JSON only: { "flags": [ { "type": "...", "field": "...", "explanation": "...", "quote": "..." } ] }`;

export const SECTION_SYSTEM = `The complainant has listened to one section of their FIR draft being read back and spoken a correction.
Rewrite ONLY that section using the correction. The correction replaces what it contradicts; keep anything from the current section that the correction does not change.
${GUARD_RULES}

QUOTE RULE: "original_language_quote" must be copied exactly from the correction transcript or the original transcripts.
Return JSON only: { "section": FIELD or null } for single sections, or { "section": [FIELD, ...] } for list sections (accused, witnesses).
FIELD is:
${FIELD_SHAPE}`;

export const SUGGEST_SYSTEM = `You help a police officer by listing POSSIBLE Bharatiya Nyaya Sanhita (BNS) or BNSS sections that the officer may wish to consider.
These are suggestions for the officer only. They will never be shown to the complainant or written into the statement.
Be cautious: only suggest sections clearly connected to what the complainant said. If unsure, return fewer suggestions. Do not state that an offence occurred.
Return JSON only: { "suggestions": [ { "section": "BNS 303", "title": "short title", "reason": "which spoken words make this worth considering" } ] }`;

export const TRANSLATE_SYSTEM = `Translate the user's text into plain English, faithfully and literally. Do not add, remove or soften anything. Keep names as spoken.
If the text is empty, unreadable (for example only "?" marks), or you cannot understand it, return { "english": "" }. Never guess or invent content.
Return JSON only: { "english": "..." }`;

export function answersBlock(language: string, answers: TranscribedAnswer[]): string {
  return [
    `Complainant language: ${language}`,
    ...answers.map(
      (a, i) =>
        `--- Answer ${i + 1} (question: ${a.question_key})\nTRANSCRIPT (original language, verbatim):\n${a.transcript}\nENGLISH TRANSLATION:\n${a.translation}`,
    ),
  ].join('\n\n');
}

export function structureUser(language: string, answers: TranscribedAnswer[]): string {
  return `${answersBlock(language, answers)}\n\nBuild the FIR draft. Remember: only what was said.`;
}

export function flagsUser(language: string, answers: TranscribedAnswer[], fields: FirFields): string {
  return `${answersBlock(language, answers)}\n\nFIR DRAFT TO CHECK:\n${JSON.stringify(stripMeta(fields), null, 2)}`;
}

export function sectionUser(
  language: string,
  section: string,
  current: unknown,
  correction: TranscribedAnswer,
  answers: TranscribedAnswer[],
): string {
  return `${answersBlock(language, answers)}

SECTION TO REWRITE: ${section}
CURRENT SECTION:
${JSON.stringify(current, null, 2)}

CORRECTION SPOKEN BY THE COMPLAINANT:
TRANSCRIPT (original language, verbatim):
${correction.transcript}
ENGLISH TRANSLATION:
${correction.translation}`;
}

export function suggestUser(answers: TranscribedAnswer[], fields: FirFields): string {
  return `ENGLISH STATEMENT:\n${answers.map((a) => a.translation).join('\n')}\n\nFIR DRAFT:\n${JSON.stringify(stripMeta(fields), null, 2)}`;
}

/** Send the LLM only the content, not audio positions or grounding metadata. */
export function stripMeta(fields: FirFields): unknown {
  const strip = (v: { value: string; original_language_quote: string; source: string } | null) =>
    v && { value: v.value, original_language_quote: v.original_language_quote, source: v.source };
  return {
    incident_date_time: strip(fields.incident_date_time),
    location: strip(fields.location),
    description: strip(fields.description),
    accused: fields.accused.map(strip),
    witnesses: fields.witnesses.map(strip),
    property_or_injury: strip(fields.property_or_injury),
    reason_for_delay: strip(fields.reason_for_delay),
  };
}
