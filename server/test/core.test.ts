import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { openDb } from '../src/db/db.ts';
import * as R from '../src/repo.ts';
import { runtime } from '../src/config.ts';
import { groundFields, groundValue, locateQuote } from '../src/services/grounding.ts';
import { maskIdentifier, toMmSs } from '../src/util/mask.ts';
import { placeholderWav, splitWav, wavDuration } from '../src/util/wav.ts';
import { sha256 } from '../src/util/hash.ts';
import { officerEdit, processStatement, reprocessSection, verifyFlagQuotes } from '../src/pipeline.ts';
import { scriptForLanguage } from '../src/demo/scripts.ts';
import { issueToken, readToken, hashPassword, checkPassword } from '../src/auth.ts';
import { validateFields } from '../src/services/validate.ts';
import type { FieldValue } from '../src/types.ts';
import { emptyFields } from '../src/types.ts';

runtime.demoMode = true;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nyaya-test-'));

const fv = (quote: string, value = 'x', source: FieldValue['source'] = 'complainant_verbatim'): FieldValue => ({
  value,
  value_original_language: '',
  original_language_quote: quote,
  source,
  audio_timestamp: null,
  recording_id: null,
  start_sec: null,
  end_sec: null,
  grounded: false,
});

const src = [
  {
    recording_id: 'r1',
    transcript: 'जब मैंने पैसे माँगे तो उसने मेरा फ़ोन ले लिया।',
    segments: [
      { start: 0, end: 3, text: 'जब मैंने पैसे माँगे' },
      { start: 3, end: 6, text: 'तो उसने मेरा फ़ोन ले लिया।' },
    ],
    duration_sec: 6,
  },
];

test('grounding: exact quote is grounded and timed from segments', () => {
  const g = groundValue(fv('उसने मेरा फ़ोन ले लिया'), src);
  assert.equal(g.grounded, true);
  assert.equal(g.recording_id, 'r1');
  assert.equal(g.start_sec, 3);
  assert.equal(g.audio_timestamp, '00:03');
  assert.equal(g.source, 'complainant_verbatim');
});

test('grounding: invented quote is downgraded to ai_inferred (assumption trap)', () => {
  const g = groundValue(fv('उसने चाकू दिखाकर फ़ोन लूट लिया', 'robbed at knifepoint'), src);
  assert.equal(g.grounded, false);
  assert.equal(g.source, 'ai_inferred');
  assert.equal(g.audio_timestamp, null);
});

test('grounding: empty quote is never grounded; empty values are dropped', () => {
  const f = emptyFields();
  f.location = fv('');
  f.witnesses = [fv('', '  ')];
  const g = groundFields(f, src);
  assert.equal(g.location?.grounded, false);
  assert.equal(g.location?.source, 'ai_inferred');
  assert.equal(g.witnesses.length, 0);
});

test('grounding: whitespace and NFC differences still match, other changes do not', () => {
  assert.ok(locateQuote('उसने   मेरा फ़ोन', src));
  assert.equal(locateQuote('उसने मेरा फोन', src), null); // different spelling (no nukta) is not exact
  assert.ok(locateQuote('तो उसने मेरा फ़ोन ले लिया。', src)); // punctuation look-alikes are ignored
  assert.equal(locateQuote('उसने मेरा फ़ोन छीन लिया', src), null); // a changed word is not
});

test('masking keeps only the last four characters', () => {
  assert.equal(maskIdentifier('9876543210'), '••••••3210');
  assert.equal(maskIdentifier('1234 5678 9012'), '•••• •••• 9012');
  assert.equal(maskIdentifier(null), null);
  assert.equal(toMmSs(75.4), '01:15');
});

test('wav split keeps offsets and total duration', () => {
  const wav = placeholderWav(62);
  const parts = splitWav(wav, 25);
  assert.equal(parts.length, 3);
  assert.deepEqual(parts.map((p) => Math.round(p.offsetSec)), [0, 25, 50]);
  assert.equal(Math.round(parts.reduce((n, p) => n + wavDuration(p.wav), 0)), 62);
});

