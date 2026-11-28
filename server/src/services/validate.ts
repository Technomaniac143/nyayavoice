import type { FieldValue, FirFields, Flag, LegalSuggestion, Source } from '../types.ts';
import { FLAG_TYPES, SINGLE_FIELDS, LIST_FIELDS, emptyFields } from '../types.ts';

/** Schema validation for LLM output (SRS-L-006). Throws ValidationError on bad shape. */
export class ValidationError extends Error {}

const SOURCES: Source[] = ['complainant_verbatim', 'complainant_paraphrased', 'ai_inferred'];

export function parseJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try {
    return JSON.parse(trimmed);
  } catch {
    throw new ValidationError('LLM did not return valid JSON');
  }
}

function str(v: unknown, path: string, allowEmpty = true): string {
  if (typeof v !== 'string') throw new ValidationError(`${path} must be a string`);
  if (!allowEmpty && !v.trim()) throw new ValidationError(`${path} must not be empty`);
  return v;
}

export function validateFieldValue(raw: unknown, path: string): FieldValue {
  if (!raw || typeof raw !== 'object') throw new ValidationError(`${path} must be an object`);
  const r = raw as Record<string, unknown>;
  const source = str(r.source, `${path}.source`) as Source;
  if (!SOURCES.includes(source)) throw new ValidationError(`${path}.source is invalid: ${source}`);
  return {
    value: str(r.value, `${path}.value`, false),
    value_original_language: str(r.value_original_language ?? '', `${path}.value_original_language`),
    original_language_quote: str(r.original_language_quote ?? '', `${path}.original_language_quote`),
    source,
    audio_timestamp: null,
    recording_id: null,
    start_sec: null,
    end_sec: null,
    grounded: false,
  };
}

export function validateFields(raw: unknown): FirFields {
  if (!raw || typeof raw !== 'object') throw new ValidationError('fields must be an object');
  const r = ((raw as Record<string, unknown>).fields ?? raw) as Record<string, unknown>;
  const out = emptyFields();
  for (const k of SINGLE_FIELDS) {
    const v = r[k];
    out[k] = v == null ? null : validateFieldValue(v, k);
  }
  for (const k of LIST_FIELDS) {
    const v = r[k] ?? [];
    if (!Array.isArray(v)) throw new ValidationError(`${k} must be an array`);
    out[k] = v.map((item, i) => validateFieldValue(item, `${k}[${i}]`));
  }
  return out;
}

export function validateSection(raw: unknown, isList: boolean): FieldValue | FieldValue[] | null {
  const r = (raw as Record<string, unknown>)?.section ?? raw;
  if (isList) {
    if (!Array.isArray(r)) throw new ValidationError('section must be an array');
    return r.map((v, i) => validateFieldValue(v, `section[${i}]`));
  }
  return r == null ? null : validateFieldValue(r, 'section');
}

export function validateFlags(raw: unknown): Flag[] {
  const arr = (raw as Record<string, unknown>)?.flags ?? raw;
  if (!Array.isArray(arr)) throw new ValidationError('flags must be an array');
  return arr.map((f, i) => {
    const r = f as Record<string, unknown>;
    const type = str(r.type, `flags[${i}].type`) as Flag['type'];
    if (!FLAG_TYPES.includes(type)) throw new ValidationError(`flags[${i}].type is invalid`);
    return {
      type,
      field: str(r.field, `flags[${i}].field`),
      explanation: str(r.explanation, `flags[${i}].explanation`, false),
      quote: str(r.quote ?? '', `flags[${i}].quote`),
    };
  });
}

export function validateSuggestions(raw: unknown): LegalSuggestion[] {
  const arr = (raw as Record<string, unknown>)?.suggestions ?? raw;
  if (!Array.isArray(arr)) throw new ValidationError('suggestions must be an array');
  return arr.map((s, i) => {
    const r = s as Record<string, unknown>;
    return {
      section: str(r.section, `suggestions[${i}].section`, false),
      title: str(r.title ?? '', `suggestions[${i}].title`),
      reason: str(r.reason ?? '', `suggestions[${i}].reason`),
    };
  });
}

export function validateTranslation(raw: unknown): string {
  return str((raw as Record<string, unknown>)?.english, 'english');
}
