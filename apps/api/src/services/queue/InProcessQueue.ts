// In-process queue. Jobs for one session run strictly in order, one at a time, so a
// statement job always runs after the segment jobs queued before it. Different sessions
// run concurrently. Every stage's start and finish is logged to pipeline_jobs by the
// runner (SRS-N-013).
import type { JobHandler, JobQueue, PipelineJob } from './JobQueue.js';

export class InProcessQueue implements JobQueue {
  readonly kind = 'in-process';
  private chains = new Map<string, Promise<void>>();

  constructor(
    private readonly handler: JobHandler,
    private readonly onError: (job: PipelineJob, err: unknown) => void,
  ) {}

  enqueue(job: PipelineJob): void {
    const prev = this.chains.get(job.sessionId) ?? Promise.resolve();
    const next = prev.then(() => this.handler(job)).catch((err) => this.onError(job, err));
    this.chains.set(job.sessionId, next);
    void next.finally(() => {
      if (this.chains.get(job.sessionId) === next) this.chains.delete(job.sessionId);
    });
  }

  async drain(): Promise<void> {
    while (this.chains.size) await Promise.all([...this.chains.values()]);
  }
}
