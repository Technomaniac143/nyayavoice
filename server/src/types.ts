export type Source =
  | 'complainant_verbatim'
  | 'complainant_paraphrased'
  | 'ai_inferred'
  | 'officer_entered';

/** One value in the FIR draft. Every value is traceable to what was said. */
export interface FieldValue {
  value: string; // English, as placed in the FIR draft
  value_original_language: string; // the same value in the complainant's language, used for read-back
  original_language_quote: string; // exact words spoken
  source: Source;
  audio_timestamp: string | null; // mm:ss inside the recording
  recording_id: string | null;
  start_sec: number | null;
  end_sec: number | null;
  grounded: boolean; // quote found verbatim in a transcript
  officer_edited?: boolean;
}

export const SINGLE_FIELDS = [
  'incident_date_time',
  'location',
  'description',
  'property_or_injury',
  'reason_for_delay',
] as const;
export const LIST_FIELDS = ['accused', 'witnesses'] as const;
export const ALL_FIELDS = [
  'incident_date_time',
  'location',
  'description',
  'accused',
  'witnesses',
  'property_or_injury',
  'reason_for_delay',
] as const;

export type SingleField = (typeof SINGLE_FIELDS)[number];
export type ListField = (typeof LIST_FIELDS)[number];
export type FieldKey = (typeof ALL_FIELDS)[number];

export interface FirFields {
  incident_date_time: FieldValue | null;
  location: FieldValue | null;
  description: FieldValue | null;
  accused: FieldValue[];
  witnesses: FieldValue[];
  property_or_injury: FieldValue | null;
  reason_for_delay: FieldValue | null;
}

export const FLAG_TYPES = ['INCONSISTENCY', 'ASSUMPTION', 'ALLEGATION_VS_FACT', 'MISSING'] as const;
export type FlagType = (typeof FLAG_TYPES)[number];

export interface Flag {
  type: FlagType;
  field: string;
  explanation: string;
  quote: string;
}

export interface LegalSuggestion {
  section: string;
  title: string;
  reason: string;
}

export const QUESTION_KEYS = ['what', 'when', 'where', 'who', 'harm', 'witnesses'] as const;
export type QuestionKey = (typeof QUESTION_KEYS)[number] | 'free';

/** A piece of transcript with its position (seconds) inside one recording. */
export interface Segment {
  start: number;
  end: number;
  text: string;
}

export interface TranscribedAnswer {
  recording_id: string;
  question_key: string;
  transcript: string;
  translation: string;
  segments: Segment[];
}

export function emptyFields(): FirFields {
  return {
    incident_date_time: null,
    location: null,
    description: null,
    accused: [],
    witnesses: [],
    property_or_injury: null,
    reason_for_delay: null,
  };
}

export function isListField(k: string): k is ListField {
  return (LIST_FIELDS as readonly string[]).includes(k);
}
export function isFieldKey(k: string): k is FieldKey {
  return (ALL_FIELDS as readonly string[]).includes(k);
}
