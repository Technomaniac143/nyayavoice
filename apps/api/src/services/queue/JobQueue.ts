// Job queue interface (SRS-P-009, SRS-N-015). Phase 1 runs jobs in-process. Once Redis
// is available, a BullMQ implementation can replace it without touching the pipeline.
import type { FieldName } from '@nyaya/shared';

export type PipelineJob =
  /** hash, transcribe, translate, mask for one stored segment */
  | { kind: 'segment'; sessionId: string; segmentId: string }
  /** structure, flag, unmask, tts for the whole statement */
  | { kind: 'statement'; sessionId: string }
  /** structure, flag, unmask, tts for one corrected section (SRS-R-002) */
  | { kind: 'correction'; sessionId: string; segmentId: string; section: FieldName; baseVersionId: string };

export type JobHandler = (job: PipelineJob) => Promise<void>;

export interface JobQueue {
  readonly kind: string;
  enqueue(job: PipelineJob): void;
  /** Resolves once every job queued so far has finished. Used by tests and the seed script. */
  drain(): Promise<void>;
}
