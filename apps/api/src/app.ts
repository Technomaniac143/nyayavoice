import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import type pg from 'pg';
import { ZodError } from 'zod';
import { LANGUAGES } from '@nyaya/shared';
import { config } from './config.js';
import { agoraWebhookRouter } from './routes/agoraWebhook.js';
import { authRouter, officerRouter } from './routes/officer.js';
import { demoRouter } from './routes/demo.js';
import { sessionRouter, ttsRouter } from './routes/session.js';
import type { Services } from './services/index.js';
import type { JobQueue } from './services/queue/JobQueue.js';
import type { Notifier } from './ws/notifier.js';

export interface AppDeps {
  db: pg.Pool;
  services: Services;
  queue: JobQueue;
  notifier: Notifier;
}

export function createApp(deps: AppDeps) {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors({ origin: config.webOrigin }));
  // The webhook needs the raw body for its signature check, so it is mounted before the JSON parser.
  if (deps.services.transport.kind === 'agora') {
    app.use('/api/agora/webhook', agoraWebhookRouter(deps, config.agora.webhookSecret));
  }
  app.use(express.json({ limit: '1mb' }));

  // Public config. It holds no secrets (SRS-A-005).
  app.get('/api/config', (_req, res) => {
    res.json({
      demo_mode: config.demoMode,
      station_id: config.stationId,
      languages: LANGUAGES,
      transport: deps.services.transport.kind,
      storage: deps.services.storage.kind,
      speech: deps.services.speech.kind,
      llm: deps.services.llm.provider,
    });
  });
  app.get('/api/health', async (_req, res) => {
    await deps.db.query('SELECT 1');
    res.json({ ok: true });
  });

  app.use('/api/sessions', sessionRouter(deps));
  app.use('/api/tts', ttsRouter(deps));
  app.use('/api/auth', authRouter(deps));
  app.use('/api/officer', officerRouter(deps));
  if (config.demoMode) app.use('/api/demo', demoRouter());

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({ error: 'invalid request', issues: err.issues });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });
  return app;
}
