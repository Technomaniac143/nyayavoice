// JSON Schemas sent to the LLM to constrain its output (SRS-L-006). Only keywords that Gemini
// enforces are used: type, properties, required, additionalProperties, enum, items, anyOf, and
// type arrays for null. The server still validates every response with zod
// (guardrails/schema.ts), because constrained output can be well-formed and still wrong.
import { FIELD_NAMES, FIELD_SOURCES, FLAG_TYPES, LIST_FIELDS, type FieldName } from '@nyaya/shared';

const fieldValue = {
  type: 'object',
  properties: {
    value: { type: 'string', description: 'English text for the FIR draft, using the words of the masked_translation.' },
    original_language_quote: {
      type: 'string',
      description: "Copied character-for-character from the masked_transcript of the segment in segment_id.",
    },
    source: { type: 'string', enum: FIELD_SOURCES },
    segment_id: { type: 'string', description: 'The segment_id the quote comes from.' },
    audio_timestamp: { type: 'string', description: 'Always "00:00". The server fills this in from the audio.' },
  },
  required: ['value', 'original_language_quote', 'source', 'segment_id', 'audio_timestamp'],
  additionalProperties: false,
} as const;

export function structureJsonSchema(fields: FieldName[] = FIELD_NAMES) {
  const properties: Record<string, unknown> = {};
  for (const f of fields) {
    properties[f] = (LIST_FIELDS as readonly string[]).includes(f)
      ? { type: 'array', items: fieldValue }
      : { anyOf: [fieldValue, { type: 'null' }] };
  }
  // Every key is required (null or [] when not given). That keeps the schema small for the
  // constrained decoder, and means "missing" is an explicit choice by the model.
  return { type: 'object', properties, required: fields, additionalProperties: false };
}

export const flagsJsonSchema = {
  type: 'object',
  properties: {
    flags: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: FLAG_TYPES },
          field: { type: ['string', 'null'], description: `One of: ${FIELD_NAMES.join(', ')}; or null for the whole statement.` },
          explanation: { type: 'string', description: 'Short, neutral English explanation for the officer.' },
          quote: { type: ['string', 'null'], description: 'An exact quote from a masked_transcript, or null.' },
        },
        required: ['type', 'field', 'explanation', 'quote'],
        additionalProperties: false,
      },
    },
  },
  required: ['flags'],
  additionalProperties: false,
} as const;
