// SRS-L-006, SRS-L-007, SRS-M-005, SRS-F-003, SRS-F-005, SRS-N-006/007: the LLM never adds
// what the complainant did not say.
import { describe, expect, it } from 'vitest';
import { applyGuardrails, unsupportedWords } from '../src/guardrails/grounding.js';
import { missingFlags } from '../src/guardrails/rules.js';
import { LlmOutputInvalidError, parseStructureOutput } from '../src/guardrails/schema.js';
import type { LlmSegmentInput } from '../src/services/llm/LlmService.js';

const harm: LlmSegmentInput = {
  segment_id: 'seg-harm',
  question_id: 'harm',
  kind: 'answer',
  masked_transcript: 'उसने मेरा फ़ोन ले लिया। मुझे चोट नहीं आई।',
  masked_translation: 'He took my phone. I was not hurt.',
};
const who: LlmSegmentInput = {
  segment_id: 'seg-who',
  question_id: 'who',
  kind: 'answer',
  masked_transcript: 'ठेकेदार [PERSON_1]।',
  masked_translation: 'The contractor [PERSON_1].',
};
const segs = [harm, who];
const field = (over: Partial<Record<string, string>>) => ({
  value: 'He took my phone.',
  original_language_quote: 'उसने मेरा फ़ोन ले लिया।',
  source: 'complainant_verbatim' as const,
  segment_id: 'seg-harm',
  audio_timestamp: '00:00',
  ...over,
});

describe('grounding and the no-addition check', () => {
  it('keeps a field whose quote is grounded and whose wording was spoken', () => {
    const r = applyGuardrails({ property_or_injury: field({}) }, segs);
    expect(r.flags).toEqual([]);
    expect(r.draft.property_or_injury?.value).toBe('He took my phone.');
  });

  it('rejects a quote that is not an exact substring of the masked transcript (SRS-L-007)', () => {
    const r = applyGuardrails(
      { property_or_injury: field({ original_language_quote: 'उसने चाकू दिखाकर मेरा फ़ोन लूट लिया।' }) },
      segs,
    );
    expect(r.flags).toHaveLength(1);
    expect(r.flags[0]).toMatchObject({ type: 'ASSUMPTION', field: 'property_or_injury', origin: 'grounding' });
    // The field falls back to the complainant's own words, not the altered quote.
    expect(r.draft.property_or_injury).toMatchObject({
      value: harm.masked_translation,
      original_language_quote: harm.masked_transcript,
      source: 'complainant_verbatim',
    });
  });

  it('rejects embellished wording even when the quote is grounded ("robbed at knifepoint", SRS-F-003)', () => {
    const r = applyGuardrails(
      { property_or_injury: field({ value: 'The contractor robbed him of his phone at knifepoint.' }) },
      segs,
    );
    expect(r.flags[0].type).toBe('ASSUMPTION');
    expect(r.flags[0].explanation).toMatch(/"robbed".*"knifepoint"/);
    expect(JSON.stringify(r.draft)).not.toMatch(/knifepoint|robbed/);
  });

  it('allows neutral reporting words and inflections of spoken words', () => {
    expect(unsupportedWords("The complainant's phone was taken.", ['He took my phone'])).toEqual(['taken']);
    expect(unsupportedWords('The complainant stated he took the phones', ['He took my phone'])).toEqual([]);
  });

  it('rejects a placeholder that was never issued (SRS-M-005)', () => {
    const r = applyGuardrails(
      {
        accused: [
          {
            value: 'The contractor [PERSON_2].',
            original_language_quote: 'ठेकेदार [PERSON_1]।',
            source: 'complainant_verbatim',
            segment_id: 'seg-who',
            audio_timestamp: '00:00',
          },
        ],
      },
      segs,
    );
    expect(r.flags[0]).toMatchObject({ type: 'ASSUMPTION', origin: 'placeholder_check' });
    expect(r.flags[0].explanation).not.toContain('[PERSON_2]');
    expect(r.draft.accused).toEqual([expect.objectContaining({ value: 'The contractor [PERSON_1].' })]);
  });

  it('rejects a field citing a segment that does not exist', () => {
    const r = applyGuardrails({ location: field({ segment_id: 'nope' }) }, segs);
    expect(r.flags[0].origin).toBe('grounding');
    expect(r.draft.location).toBeNull(); // no 'where' answer exists, so the field stays empty
  });

  it('flags missing required fields and never fills them (SRS-F-005)', () => {
    const flags = missingFlags({ description: field({}), accused: [] });
    expect(flags.map((f) => f.field).sort()).toEqual(['accused', 'incident_date_time', 'location']);
    expect(flags.every((f) => f.type === 'MISSING' && f.quote === null)).toBe(true);
  });

  it('validates LLM output against the schema (SRS-L-006)', () => {
    expect(() => parseStructureOutput({ location: { value: 'x' } })).toThrow(LlmOutputInvalidError);
    expect(() => parseStructureOutput({ location: field({ source: 'made_up' }) })).toThrow(LlmOutputInvalidError);
    const full = { incident_date_time: null, location: field({}), description: null, property_or_injury: null, reason_for_delay: null, accused: [], witnesses: [] };
    expect(parseStructureOutput({ ...full, extra_key: 1 })).not.toHaveProperty('extra_key');
    // A reply missing fields is invalid, not an empty draft:
    expect(() => parseStructureOutput({ location: field({}) })).toThrow(LlmOutputInvalidError);
    expect(() => parseStructureOutput({})).toThrow(LlmOutputInvalidError);
    // A correction only needs its own section:
    expect(parseStructureOutput({ location: field({}) }, 'location')).toHaveProperty('location');
  });
});
