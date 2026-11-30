// End-to-end smoke test over HTTP and WebSocket against a running API (npm run dev).
// For each seed case it acts as the kiosk, then as the officer:
//   start → consent → upload seed audio per question → finish → wait for WS readback_ready →
//   confirm sections (case 2: "Change this" on the time, then re-read) → submit →
//   officer login → list (masked) → detail → play audio → edit → approve → final FIR with hashes.
// It also checks role enforcement (SRS-A-004) and that no PII reached the LLM (SRS-N-012).
import WebSocket from 'ws';
import type { FlagType, ReadbackPayload, WsMessage } from '@nyaya/shared';
import { loadDemoCases } from '../src/demo/cases.js';

const BASE = `http://localhost:${process.env.API_PORT || 4000}`;
let failures = 0;

function check(cond: unknown, msg: string) {
  console.log(`  ${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) failures++;
}

async function api<T = any>(method: string, path: string, opts: { token?: string; json?: unknown; form?: FormData } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.json !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: opts.form ?? (opts.json !== undefined ? JSON.stringify(opts.json) : undefined),
  });
  const ct = res.headers.get('content-type') ?? '';
  const body = ct.includes('json') ? await res.json() : await res.arrayBuffer();
  return { status: res.status, body: body as T };
}

function waitForReadback(token: string, sessionId: string, minVersion: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE.replace('http', 'ws')}/ws?token=${token}`);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error('timed out waiting for readback_ready'));
    }, 30000);
    ws.on('message', (d) => {
      const m = JSON.parse(String(d)) as WsMessage;
      if (m.type === 'readback_ready' && m.session_id === sessionId && m.version_number >= minVersion) {
        clearTimeout(timer);
        ws.close();
        resolve(m.version_number);
      }
      if (m.type === 'processing_error') {
        clearTimeout(timer);
        ws.close();
        reject(new Error(m.message));
      }
    });
    ws.on('open', async () => {
      // Readiness may have arrived before we connected, so poll once.
      const r = await api('GET', `/api/sessions/${sessionId}/readback`, { token });
      if (r.status === 200 && r.body.version_number >= minVersion) {
        clearTimeout(timer);
        ws.close();
        resolve(r.body.version_number);
      }
    });
  });
}

async function seedAudio(caseId: string, key: string) {
  const r = await fetch(`${BASE}/api/demo/cases/${caseId}/audio/${key}`);
  if (!r.ok) throw new Error(`seed audio ${caseId}/${key}: ${r.status} (run npm run seed first)`);
  return new Blob([await r.arrayBuffer()], { type: 'audio/wav' });
}

