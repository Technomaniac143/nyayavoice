// NyayaVoice API entry point. One process runs the stateless API and the in-process
// pipeline worker.
import http from 'node:http';
import { createApp } from './app.js';
import { config } from './config.js';
import { getPool } from './db/pool.js';
import { createJobHandler } from './pipeline/runner.js';
import { createServices } from './services/index.js';
import { InProcessQueue } from './services/queue/InProcessQueue.js';
import { Notifier } from './ws/notifier.js';

const db = getPool();
const services = createServices();
const notifier = new Notifier();
const ctx = { db, services, notify: (sid: string, msg: Parameters<Notifier['notify']>[1]) => notifier.notify(sid, msg) };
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
server.listen(config.apiPort, () => {
  console.log(
    `NyayaVoice API on http://localhost:${config.apiPort} ` +
      `(demo=${config.demoMode}, transport=${services.transport.kind}, speech=${services.speech.kind}, ` +
      `llm=${services.llm.provider}, queue=${queue.kind})`,
  );
});
