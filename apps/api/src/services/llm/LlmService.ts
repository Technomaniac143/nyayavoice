// The single LLM service module (SRS-L-001, PRD P8). Gemini, OpenAI or Anthropic plug in
// here by configuration in Phase 3. Every implementation receives MASKED text only
// (SRS-M-001, SRS-F-006). Output is untrusted: the pipeline validates it with zod
// (SRS-L-006) and the guardrails before anything is stored.
import type { FieldName, QuestionId, StructuredDraft } from '@nyaya/shared';

export interface LlmSegmentInput {
  segment_id: string;
  question_id: QuestionId | string;
  kind: 'answer' | 'free_story' | 'correction';
  masked_transcript: string;
  masked_translation: string;
}

export interface StructureRequest {
  language_code: string;
  segments: LlmSegmentInput[];
  /** Correction loop: re-structure only this section (SRS-R-002). */
  only_section?: FieldName;
  /** Demo Mode only: lets the mock return the seed script. Real providers ignore it. */
  demo_case_id?: string | null;
}

export interface FlagRequest {
  language_code: string;
  segments: LlmSegmentInput[];
  draft: StructuredDraft;
  demo_case_id?: string | null;
}

/** Raw provider output plus the exact (masked) prompt sent, for the audit log (SRS-M-006). */
export interface LlmCall<T = unknown> {
  provider: string;
  request: { system: string; user: string; temperature: number };
  output: T;
}

export interface LlmService {
  readonly provider: string;
  /** Pass 1: structure the statement (SRS-L-002 to SRS-L-005). */
  structure(req: StructureRequest): Promise<LlmCall>;
  /** Pass 2: an independent checker that produces flags (SRS-F-006). */
  flag(req: FlagRequest): Promise<LlmCall>;
}
