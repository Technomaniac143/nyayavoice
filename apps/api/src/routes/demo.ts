// Demo Mode helpers (SRS-D-001, SRS-D-003): list the seed cases and serve their sample audio,
// so a presenter can tap "use seed audio" instead of speaking. That audio is not evidence
// until it is uploaded like any other recording and hashed.
import fs from 'node:fs';
import { Router } from 'express';
import { getDemoCase, loadDemoCases, seedAudioFile, summarize } from '../demo/cases.js';

export function demoRouter() {
  const r = Router();
  r.get('/cases', (_req, res) => {
    res.json(loadDemoCases().map(summarize));
  });
  r.get('/cases/:id/audio/:key', (req, res) => {
    const c = getDemoCase(req.params.id);
    const key = String(req.params.key);
    if (!c || !/^[a-z_]+(?:__[a-z_]+)?$/.test(key)) {
      res.status(404).end();
      return;
    }
    const file = seedAudioFile(c.id, key);
    if (!fs.existsSync(file)) {
      res.status(404).json({ error: 'seed audio not generated; run npm run seed' });
      return;
    }
    res.setHeader('Content-Type', 'audio/wav');
    fs.createReadStream(file).pipe(res);
  });
  return r;
}
