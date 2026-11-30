// Schema validation of LLM output (SRS-L-006). LLM output is untrusted until it passes.
import { z } from 'zod';
import { FIELD_NAMES, FIELD_SOURCES, FLAG_TYPES, type FieldName, type StructuredDraft } from '@nyaya/shared';

export const FirFieldValueSchema = z.object({
  value: z.string().trim().min(1),
  original_language_quote: z.string().min(1),
  source: z.enum(FIELD_SOURCES as [string, ...string[]]),
  segment_id: z.string().min(1),
  audio_timestamp: z.string().regex(/^\d{2,3}:[0-5]\d$/),
});

// Every key is REQUIRED: null (or []) means 'not given'. If keys were optional, a reply with
// no fields at all (e.g. prose instead of JSON) would pass as an empty draft and silently
// mark everything MISSING, instead of being retried and then reported (SRS-L-006).
const scalar = FirFieldValueSchema.nullable();
const list = z.array(FirFieldValueSchema);

export const StructureOutputSchema = z.object({
  incident_date_time: scalar,
  location: scalar,
  description: scalar,
  property_or_injury: scalar,
  reason_for_delay: scalar,
  accused: list,
  witnesses: list,
});

export const FlagsOutputSchema = z.object({
  flags: z.array(
    z.object({
      type: z.enum(FLAG_TYPES as [string, ...string[]]),
      field: z.enum(FIELD_NAMES as [string, ...string[]]).nullable(),
      explanation: z.string().min(1),
      quote: z.string().nullable(),
    }),
  ),
});

export class LlmOutputInvalidError extends Error {
  constructor(pass: string, detail: string) {
    super(`LLM ${pass} output failed schema validation: ${detail}`);
    this.name = 'LlmOutputInvalidError';
  }
}

export function parseStructureOutput(raw: unknown, onlySection?: FieldName): StructuredDraft {
  const schema = onlySection ? StructureOutputSchema.pick({ [onlySection]: true } as any) : StructureOutputSchema;
  const r = schema.safeParse(raw);
  if (!r.success) throw new LlmOutputInvalidError('structure', r.error.message);
  const d = r.data as StructuredDraft;
  if (onlySection) return { [onlySection]: d[onlySection] } as StructuredDraft;
  return d;
}

export function parseFlagsOutput(raw: unknown) {
  const r = FlagsOutputSchema.safeParse(raw);
  if (!r.success) throw new LlmOutputInvalidError('flag', r.error.message);
  return r.data.flags as { type: (typeof FLAG_TYPES)[number]; field: FieldName | null; explanation: string; quote: string | null }[];
}
