import type { FieldValue, FirFields, Segment } from '../types.ts';
import { ALL_FIELDS, isListField } from '../types.ts';
import { toMmSs } from '../util/mask.ts';

/**
 * Grounding check (SRS-L-007): every `original_language_quote` must appear, character for
 * character, inside a verbatim transcript. Only Unicode normalisation (NFC), letter case (Latin only;
 * Indian scripts have none), punctuation and whitespace runs are ignored (speech-to-text often drops punctuation, and LLMs swap look-alikes
 * such as '।' and '。'); every letter, mark and digit must match. A field that fails is downgraded to `ai_inferred` and marked `grounded: false`.
 * The audio position is worked out here from the transcript, never trusted from the LLM.
 */

export interface GroundingSource {
  recording_id: string;
  transcript: string;
  segments: Segment[];
  duration_sec: number | null;
}

export function normalise(s: string): string {
  return s.normalize('NFC').toLowerCase().replace(/[\p{P}\p{S}]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

export interface QuoteLocation {
  recording_id: string;
  start_sec: number;
  end_sec: number;
}

export function locateQuote(quote: string, sources: GroundingSource[]): QuoteLocation | null {
  const q = normalise(quote);
  if (!q) return null;
  for (const src of sources) {
    const text = normalise(src.transcript);
    const idx = text.indexOf(q);
    if (idx < 0) continue;
    return { recording_id: src.recording_id, ...timeRange(src, q, idx, text.length) };
  }
  return null;
}

function timeRange(src: GroundingSource, q: string, idxInTranscript: number, transcriptLen: number) {
  // Prefer real segment timings: find the segments that the quote spans.
  const segs = src.segments.filter((s) => s.text.trim());
  if (segs.length) {
    let joined = '';
    const bounds: { from: number; to: number; seg: Segment }[] = [];
    for (const seg of segs) {
      const t = normalise(seg.text);
      const from = joined ? joined.length + 1 : 0;
      joined = joined ? `${joined} ${t}` : t;
      bounds.push({ from, to: joined.length, seg });
    }
    const idx = joined.indexOf(q);
    if (idx >= 0) {
      const end = idx + q.length;
      const first = bounds.find((b) => b.to > idx) ?? bounds[0];
      const last = [...bounds].reverse().find((b) => b.from < end) ?? bounds[bounds.length - 1];
      return { start_sec: first.seg.start, end_sec: Math.max(last.seg.end, first.seg.start) };
    }
  }
  // Fallback: estimate the position proportionally inside the recording.
  const dur = src.duration_sec ?? 0;
  const len = Math.max(1, transcriptLen);
  return { start_sec: (dur * idxInTranscript) / len, end_sec: (dur * (idxInTranscript + q.length)) / len };
}

export function groundValue(v: FieldValue, sources: GroundingSource[]): FieldValue {
  if (v.source === 'officer_entered') return v;
  const loc = locateQuote(v.original_language_quote ?? '', sources);
  if (!loc) {
    return {
      ...v,
      source: 'ai_inferred',
      grounded: false,
      recording_id: null,
      start_sec: null,
      end_sec: null,
      audio_timestamp: null,
    };
  }
  return {
    ...v,
    grounded: true,
    recording_id: loc.recording_id,
    start_sec: round1(loc.start_sec),
    end_sec: round1(loc.end_sec),
    audio_timestamp: toMmSs(loc.start_sec),
  };
}

export function groundFields(fields: FirFields, sources: GroundingSource[]): FirFields {
  const out = { ...fields } as FirFields;
  for (const key of ALL_FIELDS) {
    if (isListField(key)) {
      out[key] = fields[key].filter((v) => v.value?.trim()).map((v) => groundValue(v, sources));
    } else {
      const v = fields[key];
      out[key] = v && v.value?.trim() ? groundValue(v, sources) : null;
    }
  }
  return out;
}

/** Share of non-officer values whose quote is grounded (target: 100%). */
export function groundingRate(fields: FirFields): { grounded: number; total: number } {
  let grounded = 0;
  let total = 0;
  for (const key of ALL_FIELDS) {
    const vals = isListField(key) ? fields[key] : fields[key] ? [fields[key]!] : [];
    for (const v of vals) {
      if (v.source === 'officer_entered') continue;
      total += 1;
      if (v.grounded) grounded += 1;
    }
  }
  return { grounded, total };
}

const round1 = (n: number) => Math.round(n * 10) / 10;
