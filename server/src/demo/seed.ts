import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { DB } from '../db/db.ts';
import { config, runtime } from '../config.ts';
import * as R from '../repo.ts';
import { processStatement } from '../pipeline.ts';
import { sha256 } from '../util/hash.ts';
import { placeholderWav } from '../util/wav.ts';
import { timeSentences } from '../services/speech.ts';
import { DEMO_SCRIPTS } from './scripts.ts';

const CONSENT = 'Your voice will be recorded to make sure your complaint is written exactly as you say it.';

/** Seed the three PRD demo cases as pending statements (only when the database is empty). */
export async function seedDemoCases(db: DB) {
  const n = (db.prepare('SELECT COUNT(*) AS n FROM statements').get() as { n: number }).n;
  if (n > 0) return;
  const wasDemo = runtime.demoMode;
  runtime.demoMode = true;
  try {
    let minutesAgo = 95;
    for (const script of DEMO_SCRIPTS.filter((s) => s.seeded)) {
      const st = R.createStatement(db, {
        language: script.language,
        isDemo: true,
        phone: script.phone,
        idNumber: script.idNumber,
        createdAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
      });
      minutesAgo -= 35;
      R.addConsent(db, st.id, true, CONSENT, script.language);
      const dir = path.join(config.dataDir, 'audio', st.id);
      fs.mkdirSync(dir, { recursive: true });
      for (const [key, line] of Object.entries(script.answers)) {
        if (!line) continue;
        const duration = Math.round(line.text.length * 0.09 + 1.5);
        const markers = timeSentences(line.text, duration).map((s) => s.start);
        const wav = placeholderWav(duration, markers);
        const id = randomUUID();
        const file = path.join(dir, `${id}.original.wav`);
        fs.writeFileSync(file, wav, { flag: 'wx' });
        R.addRecording(db, {
          id,
          statement_id: st.id,
          kind: 'original',
          question_key: key,
          original_path: file,
          original_mime: 'audio/wav',
          working_path: file,
          sha256: sha256(wav),
          duration_sec: duration,
          client_transcript: null,
        });
      }
      await processStatement(db, st.id);
      R.setStatus(db, st.id, 'pending_review', 'seeded demo case');
    }
    console.log('Seeded 3 demo cases.');
  } finally {
    runtime.demoMode = wasDemo;
  }
}