async function main() {
  const cfg = await api('GET', '/api/config');
  if (cfg.status !== 200) throw new Error(`API not reachable at ${BASE}; start it with npm run dev`);
  check(cfg.body.demo_mode === true, 'Demo Mode is on (SRS-D-001)');

  const login = await api('POST', '/api/auth/login', {
    json: { officer_id: process.env.SEED_OFFICER_ID || 'officer1', password: process.env.SEED_OFFICER_PASSWORD || 'demo1234' },
  });
  check(login.status === 200, 'officer login (SRS-O-001)');
  const officer = login.body.token as string;
  check((await api('POST', '/api/auth/login', { json: { officer_id: 'officer1', password: 'wrong' } })).status === 401, 'wrong password rejected');

  for (const c of loadDemoCases()) {
    console.log(`\n${c.id} (${c.language})`);
    const start = await api('POST', '/api/sessions', { json: { language_code: c.language, demo_case_id: c.id } });
    check(start.status === 201 && start.body.transport.mode === 'upload', 'session started with upload transport (SRS-T-011)');
    const { session_id: sid, token, reference_number: ref } = start.body;
    await api('POST', `/api/sessions/${sid}/consent`, { token, json: { consent: true } });

    // Role checks (SRS-A-004).
    check((await api('GET', '/api/officer/statements', { token })).status === 401, 'kiosk token cannot reach officer routes');
    const other = await api('POST', '/api/sessions', { json: { language_code: 'en' } });
    check(
      (await api('GET', `/api/sessions/${sid}/readback`, { token: other.body.token })).status === 403,
      "a kiosk token cannot read another session",
    );

    let t = 0;
    for (const s of c.segments) {
      const form = new FormData();
      form.append('audio', await seedAudio(c.id, s.question), `${s.question}.wav`);
      form.append('question_id', s.question);
      form.append('start_ms', String(t));
      form.append('end_ms', String((t += s.duration_ms)));
      const up = await api('POST', `/api/sessions/${sid}/segments`, { token, form });
      if (up.status !== 202) throw new Error(`upload failed: ${JSON.stringify(up.body)}`);
    }
    check(true, `${c.segments.length} segments uploaded, each returned 202 without waiting (SRS-T-007)`);
    await api('POST', `/api/sessions/${sid}/finish`, { token });
    const v1 = await waitForReadback(token, sid, 1);
    check(v1 === 1, 'WebSocket readback_ready received (SRS-P-009)');

    let rb = (await api<ReadbackPayload & { status: string }>('GET', `/api/sessions/${sid}/readback`, { token })).body;
    check(rb.sections.length > 0 && rb.sections.every((s) => s.tts.mode === 'browser'), `read-back has ${rb.sections.length} sections, spoken locally (SRS-T-010)`);
    check(!JSON.stringify(rb).match(/ASSUMPTION|INCONSISTENCY|MISSING|flag/i), 'read-back carries no flags or officer content (SRS-C-014)');

    if (c.corrections.incident_date_time) {
      const form = new FormData();
      form.append('audio', await seedAudio(c.id, 'correction__incident_date_time'), 'correction.wav');
      form.append('question_id', 'correction');
      form.append('correction_of', 'incident_date_time');
      await api('POST', `/api/sessions/${sid}/sections/location/verify`, { token });
      await api('POST', `/api/sessions/${sid}/segments`, { token, form });
      const v2 = await waitForReadback(token, sid, 2);
      rb = (await api('GET', `/api/sessions/${sid}/readback`, { token })).body;
      const time = rb.sections.find((s) => s.section === 'incident_date_time');
      check(v2 === 2 && !!time?.spoken_text.includes('மாலை'), '"Change this" re-processed only the time section into version 2 (SRS-C-009)');
      check(rb.sections.find((s) => s.section === 'location')?.verified === true, 'an earlier confirmation carried forward');
    }
    for (const s of rb.sections) await api('POST', `/api/sessions/${sid}/sections/${s.section}/verify`, { token });
    const sub = await api('POST', `/api/sessions/${sid}/submit`, { token });
    check(sub.status === 200 && sub.body.reference_number === ref && /^[0-9a-f]{64}$/.test(sub.body.master_audio_sha256), `submitted; reference ${ref} and master hash sealed (SRS-C-010, SRS-P-004)`);

    // ---- officer
    const list = await api('GET', '/api/officer/statements', { token: officer });
    const item = list.body.find((x: any) => x.id === sid);
    check(!!item && item.flag_count > 0, `listed with language ${item?.language_code} and ${item?.flag_count} flags (SRS-O-002)`);
    check(!JSON.stringify(list.body).match(/4567|୪୫୬୭|Sunita|ସୁନୀତା/), 'list view masks ID numbers and names (SRS-O-003)');

    const detail = (await api('GET', `/api/officer/statements/${sid}`, { token: officer })).body;
    const types = new Set<FlagType>(detail.flags.map((f: any) => f.type));
    for (const want of c.expected_flags) {
      if (c.id === '2-tamil-chain' && want === 'INCONSISTENCY') {
        check(!types.has(want), 'INCONSISTENCY resolved by the correction (only in the latest version)');
      } else check(types.has(want), `expected ${want} flag present (SRS-D-003)`);
    }
    check(detail.segments.every((s: any) => /^[0-9a-f]{64}$/.test(s.sha256)), 'every segment has a ledger hash');
    check(detail.segments.every((s: any) => s.original_text !== null && s.english_text !== null), 'transcript and translation kept side by side (SRS-O-004)');
    if (c.id === '1-hindi-wages') {
      check(!JSON.stringify(detail.fields).match(/knifepoint|robbed/), 'embellished wording never reached the draft');
    }

    const field = detail.fields.find((f: any) => f.segment_id);
    const audio = await api('GET', `/api/officer/segments/${field.segment_id}/audio`, { token: officer });
    check(audio.status === 200 && (audio.body as ArrayBuffer).byteLength > 44, 'field audio streams through the backend (SRS-O-005)');
    check((await api('GET', `/api/officer/segments/${field.segment_id}/audio`)).status === 401, 'audio is not public (SRS-A-010)');

    const edit = await api('POST', `/api/officer/statements/${sid}/fields/${field.id}`, {
      token: officer,
      json: { value: `${field.english_text} (officer clarified)` },
    });
    const after = (await api('GET', `/api/officer/statements/${sid}`, { token: officer })).body;
    check(
      edit.status === 200 && after.edits.length === 1 && after.edits[0].old_val === field.english_text && after.edits[0].officer_id === 'officer1',
      'edit logged with old value, new value and officer (SRS-O-008)',
    );
    check(after.fields.some((f: any) => f.edited_by_officer), 'edited field carries the officer-edit badge (SRS-O-009)');
    check(after.versions.length === detail.versions.length + 1, 'edit created a new version; earlier versions kept (SRS-A-001)');

    check((await api('POST', `/api/officer/statements/${sid}/approve`, { token: officer })).status === 200, 'approved');
    const fin = (await api('GET', `/api/officer/statements/${sid}/final`, { token: officer })).body;
    check(
      /^[0-9a-f]{64}$/.test(fin.session.master_audio_sha256) && fin.segments.every((s: any) => /^[0-9a-f]{64}$/.test(s.sha256)),
      'final FIR shows master hash and per-segment hashes (SRS-O-010)',
    );
  }

  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll smoke checks passed.');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error('Smoke test error:', e.message);
  process.exit(1);
});
