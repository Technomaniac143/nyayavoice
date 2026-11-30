// Phase 3 live check, which uses REAL Sarvam and Gemini calls (keys from .env):
// one Hindi complaint goes in as audio and comes back as spoken read-back.
//
//   npm run live:check            (Hindi, seed case 1 text)
//   npm run live:check -- ta      (Tamil, seed case 2 text)
//
// The complaint audio is SYNTHETIC: Sarvam TTS reads the seed text. That exercises the full
// chain without a microphone. For a real voice, use the kiosk with DEMO_MODE=false.
// It runs the real pipeline in-process (store, hash, verbatim STT, translate, mask, Gemini
// structure and flags, unmask, read-back TTS) against your dev database. The session is
// marked submitted and appears on the officer dashboard. Read-back MP3s are written to
// apps/api/storage/live-check/<reference>/ so you can listen to them.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { config } from '../src/config.js';
import { closePool, getPool } from '../src/db/pool.js';
import { getDemoCase, loadDemoCases } from '../src/demo/cases.js';
import { ingestSegment } from '../src/domain/ingest.js';
import { computeMasterHash, latestVersion } from '../src/domain/versions.js';
import { createJobHandler } from '../src/pipeline/runner.js';
import { GeminiLlmService } from '../src/services/llm/GeminiLlmService.js';
import { RuleBasedMasker } from '../src/services/masking/RuleBasedMasker.js';
import { InProcessQueue } from '../src/services/queue/InProcessQueue.js';
import { SarvamSpeechService } from '../src/services/speech/SarvamSpeechService.js';
import { LocalWriteOnceStorage } from '../src/services/storage/LocalWriteOnceStorage.js';
import { UploadTransport } from '../src/services/transport/UploadTransport.js';

const lang = process.argv[2] === 'ta' ? 'ta' : 'hi';
const demo = getDemoCase(lang === 'ta' ? '2-tamil-chain' : '1-hindi-wages')!;

function need(name: string) {
  if (!process.env[name]) {
    console.error(`${name} is not set. Add it to .env (see .env.example) and run again.`);
    process.exit(1);
  }
}

