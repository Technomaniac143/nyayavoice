// Shared types and constants for NyayaVoice (API + web).
// Field schema follows SRS section 11.2; flags follow SRS section 6.

/** The nine supported languages (SRS-C-001). */
export const LANGUAGES = [
  { code: 'ta', bcp47: 'ta-IN', english: 'Tamil', native: 'தமிழ்', greeting: 'வணக்கம்' },
  { code: 'hi', bcp47: 'hi-IN', english: 'Hindi', native: 'हिन्दी', greeting: 'नमस्ते' },
  { code: 'te', bcp47: 'te-IN', english: 'Telugu', native: 'తెలుగు', greeting: 'నమస్కారం' },
  { code: 'bn', bcp47: 'bn-IN', english: 'Bengali', native: 'বাংলা', greeting: 'নমস্কার' },
  { code: 'or', bcp47: 'or-IN', english: 'Odia', native: 'ଓଡ଼ିଆ', greeting: 'ନମସ୍କାର' },
  { code: 'mr', bcp47: 'mr-IN', english: 'Marathi', native: 'मराठी', greeting: 'नमस्कार' },
  { code: 'kn', bcp47: 'kn-IN', english: 'Kannada', native: 'ಕನ್ನಡ', greeting: 'ನಮಸ್ಕಾರ' },
  { code: 'en', bcp47: 'en-IN', english: 'English', native: 'English', greeting: 'Hello' },
  { code: 'ml', bcp47: 'ml-IN', english: 'Malayalam', native: 'മലയാളം', greeting: 'നമസ്കാരം' },
] as const;

export type LanguageCode = (typeof LANGUAGES)[number]['code'];
export const LANGUAGE_CODES = LANGUAGES.map((l) => l.code) as LanguageCode[];
export function languageInfo(code: string) {
  return LANGUAGES.find((l) => l.code === code);
}

/** Scalar FIR fields and list fields (SRS-L-002). */
export const SCALAR_FIELDS = [
  'incident_date_time',
  'location',
  'description',
  'property_or_injury',
  'reason_for_delay',
] as const;
export const LIST_FIELDS = ['accused', 'witnesses'] as const;
export type ScalarFieldName = (typeof SCALAR_FIELDS)[number];
export type ListFieldName = (typeof LIST_FIELDS)[number];
export type FieldName = ScalarFieldName | ListFieldName;
export const FIELD_NAMES: FieldName[] = [...SCALAR_FIELDS, ...LIST_FIELDS];

/** Fields whose absence raises a MISSING flag (SRS-F-005, SRS-L-008). */
export const REQUIRED_FIELDS: FieldName[] = ['incident_date_time', 'location', 'description', 'accused'];

/** SRS-L-004 */
export type FieldSource = 'complainant_verbatim' | 'complainant_paraphrased' | 'ai_inferred';
export const FIELD_SOURCES: FieldSource[] = ['complainant_verbatim', 'complainant_paraphrased', 'ai_inferred'];

/** One field value with provenance (SRS-L-003, SRS 11.2). */
export interface FirFieldValue {
  value: string;
  original_language_quote: string;
  source: FieldSource;
  segment_id: string;
  /** mm:ss within the segment */
  audio_timestamp: string;
}

/** Structured draft as produced by the structuring pass. */
export type StructuredDraft = {
  [K in ScalarFieldName]?: FirFieldValue | null;
} & {
  [K in ListFieldName]?: FirFieldValue[];
};

/** SRS section 6 */
export type FlagType = 'INCONSISTENCY' | 'ASSUMPTION' | 'ALLEGATION_VS_FACT' | 'MISSING';
export const FLAG_TYPES: FlagType[] = ['INCONSISTENCY', 'ASSUMPTION', 'ALLEGATION_VS_FACT', 'MISSING'];

export interface Flag {
  type: FlagType;
  field: FieldName | null;
  explanation: string;
  quote: string | null;
}

/** Guided questions (SRS-C-004). Each maps to the field it primarily fills. */
export const QUESTIONS = [
  { id: 'what', field: 'description' },
  { id: 'when', field: 'incident_date_time' },
  { id: 'where', field: 'location' },
  { id: 'who', field: 'accused' },
  { id: 'harm', field: 'property_or_injury' },
  { id: 'witnesses', field: 'witnesses' },
] as const satisfies readonly { id: string; field: FieldName }[];
export type QuestionId = (typeof QUESTIONS)[number]['id'] | 'free_story';

/** Read-back sections, in order (SRS-C-008). A section is one field. */
export const SECTION_ORDER: FieldName[] = [
  'incident_date_time',
  'location',
  'description',
  'accused',
  'property_or_injury',
  'witnesses',
  'reason_for_delay',
];