test('audit tables reject UPDATE and DELETE', () => {
  const db = openDb(':memory:');
  const st = R.createStatement(db, { language: 'kn-IN' });
  const v = R.addVersion(db, st.id, emptyFields(), 'system', 'test');
  assert.throws(() => db.prepare('UPDATE fir_versions SET fields_json = ? WHERE id = ?').run('{}', v.id), /append-only/);
  assert.throws(() => db.prepare('DELETE FROM fir_versions WHERE id = ?').run(v.id), /append-only/);
  assert.throws(() => db.prepare('DELETE FROM status_events').run(), /append-only/);
  assert.throws(() => db.prepare('DELETE FROM statements').run(), /cannot be deleted/);
  assert.throws(() => db.prepare('UPDATE statements SET reference = ?').run('X'), /only status/);
});

test('version hash chain detects tampering', () => {
  const db = openDb(':memory:');
  const st = R.createStatement(db, { language: 'kn-IN' });
  R.addVersion(db, st.id, emptyFields(), 'system', 'v1');
  R.addVersion(db, st.id, emptyFields(), 'system', 'v2');
  assert.deepEqual(R.verifyChain(db, st.id), { valid: true, brokenAt: null });
  // Simulate someone bypassing the app: drop the trigger and rewrite history.
  db.exec('DROP TRIGGER fir_versions_no_update');
  db.prepare("UPDATE fir_versions SET fields_json = '{\"tampered\":true}' WHERE version = 1").run();
  assert.equal(R.verifyChain(db, st.id).valid, false);
});

test('tokens: signed, role-bound, tamper-proof; passwords hashed', () => {
  const t = issueToken({ role: 'kiosk', sid: 'abc', exp: Date.now() + 1000 });
  assert.deepEqual(readToken(t)?.role, 'kiosk');
  const [body, sig] = t.split('.');
  const forged = Buffer.from(JSON.stringify({ role: 'officer', uid: 'x', name: 'x', exp: Date.now() + 1000 })).toString('base64url');
  assert.equal(readToken(`${forged}.${sig}`), null);
  assert.equal(readToken(`${body}.x`), null);
  assert.equal(readToken(issueToken({ role: 'kiosk', sid: 'a', exp: Date.now() - 1 })), null);
  const h = hashPassword('pw');
  assert.ok(checkPassword('pw', h));
  assert.ok(!checkPassword('nope', h));
});

test('schema validation rejects bad LLM output', () => {
  assert.throws(() => validateFields({ fields: { description: { value: 'x', source: 'made_up' } } }), /source is invalid/);
  assert.throws(() => validateFields({ fields: { accused: 'Ramesh' } }), /must be an array/);
  const ok = validateFields({ fields: { description: { value: 'x', original_language_quote: 'y', source: 'ai_inferred' } } });
  assert.equal(ok.description?.value, 'x');
});

function addAudio(db: ReturnType<typeof openDb>, statementId: string, kind: 'original' | 'correction', key: string, seconds = 6) {
  const wav = placeholderWav(seconds);
  const id = randomUUID();
  const file = path.join(tmp, `${id}.wav`);
  fs.writeFileSync(file, wav);
  return R.addRecording(db, {
    id,
    statement_id: statementId,
    kind,
    question_key: key,
    original_path: file,
    original_mime: 'audio/wav',
    working_path: file,
    sha256: sha256(wav),
    duration_sec: seconds,
    client_transcript: null,
  });
}

