import path from 'node:path';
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
import { clientIpCheck, dailySessionCap, limits, perIpLimit, securityHeaders, trustProxySetting } from './security/limits.js';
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
  // Client IPs for the rate limits come from X-Forwarded-For only across trusted proxy hops.
  app.set('trust proxy', trustProxySetting());
  app.use(securityHeaders);
  app.use(clientIpCheck);
  app.use(cors({ origin: config.webOrigin }));
  app.use('/api', perIpLimit('api_per_minute', limits.apiPerIpPerMinute, 60_000));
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

  // Cost guard: every new session can call Sarvam and Gemini, so cap them when either is on.
  const paid = deps.services.speech.kind !== 'mock' || deps.services.llm.provider !== 'mock';
  if (paid) {
    app.post(
      '/api/sessions',
      perIpLimit('sessions_per_ip_hour', limits.sessionsPerIpPerHour, 3_600_000),
      dailySessionCap(deps.db, limits.sessionsPerDay),
    );
  }
  app.use('/api/auth/login', perIpLimit('logins_per_ip_15min', limits.loginsPerIpPer15Min, 15 * 60_000));
  app.use('/api/sessions', sessionRouter(deps));
  app.use('/api/tts', ttsRouter(deps));
  app.use('/api/auth', authRouter(deps));
  app.use('/api/officer', officerRouter(deps));
  if (config.demoMode) app.use('/api/demo', demoRouter());

  // Single-service hosting (e.g. Render): serve the built kiosk and officer app from the API.
  // Docker Compose leaves WEB_DIST_DIR unset and nginx serves the app instead.
  if (config.webDistDir) {
    const dist = config.webDistDir;
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    // Page routes fall back to index.html. A missing asset or API path stays a 404.
    app.get(/^\/(?!api\/|ws$|assets\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if ((err as { code?: string })?.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: 'audio too large', max_mb: limits.uploadMb });
      return;
    }
    if (err instanceof ZodError) {
      res.status(400).json({ error: 'invalid request', issues: err.issues });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });
  return app;
}