export type SessionStatus = 'recording' | 'processing' | 'readback' | 'submitted' | 'approved';

/** Pipeline stages in their fixed order (SRS-P-009). */
export const PIPELINE_STAGES = [
  'hash',
  'transcribe',
  'translate',
  'mask',
  'structure',
  'flag',
  'unmask',
  'tts',
] as const;
export type PipelineStage = (typeof PIPELINE_STAGES)[number];

/** How the client should play read-back audio (SRS-T-010: played locally on the tablet). */
export type TtsClip =
  | { mode: 'audio'; url: string }
  | { mode: 'browser'; text: string; lang: string };

export interface ReadbackSection {
  section: FieldName;
  /** Text spoken back to the complainant, in their language. */
  spoken_text: string;
  tts: TtsClip;
  verified: boolean;
}

export interface ReadbackPayload {
  session_id: string;
  version_number: number;
  sections: ReadbackSection[];
}

/** WebSocket messages pushed to clients (SRS-P-009). */
export type WsMessage =
  | { type: 'readback_ready'; session_id: string; version_number: number }
  | { type: 'processing_error'; session_id: string; message: string }
  | { type: 'statement_submitted'; session_id: string };

export interface DemoCaseSummary {
  id: string;
  title: string;
  language: LanguageCode;
  questions: QuestionId[];
}

/**
 * Section labels spoken before each read-back section (SRS-C-008).
 * en/hi/ta/or are drafted for the seed languages and NEED NATIVE-SPEAKER REVIEW.
 * The other five fall back to English until Phase 6 (SRS-N-003).
 */
export const SECTION_LABELS: Partial<Record<LanguageCode, Record<FieldName, string>>> = {
  en: {
    incident_date_time: 'When it happened',
    location: 'Where it happened',
    description: 'What happened',
    accused: 'Who was involved',
    property_or_injury: 'Injury or things taken',
    witnesses: 'Witnesses',
    reason_for_delay: 'Reason for delay',
  },
  hi: {
    incident_date_time: 'घटना कब हुई',
    location: 'घटना कहाँ हुई',
    description: 'क्या हुआ',
    accused: 'कौन शामिल था',
    property_or_injury: 'चोट या लिया गया सामान',
    witnesses: 'गवाह',
    reason_for_delay: 'देरी का कारण',
  },
  ta: {
    incident_date_time: 'சம்பவம் எப்போது நடந்தது',
    location: 'சம்பவம் எங்கே நடந்தது',
    description: 'என்ன நடந்தது',
    accused: 'யார் சம்பந்தப்பட்டவர்கள்',
    property_or_injury: 'காயம் அல்லது எடுக்கப்பட்ட பொருள்',
    witnesses: 'சாட்சிகள்',
    reason_for_delay: 'தாமதத்திற்கான காரணம்',
  },
  or: {
    incident_date_time: 'ଘଟଣା କେବେ ଘଟିଲା',
    location: 'ଘଟଣା କେଉଁଠି ଘଟିଲା',
    description: 'କ’ଣ ଘଟିଲା',
    accused: 'କିଏ ଜଡ଼ିତ ଥିଲେ',
    property_or_injury: 'ଆଘାତ କିମ୍ବା ନିଆଯାଇଥିବା ଜିନିଷ',
    witnesses: 'ସାକ୍ଷୀ',
    reason_for_delay: 'ବିଳମ୍ବର କାରଣ',
  },
};

export function sectionLabel(lang: string, field: FieldName): string {
  return (SECTION_LABELS[lang as LanguageCode] ?? SECTION_LABELS.en!)[field];
}

/**
 * What the kiosk needs to capture audio (SRS-T-001). In 'agora' mode it holds a token scoped to
 * this channel and uid only (SRS-T-002), plus the per-session encryption key and salt
 * (SRS-T-004). It never contains the App Certificate.
 */
export type TransportSessionInfo =
  | { mode: 'upload'; uploadPath: string }
  | {
      mode: 'agora';
      appId: string;
      channel: string;
      uid: number;
      token: string;
      expiresAt: string;
      encryption: { mode: 'aes-256-gcm2'; secret: string; saltBase64: string };
      /** AgoraRTC.setArea value (SRS-T-003). Agora documents the area, but no India-only guarantee. */
      area: 'INDIA';
      /** startProxyServer mode to retry with on a firewalled network: 5 = TCP/TLS 443 (SRS-T-005, SRS-N-016). */
      proxyMode: 5;
    };

/** Sarvam uses BCP-47 codes, and Odia is "od-IN", not "or-IN" (Sarvam docs, Saaras language table). */
export function providerLanguageCode(code: string): string {
  if (code === 'or') return 'od-IN';
  return `${code}-IN`;
}