async function main() {
  need('SARVAM_API_KEY');
  need('GEMINI_API_KEY');
  const storage = new LocalWriteOnceStorage(config.storageDir);
  const speech = new SarvamSpeechService({
    apiKey: config.sarvam.apiKey(),
    sttModel: config.sarvam.sttModel,
    translateModel: config.sarvam.translateModel,
    ttsModel: config.sarvam.ttsModel,
    ttsSpeaker: config.sarvam.ttsSpeaker,
  });
  const llm = new GeminiLlmService({ apiKey: config.gemini.apiKey(), model: config.gemini.model, minGapMs: config.gemini.minGapMs });
  const services = {
    transport: new UploadTransport(),
    storage,
    speech,
    masking: new RuleBasedMasker(loadDemoCases().flatMap((c) => c.names)),
    llm,
  };
  const db = getPool();
  const errors: unknown[] = [];
  const queue = new InProcessQueue(createJobHandler({ db, services, notify: () => {} }), (_j, e) => errors.push(e));

  console.log(`Live check: ${demo.language}, ${demo.segments.length} answers`);
  console.log(`  STT ${config.sarvam.sttModel} (verbatim) · translate ${config.sarvam.translateModel} · TTS ${config.sarvam.ttsModel} · LLM ${llm.provider}\n`);

  const ref = `NV-LIVE-${randomBytes(3).toString('hex').toUpperCase()}`;
  const s = await db.query<{ id: string }>(
    `INSERT INTO fir_sessions (reference_number, station_id, language_code, consent, consent_at) VALUES ($1,$2,$3,true,clock_timestamp()) RETURNING id`,
    [ref, config.stationId, demo.language],
  );
  const sid = s.rows[0].id;

  // 1. The complainant "speaks" (synthetic voice from Sarvam TTS).
  let t = 0;
  for (const seg of demo.segments) {
    const spoken = await speech.synthesize(seg.transcript, demo.language);
    if (spoken.mode !== 'bytes') throw new Error('TTS returned no audio');
    const est = Math.max(3000, seg.transcript.length * 90); // rough duration; only picks sync vs batch
    const { segmentId } = await ingestSegment(db, storage, {
      sessionId: sid,
      questionId: seg.question,
      kind: 'answer',
      bytes: spoken.bytes,
      mimeType: 'audio/mpeg',
      startMs: t,
      endMs: t + est,
      source: 'upload',
    });
    t += est;
    queue.enqueue({ kind: 'segment', sessionId: sid, segmentId });
    console.log(`  spoke "${seg.question}": ${spoken.bytes.byteLength} bytes of MP3`);
  }
  await db.query(`UPDATE fir_sessions SET status = 'processing' WHERE id = $1`, [sid]);
  queue.enqueue({ kind: 'statement', sessionId: sid });
  const t0 = Date.now();
  await queue.drain();
  if (errors.length) throw errors[0];
  console.log(`\n  pipeline finished in ${((Date.now() - t0) / 1000).toFixed(1)} s\n`);

  // 2. What each stage produced.
  const rows = await db.query(
    `SELECT s.question_id, l.sha256, t.original_text, t.engine, jsonb_array_length(coalesce(t.timings,'[]')) AS timed, tr.english_text, m.masked_translation
     FROM audio_segments s JOIN audio_ledger l ON l.segment_id = s.id JOIN transcripts t ON t.segment_id = s.id
     JOIN translations tr ON tr.transcript_id = t.id JOIN masked_segments m ON m.segment_id = s.id
     WHERE s.session_id = $1 ORDER BY s.created_at`,
    [sid],
  );
  for (const r of rows.rows) {
    const sent = demo.segments.find((x) => x.question === r.question_id)!.transcript;
    console.log(`[${r.question_id}] hash ${r.sha256.slice(0, 12)}…  (${r.engine}, ${r.timed} timed stretches)`);
    console.log(`   sent:  ${sent}`);
    console.log(`   heard: ${r.original_text}`);
    console.log(`   en:    ${r.english_text}`);
    console.log(`   to LLM:${r.masked_translation === r.english_text ? ' (no PII found)' : ' ' + r.masked_translation}`);
  }
  const v = await latestVersion(db, sid);
  const fields = await db.query(
    `SELECT field_name, english_text, source_tag, audio_timestamp FROM fir_fields WHERE version_id = $1 ORDER BY field_name, item_index`,
    [v.id],
  );
  console.log('\nFIR draft (Gemini, after the guardrails):');
  for (const f of fields.rows) console.log(`  ${f.field_name.padEnd(20)} [${f.source_tag}, ▶${f.audio_timestamp}] ${f.english_text}`);
  const flags = await db.query(`SELECT type, field, origin, explanation FROM flags WHERE version_id = $1`, [v.id]);
  console.log('\nFlags:');
  for (const f of flags.rows) console.log(`  ${f.type} (${f.field ?? 'statement'}, ${f.origin}): ${f.explanation}`);

  // 3. The read-back, as audio.
  const clips = await db.query<{ section: string; spoken_text: string; tts_json: any }>(
    'SELECT section, spoken_text, tts_json FROM readback_clips WHERE version_id = $1',
    [v.id],
  );
  const outDir = path.join(config.storageDir, 'live-check', ref);
  fs.mkdirSync(outDir, { recursive: true });
  console.log(`\nRead-back (${clips.rowCount} sections):`);
  for (const c of clips.rows) {
    if (c.tts_json.mode === 'stored') {
      const file = path.join(outDir, `${c.section}.mp3`);
      fs.writeFileSync(file, await storage.read(c.tts_json.uri));
      console.log(`  ${c.section}: ${c.spoken_text}\n    → ${file}`);
    } else {
      console.log(`  ${c.section}: ${c.spoken_text}\n    → (TTS fell back to the browser voice: ${c.tts_json.note ?? ''})`);
    }
  }

  // Leave it on the officer dashboard.
  for (const c of clips.rows) {
    await db.query(`INSERT INTO section_verifications (session_id, version_id, section, verdict) VALUES ($1,$2,$3,'correct')`, [sid, v.id, c.section]);
  }
  await db.query(`UPDATE fir_sessions SET status = 'submitted', submitted_at = clock_timestamp(), master_audio_sha256 = $2 WHERE id = $1`, [
    sid,
    await computeMasterHash(db, sid),
  ]);
  console.log(`\nDone. ${ref} is on the officer dashboard. Listen to the read-back in ${outDir}`);
  await closePool();
}

main().catch(async (e) => {
  console.error('\nLive check failed:', e?.message ?? e);
  await closePool();
  process.exit(1);
});
