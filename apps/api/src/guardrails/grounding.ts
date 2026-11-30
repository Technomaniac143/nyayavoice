// Code-level guardrails on the LLM's structured draft. These enforce the rule "the LLM never
// adds anything the complainant did not say". Every check runs on MASKED text, so masking and
// grounding do not fight each other (core technique 6).
//
// For every field entry:
//   1. its segment_id must be one of the segments sent to the LLM;
//   2. every placeholder must have appeared in the masked input (SRS-M-005);
//   3. original_language_quote must be an exact substring of that segment's masked
//      transcript (SRS-L-007);
//   4. no-addition check: every content word of the English value must appear in what the
//      complainant said (the masked English translations). This catches a grounded quote
//      under embellished wording, such as "took my phone" written up as "robbed at
//      knifepoint" (SRS-F-003, SRS-N-007).
//
// SRS-L-007 allows either downgrading to ai_inferred or rejecting. We always REJECT: the
// ungrounded wording never enters the draft. The field falls back to the complainant's own
// words from the segment that answers it, or is left empty. An ASSUMPTION flag tells the
// officer what was removed (SRS-F-007: flags advise; the officer decides).
import { LIST_FIELDS, type FieldName, type FirFieldValue, type FlagType, type StructuredDraft } from '@nyaya/shared';
import { PLACEHOLDER_RE } from '../services/masking/MaskingService.js';
import { fieldForSegment } from '../domain/fieldMap.js';
import type { LlmSegmentInput } from '../services/llm/LlmService.js';

export interface GuardFlag {
  type: FlagType;
  field: FieldName | null;
  explanation: string;
  quote: string | null;
  origin: 'grounding' | 'placeholder_check' | 'rules' | 'flag_pass';
}

export interface GuardResult {
  draft: StructuredDraft;
  flags: GuardFlag[];
}

// Function words and neutral reporting words a faithful English rendering may add.
const ALLOWED_WORDS = new Set(
  `a an the and or but nor of to in on at by for with from into onto about as than then so
  is are was were be been being am has have had having do does did done not no
  i me my mine we us our he him his she her hers it its they them their theirs you your
  this that these those there here who whom whose which what when where how
  complainant complainants complainant's stated states said says reported reports reportedly
  according per also`.split(/\s+/),
);

const WORD_RE = /[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu;

/** Crude inflection variants, so 'phones'/'phone' and 'stated'/'state' match. */
function variants(w: string): string[] {
  w = w.replace(/'s$/, '');
  const out = [w];
  for (const suf of ['ing', 'ed', 'es', 's', 'd']) {
    if (w.length > suf.length + 2 && w.endsWith(suf)) {
      const base = w.slice(0, -suf.length);
      out.push(base);
      if (suf === 'ing' || suf === 'ed') out.push(base + 'e');
    }
  }
  return out;
}

function contentWords(text: string): string[] {
  return (text.replace(PLACEHOLDER_RE, ' ').toLowerCase().match(WORD_RE) ?? []).filter(
    (w) => !ALLOWED_WORDS.has(w),
  );
}

/** Content words in `value` that appear nowhere in what the complainant said. */
export function unsupportedWords(value: string, spokenEnglish: string[]): string[] {
  const corpus = new Set<string>();
  for (const t of spokenEnglish) for (const w of contentWords(t)) for (const v of variants(w)) corpus.add(v);
  return [...new Set(contentWords(value).filter((w) => !variants(w).some((v) => corpus.has(v))))];
}

function placeholdersIn(s: string): string[] {
  return s.match(PLACEHOLDER_RE) ?? [];
}

/** Remove placeholders the input never contained, so an explanation can never leak or crash unmasking. */
function scrubUnknown(s: string, allowed: Set<string>) {
  return s.replace(PLACEHOLDER_RE, (p) => (allowed.has(p) ? p : '[unknown placeholder]'));
}

export function checkEntry(
  e: FirFieldValue,
  segments: Map<string, LlmSegmentInput>,
  allowed: Set<string>,
  spokenEnglish: string[],
): { ok: true } | { ok: false; origin: GuardFlag['origin']; reason: string } {
  const seg = segments.get(e.segment_id);
  if (!seg) return { ok: false, origin: 'grounding', reason: `it cites a segment (${e.segment_id}) that does not exist` };
  const unknown = [...placeholdersIn(e.value), ...placeholdersIn(e.original_language_quote)].filter(
    (p) => !allowed.has(p),
  );
  if (unknown.length) {
    return { ok: false, origin: 'placeholder_check', reason: `it contains placeholders that were never issued` };
  }
  if (!seg.masked_transcript.includes(e.original_language_quote)) {
    return { ok: false, origin: 'grounding', reason: 'its quote is not an exact part of what the complainant said' };
  }
  const extra = unsupportedWords(e.value, spokenEnglish);
  if (extra.length) {
    return {
      ok: false,
      origin: 'grounding',
      reason: `it uses words the complainant did not say: ${extra.map((w) => `"${w}"`).join(', ')}`,
    };
  }
  return { ok: true };
}

/** The complainant's own words for a field: the full masked answer to the question that asks about it. */
function groundedExtract(field: FieldName, preferred: string | null, segments: LlmSegmentInput[], onlySection?: FieldName) {
  const candidates = segments.filter(
    (s) => s.masked_transcript.trim() && fieldForSegment(s, onlySection) === field,
  );
  const seg = candidates.find((s) => s.segment_id === preferred) ?? candidates[0];
  if (!seg) return null;
  return {
    value: seg.masked_translation,
    original_language_quote: seg.masked_transcript,
    source: 'complainant_verbatim',
    segment_id: seg.segment_id,
    audio_timestamp: '00:00',
  } satisfies FirFieldValue;
}

export function applyGuardrails(
  draft: StructuredDraft,
  segmentList: LlmSegmentInput[],
  onlySection?: FieldName,
): GuardResult {
  const segments = new Map(segmentList.map((s) => [s.segment_id, s]));
  const allowed = new Set(
    segmentList.flatMap((s) => [...placeholdersIn(s.masked_transcript), ...placeholdersIn(s.masked_translation)]),
  );
  const spokenEnglish = segmentList.map((s) => s.masked_translation);
  const out: StructuredDraft = {};
  const flags: GuardFlag[] = [];

  for (const [field, raw] of Object.entries(draft) as [FieldName, unknown][]) {
    const isList = (LIST_FIELDS as readonly string[]).includes(field);
    const entries = (isList ? (raw as FirFieldValue[] | undefined) ?? [] : raw ? [raw as FirFieldValue] : []) as FirFieldValue[];
    const kept: FirFieldValue[] = [];
    for (const e of entries) {
      const r = checkEntry(e, segments, allowed, spokenEnglish);
      if (r.ok) {
        kept.push(e);
        continue;
      }
      const fallback = groundedExtract(field, e.segment_id, segmentList, onlySection);
      const already = fallback && kept.some((k) => k.segment_id === fallback.segment_id && k.value === fallback.value);
      if (fallback && !already) kept.push(fallback);
      flags.push({
        type: 'ASSUMPTION',
        field,
        origin: r.origin,
        quote: scrubUnknown(e.original_language_quote, allowed),
        explanation:
          `The draft wording "${scrubUnknown(e.value, allowed)}" was removed because ${r.reason}. ` +
          (fallback && !already
            ? "The complainant's own words were used instead."
            : 'The field was left as the complainant gave it.'),
      });
    }
    if (isList) (out as Record<string, unknown>)[field] = kept;
    else (out as Record<string, unknown>)[field] = kept[0] ?? null;
  }
  return { draft: out, flags };
}