test('Demo Mode end to end in Kannada: record, process, correct one section, officer edit', async () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users VALUES ('o1','o1','Officer','officer','x')").run();
  const st = R.createStatement(db, { language: 'kn-IN', isDemo: true });
  for (const key of ['what', 'when', 'where', 'who', 'harm', 'witnesses']) addAudio(db, st.id, 'original', key);

  const sections = await processStatement(db, st.id);
  const script = scriptForLanguage('kn-IN');
  assert.equal(R.getStatement(db, st.id)?.status, 'readback');
  assert.equal(sections.find((s) => s.key === 'incident_date_time')?.text, script.answers.when!.text);

  const v1 = JSON.parse(R.latestVersion(db, st.id)!.fields_json);
  const rec = addAudio(db, st.id, 'correction', 'incident_date_time', 3);
  const corrected = await reprocessSection(db, st.id, 'incident_date_time', rec.id);
  assert.equal(corrected?.text, script.correction.text);

  const v2 = JSON.parse(R.latestVersion(db, st.id)!.fields_json);
  assert.equal(R.latestVersion(db, st.id)!.version, 2);
  assert.equal(v2.incident_date_time.recording_id, rec.id); // grounded in the correction audio
  for (const k of ['description', 'location', 'accused', 'witnesses', 'property_or_injury']) {
    assert.deepEqual(v2[k], v1[k], `${k} must be untouched by the correction`);
  }
  assert.equal(R.listVersions(db, st.id).length, 2); // earlier version kept

  await officerEdit(db, st.id, 'o1', 'location', null, 'K.R. Market, near the bus stand, Bengaluru');
  const edits = R.listOfficerEdits(db, st.id);
  assert.equal(edits.length, 1);
  assert.equal(edits[0].old_value, 'K.R. Market, Bengaluru.');
  assert.equal(edits[0].officer_id, 'o1');
  const v3 = JSON.parse(R.latestVersion(db, st.id)!.fields_json);
  assert.equal(v3.location.officer_edited, true);
  assert.ok(R.verifyChain(db, st.id).valid);
});

test('seeded flags: Hindi ASSUMPTION, Tamil INCONSISTENCY, Odia MISSING', async () => {
  for (const [lang, keys, type] of [
    ['hi-IN', ['what', 'when', 'where', 'who', 'harm', 'witnesses'], 'ASSUMPTION'],
    ['ta-IN', ['what', 'when', 'where', 'who', 'harm', 'witnesses'], 'INCONSISTENCY'],
    ['od-IN', ['what', 'who', 'harm'], 'MISSING'],
  ] as const) {
    const db = openDb(':memory:');
    const st = R.createStatement(db, { language: lang });
    for (const k of keys) addAudio(db, st.id, 'original', k);
    await processStatement(db, st.id);
    const flags = R.currentFlags(db, st.id);
    assert.ok(flags.some((f) => f.type === type), `${lang} should have ${type}`);
    if (lang === 'od-IN') {
      const missing = flags.filter((f) => f.type === 'MISSING').map((f) => f.field);
      assert.deepEqual(missing.sort(), ['incident_date_time', 'location']);
      const fields = JSON.parse(R.latestVersion(db, st.id)!.fields_json);
      assert.equal(fields.location, null); // flagged, never filled in
    }
  }
});

test('free telling (one recording) is split into fields in Demo Mode', async () => {
  const db = openDb(':memory:');
  const st = R.createStatement(db, { language: 'kn-IN' });
  addAudio(db, st.id, 'original', 'free', 20);
  const sections = await processStatement(db, st.id);
  assert.ok(sections.length >= 6);
  const fields = JSON.parse(R.latestVersion(db, st.id)!.fields_json);
  assert.equal(fields.location.grounded, true);
});

test('flag quotes must match the transcript (mixed-script quote is removed)', () => {
  const flags = verifyFlagQuotes(
    [
      { type: 'ASSUMPTION', field: 'description', explanation: 'x', quote: 'उसने मेरा फ़ोन ले लिया' },
      { type: 'ALLEGATION_VS_FACT', field: 'accused', explanation: 'y', quote: 'उसने मेरा फ़ෝन' },
      { type: 'INCONSISTENCY', field: 'incident_date_time', explanation: 'z', quote: 'जब मैंने पैसे माँगे / तो उसने' },
      { type: 'MISSING', field: 'location', explanation: 'w', quote: '' },
    ],
    src,
  );
  assert.equal(flags[0].quote, 'उसने मेरा फ़ोन ले लिया');
  assert.equal(flags[1].quote, '');
  assert.match(flags[1].explanation, /did not match/);
  assert.equal(flags[2].quote, 'जब मैंने पैसे माँगे / तो उसने');
  assert.equal(flags[3].explanation, 'w');
});
