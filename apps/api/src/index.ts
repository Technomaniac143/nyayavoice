// NyayaVoice API entry point. One process runs the stateless API and the in-process
// pipeline worker.
import http from 'node:http';
import { createApp } from './app.js';
import { config } from './config.js';
import { getPool } from './db/pool.js';
import { waitForSessionAudio } from './domain/agoraIngest.js';
import { createJobHandler, type PipelineContext } from './pipeline/runner.js';
import { startSweeper } from './pipeline/sweeper.js';
import { createServices } from './services/index.js';
import { InProcessQueue } from './services/queue/InProcessQueue.js';
import { Notifier } from './ws/notifier.js';

const db = getPool();
const services = createServices();
const notifier = new Notifier();
const ctx: PipelineContext = {
  db,
  services,
  notify: (sid, msg) => notifier.notify(sid, msg),
  // With Agora, recordings arrive asynchronously. Wait for them before structuring (SRS-N-005).
  awaitAudio: services.transport.kind === 'agora' ? (sid) => waitForSessionAudio({ db, storage: services.storage, queue }, sid) : undefined,
};
const queue = new InProcessQueue(createJobHandler(ctx), (job, err: any) => {
  console.error(`[pipeline] ${job.kind} job for session ${job.sessionId} failed:`, err?.message ?? err);
  // SRS-P-008: a clear error goes to the tablet. Stored audio is kept.
  notifier.notify(job.sessionId, {
    type: 'processing_error',
    session_id: job.sessionId,
    message: 'processing failed',
  });
});

const server = http.createServer(createApp({ db, services, queue, notifier }));
notifier.attach(server);
// SRS-T-009: stop orphaned recordings and pick up late uploads. This is a no-op for the upload transport.
startSweeper({ db, storage: services.storage, queue, transport: services.transport });
server.listen(config.apiPort, () => {
  console.log(
    `NyayaVoice API on http://localhost:${config.apiPort} ` +
      `(demo=${config.demoMode}, transport=${services.transport.kind}, storage=${services.storage.kind}, speech=${services.speech.kind}, ` +
      `llm=${services.llm.provider}, queue=${queue.kind})`,
  );
});
