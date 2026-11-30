// Seeds the three Demo Mode cases (SRS-D-003) by pushing them through the REAL pipeline
// (store → hash → transcribe → translate → mask → structure → flag → unmask → tts), as the
// restricted app role. These are not direct inserts, so the seeded statements carry the
// same evidence trail as live ones. Each is then confirmed section by section and
// submitted, ready for the officer dashboard.
//
// Usage: npm run seed            (skips cases already seeded)
//        npm run seed -- --force (adds another copy of each case)
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { config } from '../src/config.js';
import { closePool, getPool } from '../src/db/pool.js';
import { loadDemoCases, seedAudioFile } from '../src/demo/cases.js';
import { ingestSegment } from '../src/domain/ingest.js';
import { computeMasterHash, latestVersion } from '../src/domain/versions.js';
import { createJobHandler } from '../src/pipeline/runner.js';
import { createServices } from '../src/services/index.js';
import { InProcessQueue } from '../src/services/queue/InProcessQueue.js';
import { generateSeedAudio } from './gen-audio.js';

async function main() {
  const force = process.argv.includes('--force');
  generateSeedAudio();
  const db = getPool();
  const services = createServices();
  const errors: unknown[] = [];
  const queue = new InProcessQueue(createJobHandler({ db, services, notify: () => {} }), (_j, e) => errors.push(e));

  for (const c of loadDemoCases()) {
    const exists = await db.query(
      `SELECT reference_number FROM fir_sessions WHERE demo_case_id = $1 AND status IN ('submitted','approved') LIMIT 1`,
      [c.id],
    );
    if (exists.rowCount && !force) {
      console.log(`- ${c.id}: already seeded (${exists.rows[0].reference_number}), skipping`);
      continue;
    }
    const ref = `NV-SEED-${randomBytes(3).toString('hex').toUpperCase()}`;
    const s = await db.query<{ id: string }>(
      `INSERT INTO fir_sessions (reference_number, station_id, language_code, transport, demo_case_id, consent, consent_at)
       VALUES ($1,$2,$3,'upload',$4,true,clock_timestamp()) RETURNING id`,
      [ref, config.stationId, c.language, c.id],
    );
    const sessionId = s.rows[0].id;
    let t = 0;
    for (const seg of c.segments) {
      const bytes = fs.readFileSync(seedAudioFile(c.id, seg.question));
      const { segmentId } = await ingestSegment(db, services.storage, {
        sessionId,
        questionId: seg.question,
        kind: 'answer',
        bytes,
        mimeType: 'audio/wav',
        startMs: t,
        endMs: t + seg.duration_ms,
        source: 'upload',
      });
      t += seg.duration_ms + 2000;
      queue.enqueue({ kind: 'segment', sessionId, segmentId });
    }
    await db.query(`UPDATE fir_sessions SET status = 'processing' WHERE id = $1`, [sessionId]);
    queue.enqueue({ kind: 'statement', sessionId });
    await queue.drain();
    if (errors.length) throw errors[0];

    // The complainant confirms each section, then submits.
    const v = await latestVersion(db, sessionId);
    const clips = await db.query<{ section: string }>('SELECT section FROM readback_clips WHERE version_id = $1', [v.id]);
    for (const { section } of clips.rows) {
      await db.query(
        `INSERT INTO section_verifications (session_id, version_id, section, verdict) VALUES ($1,$2,$3,'correct')`,
        [sessionId, v.id, section],
      );
    }
    const master = await computeMasterHash(db, sessionId);
    await db.query(
      `UPDATE fir_sessions SET status = 'submitted', submitted_at = clock_timestamp(), master_audio_sha256 = $2 WHERE id = $1`,
      [sessionId, master],
    );
    const flags = await db.query<{ type: string; n: number }>(
      `SELECT type, count(*)::int AS n FROM flags WHERE version_id = $1 GROUP BY type ORDER BY type`,
      [v.id],
    );
    console.log(
      `+ ${c.id}: ${ref}, ${c.segments.length} segments, flags: ${flags.rows.map((f) => `${f.type}×${f.n}`).join(', ') || 'none'}`,
    );
  }
  await closePool();
}

main().catch(async (e) => {
  console.error('Seed failed:', e);
  await closePool();
  process.exit(1);
});
