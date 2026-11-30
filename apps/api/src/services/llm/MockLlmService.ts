// Demo Mode LLM (SRS-D-001, SRS-D-002). There is no network and no key.
// - structure: extractive. Each answer's own masked words fill the field its question
//   asks about. Seed cases may add scripted overrides that deliberately misbehave
//   (case 1 embellishes 'took my phone'), to show the guardrails catching it.
// - flag: scripted flags for the seed cases, plus allegation labels for each accused entry.
// Output still goes through zod validation and the guardrails, exactly like a real provider.
import { FIELD_NAMES, LIST_FIELDS, type FirFieldValue } from '@nyaya/shared';
import { fieldForSegment } from '../../domain/fieldMap.js';
import { getDemoCase } from '../../demo/cases.js';
import type { FlagRequest, LlmCall, LlmSegmentInput, LlmService, StructureRequest } from './LlmService.js';
import { buildFlagPrompt, buildStructurePrompt } from './prompts.js';

function entryFrom(s: LlmSegmentInput): FirFieldValue {
  return {
    value: s.masked_translation,
    original_language_quote: s.masked_transcript,
    source: 'complainant_verbatim',
    segment_id: s.segment_id,
    audio_timestamp: '00:00', // per-answer segments give a coarse offset (core technique 8)
  };
}

export class MockLlmService implements LlmService {
  readonly provider = 'mock';

  async structure(req: StructureRequest): Promise<LlmCall> {
    const out: Record<string, unknown> = {};
    const fields = req.only_section ? [req.only_section] : FIELD_NAMES;
    for (const f of fields) out[f] = (LIST_FIELDS as readonly string[]).includes(f) ? [] : null;

    const questionOf = new Map(req.segments.map((x) => [x.segment_id, x.question_id]));
    for (const s of req.segments) {
      if (!s.masked_transcript.trim()) continue;
      const field = fieldForSegment(s, req.only_section);
      if (!field || !(field in out)) continue;
      if (Array.isArray(out[field])) {
        // A repeated answer to the same question (after a network drop, SRS-C-016) replaces the earlier one.
        const list = out[field] as FirFieldValue[];
        const prev = list.findIndex((e) => questionOf.get(e.segment_id) === s.question_id && s.kind !== 'correction');
        if (prev >= 0) list.splice(prev, 1);
        list.push(entryFrom(s));
      } else if (out[field] === null || questionOf.get((out[field] as FirFieldValue).segment_id) === s.question_id) {
        out[field] = entryFrom(s);
      }
    }

    const demo = getDemoCase(req.demo_case_id);
    if (demo && !req.only_section) {
      for (const [field, o] of Object.entries(demo.llm_script.overrides)) {
        const seg = req.segments.find((s) => s.question_id === o!.question);
        if (!seg) continue;
        const v: FirFieldValue = {
          value: o!.value,
          original_language_quote: o!.original_language_quote,
          source: o!.source,
          segment_id: seg.segment_id,
          audio_timestamp: '00:00',
        };
        out[field] = Array.isArray(out[field]) ? [v] : v;
      }
    }
    return { provider: this.provider, request: buildStructurePrompt(req), output: out };
  }

  async flag(req: FlagRequest): Promise<LlmCall> {
    const flags: unknown[] = [];
    const demo = getDemoCase(req.demo_case_id);
    for (const f of demo?.llm_script.flags ?? []) {
      if (f.only_if_field_quote_contains && f.field) {
        const v = req.draft[f.field];
        const quotes = (Array.isArray(v) ? v : v ? [v] : []).map((x) => x.original_language_quote);
        if (!quotes.some((q) => q.includes(f.only_if_field_quote_contains!))) continue;
      }
      flags.push({ type: f.type, field: f.field, explanation: f.explanation, quote: f.quote });
    }
    for (const a of req.draft.accused ?? []) {
      flags.push({
        type: 'ALLEGATION_VS_FACT',
        field: 'accused',
        explanation: "Allegation (complainant's account). Not independently verified.",
        quote: a.original_language_quote,
      });
    }
    return { provider: this.provider, request: buildFlagPrompt(req), output: { flags } };
  }
}
