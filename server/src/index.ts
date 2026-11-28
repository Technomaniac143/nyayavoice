import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { config, llmProviderName, runtime, speechProviderName } from './config.ts';
import { openDb } from './db/db.ts';
import { seedOfficers } from './auth.ts';
import { seedDemoCases } from './demo/seed.ts';
import { buildRouter } from './routes.ts';

const db = openDb(path.join(config.dataDir, 'nyayavoice.db'));
seedOfficers(db);
await seedDemoCases(db);

const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
app.use('/api', buildRouter(db));

// Serve the built client in production (`npm run build` in client/).
const dist = path.resolve(import.meta.dirname, '..', '..', 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^\/(?!api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.listen(config.port, () => {
  console.log(`NyayaVoice server on http://localhost:${config.port}`);
  console.log(`Demo Mode: ${runtime.demoMode ? 'ON' : 'off'} | speech: ${speechProviderName()} | LLM: ${llmProviderName()}`);
});
