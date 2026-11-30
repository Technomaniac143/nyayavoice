// Phase 2 end to end, over HTTP against Postgres, with a FAKE Agora Cloud Recording service.
// The fake answers acquire, start and stop at the documented paths. On stop it "uploads"
// HLS + MP3 files into our storage under the requested prefix, the way the real recorder
// does. That lets the real routes, ingest, webhook, sweeper and pipeline run.
// Exit criterion (phases doc): "A recording lands in our bucket, and its hash is in the
// ledger before any AI job runs."
import { createHash, createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import http from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccessToken2 } from 'agora-token/src/AccessToken2.js';
import type { WsMessage } from '@nyaya/shared';
import { createApp } from '../src/app.js';
import { closePool, getPool } from '../src/db/pool.js';
import { getDemoCase, loadDemoCases } from '../src/demo/cases.js';
import { waitForSessionAudio } from '../src/domain/agoraIngest.js';
import { createJobHandler, type PipelineContext } from '../src/pipeline/runner.js';
import { sweepOnce } from '../src/pipeline/sweeper.js';
import { MockLlmService } from '../src/services/llm/MockLlmService.js';
import { RuleBasedMasker } from '../src/services/masking/RuleBasedMasker.js';
import { InProcessQueue } from '../src/services/queue/InProcessQueue.js';
import { MockSpeechService } from '../src/services/speech/MockSpeechService.js';
import { LocalWriteOnceStorage } from '../src/services/storage/LocalWriteOnceStorage.js';
import { AgoraTransport, KIOSK_UID } from '../src/services/transport/agora/AgoraTransport.js';
import { CloudRecordingClient, type FetchLike } from '../src/services/transport/agora/cloudRecording.js';
import { Notifier } from '../src/ws/notifier.js';
import { hasDb } from './helpers.js';

const WEBHOOK_SECRET = 'test-webhook-secret';
process.env.AGORA_WEBHOOK_SECRET = WEBHOOK_SECRET;

/** Simulates Agora Cloud Recording plus its uploader writing into our bucket. */
class FakeAgora {
  stopStatus: 'uploaded' | 'stranded' = 'uploaded';
  slices = 1;
  failNextStopWith435 = false;
  calls: { op: string; body: any }[] = [];
  private byRid = new Map<string, { prefix: string; cname: string; sid: string }>();
  written = new Map<string, Buffer>(); // sid → the MP3 bytes as uploaded (all slices concatenated)
  constructor(private storage: LocalWriteOnceStorage) {}

  /** What the recorder uploads for one recording. */
  async upload(sid: string) {
    const r = [...this.byRid.values()].find((x) => x.sid === sid)!;
    const dir = r.prefix;
    const base = `${sid}_${r.cname.replace(/_/g, '-')}__uid_s_${KIOSK_UID}__uid_e`;
    await this.storage.putNew(`${dir}/${base}_mp3.m3u8`, Buffer.from('#EXTM3U\n'));
    await this.storage.putNew(`${dir}/${base}_20261130120000000_mp3.ts`, Buffer.from('ts-bytes'));
    const parts: Buffer[] = [];
    for (let i = 0; i < this.slices; i++) {
      const bytes = Buffer.from(`ID3 fake mp3 ${sid} slice ${i} ${'x'.repeat(200)}`);
      parts.push(bytes);
      await this.storage.putNew(`${dir}/${base}_${i}_mp3.mp3`, bytes);
    }
    this.written.set(sid, Buffer.concat(parts));
  }

  fetch: FetchLike = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    const ok = (j: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(j) });
    if (url.endsWith('/acquire')) {
      this.calls.push({ op: 'acquire', body });
      const rid = `rid${this.calls.length}`;
      this.byRid.set(rid, { prefix: '', cname: body.cname, sid: '' });
      return ok({ resourceId: rid });
    }
    const m = /resourceid\/([^/]+)\/(?:sid\/([^/]+)\/)?mode\/raw\/(start|stop|query)$/.exec(url)!;
    const [, rid, sid, op] = m;
    this.calls.push({ op, body });
    if (op === 'start') {
      const newSid = `sid${rid}`;
      this.byRid.set(rid, { prefix: body.clientRequest.storageConfig.fileNamePrefix.join('/'), cname: body.cname, sid: newSid });
      return ok({ resourceId: rid, sid: newSid, cname: body.cname, uid: body.uid });
    }
    if (op === 'stop') {
      if (this.failNextStopWith435) {
        this.failNextStopWith435 = false;
        return { ok: false, status: 404, text: async () => JSON.stringify({ code: 435, reason: 'no recorded data' }) };
      }
      if (this.stopStatus === 'uploaded') await this.upload(sid!);
      return ok({ resourceId: rid, sid, serverResponse: { fileListMode: 'json', fileList: [], uploadingStatus: this.stopStatus } });
    }
    return ok({});
  };
}

describe.skipIf(!hasDb)('Agora transport end to end (fake Cloud Recording)', () => {
  let base: string;
  let server: http.Server;
  let fake: FakeAgora;
  let queue: InProcessQueue;
  let deps: Parameters<typeof createApp>[0];
  const messages: WsMessage[] = [];
  const errors: unknown[] = [];

  beforeAll(async () => {
    const storage = new LocalWriteOnceStorage(path.resolve('.test-storage/agora'));
    fake = new FakeAgora(storage);
    const transport = new AgoraTransport(
      getPool,
      {
        appId: '970CA35de60c44645bbae8a215061b33',
        appCertificate: '5CFd2fd1755d40ecb72977518be15d3b',
        tokenTtlSeconds: 1800,
        maxIdleSeconds: 120,
        storage: { vendor: 1, region: 14, bucket: 'evidence-mumbai', accessKey: 'AK', secretKey: 'SK' },
      },
      new CloudRecordingClient({ appId: 'APP', customerId: 'c', customerSecret: 's', base: 'https://api.agora.io', fetch: fake.fetch }),
    );
    const services = {
      transport,
      storage,
      speech: new MockSpeechService(),
      masking: new RuleBasedMasker(loadDemoCases().flatMap((c) => c.names)),
      llm: new MockLlmService(),
    };
    const notifier = new Notifier();
    const db = getPool();
    const ctx: PipelineContext = {
      db,
      services,
      notify: (_s, m) => messages.push(m),
      awaitAudio: (sid) => waitForSessionAudio({ db, storage, queue }, sid, 5000, 100),
    };
    queue = new InProcessQueue(createJobHandler(ctx), (_j, e) => errors.push(e));
    deps = { db, services, queue, notifier };
    server = http.createServer(createApp(deps));
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://localhost:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    await closePool();
  });

  const api = async (method: string, p: string, token?: string, json?: unknown) => {
    const res = await fetch(base + p, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { 'Content-Type': 'application/json' } : {}) },
      body: json ? JSON.stringify(json) : undefined,
    });
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  };
  const webhook = (body: unknown, secret = WEBHOOK_SECRET) => {
    const raw = JSON.stringify(body);
    return fetch(`${base}/api/agora/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Agora-Signature-V2': createHmac('sha256', secret).update(raw).digest('hex') },
      body: raw,
    });
  };

  async function startSession(caseId: string) {
    const c = getDemoCase(caseId)!;
    const s = await api('POST', '/api/sessions', undefined, { language_code: c.language, demo_case_id: c.id });
    expect(s.status).toBe(201);
    return { c, sid: s.body.session_id as string, token: s.body.token as string, transport: s.body.transport };
  }
  async function record(sid: string, token: string, question: string, extra: Record<string, unknown> = {}) {
    const st = await api('POST', `/api/sessions/${sid}/recordings`, token, { question_id: question, ...extra });
    expect(st.status).toBe(201);
    const done = await api('POST', `/api/sessions/${sid}/recordings/${st.body.recording_id}/complete`, token, { start_ms: 0, end_ms: 4000 });
    return { rid: st.body.recording_id as string, done };
  }

  it('issues a per-session encrypted India channel and a token scoped to it (SRS-T-001/002/003/004)', async () => {
    const { sid, transport } = await startSession('2-tamil-chain');
    expect(transport).toMatchObject({ mode: 'agora', channel: `fir_session_${sid}`, uid: KIOSK_UID, area: 'INDIA', proxyMode: 5 });
    expect(transport.encryption.mode).toBe('aes-256-gcm2');
    expect(Buffer.from(transport.encryption.saltBase64, 'base64')).toHaveLength(32);
    const at = new AccessToken2();
    expect(at.from_string(transport.token)).toBe(true);
    const svc = Object.values(at.services as Record<string, any>)[0];
    expect(Buffer.from(svc.__channel_name).toString()).toBe(`fir_session_${sid}`);
    expect(Buffer.from(svc.__uid).toString()).toBe(String(KIOSK_UID));
    expect(at.expire).toBe(1800);
    expect(JSON.stringify(transport)).not.toContain('5CFd2fd1755d40ecb72977518be15d3b'); // the certificate never leaves the server
    const row = await getPool().query('SELECT channel_key_enc FROM fir_sessions WHERE id = $1', [sid]);
    expect(row.rows[0].channel_key_enc).not.toContain(transport.encryption.secret); // encrypted at rest
  });

  it('records each answer, lands the MP3 in our bucket and hashes it before any AI job (Phase 2 exit)', async () => {
    const { c, sid, token, transport } = await startSession('2-tamil-chain');
    for (const s of c.segments) {
      const { done } = await record(sid, token, s.question);
      expect(done.status).toBe(202);
      expect(done.body).toMatchObject({ uploading_status: 'uploaded', ingest: 'ingested' });
    }
    // The recorder used the session's key, subscribed only the kiosk, and recorded audio only, as MP3.
    const starts = fake.calls.filter((x) => x.op === 'start').slice(-6);
    for (const st of starts) {
      expect(st.body.cname).toBe(`fir_session_${sid}`);
      expect(st.body.clientRequest.recordingConfig).toMatchObject({
        subscribeAudioUids: [String(KIOSK_UID)],
        streamTypes: 0,
        decryptionMode: 8,
        secret: transport.encryption.secret,
        salt: transport.encryption.saltBase64,
      });
      expect(st.body.clientRequest.storageConfig).toMatchObject({ vendor: 1, region: 14, bucket: 'evidence-mumbai' });
      expect(st.body.clientRequest.storageConfig.fileNamePrefix.every((p: string) => /^[A-Za-z0-9]+$/.test(p))).toBe(true);
    }

    expect((await api('POST', `/api/sessions/${sid}/finish`, token)).status).toBe(202);
    await queue.drain();
    expect(errors).toEqual([]);
    expect(messages).toContainEqual({ type: 'readback_ready', session_id: sid, version_number: 1 });

    const segs = await getPool().query(
      `SELECT s.id, s.source, s.mime_type, s.storage_uri, l.sha256, l.hashed_at,
         (SELECT min(created_at) FROM pipeline_jobs j WHERE j.segment_id = s.id AND j.stage = 'transcribe') AS first_ai,
         r.sid AS agora_sid, r.assembly
       FROM audio_segments s JOIN audio_ledger l ON l.segment_id = s.id JOIN agora_recordings r ON r.segment_id = s.id
       WHERE s.session_id = $1`,
      [sid],
    );
    expect(segs.rowCount).toBe(6);
    for (const s of segs.rows) {
      expect(s).toMatchObject({ source: 'agora', mime_type: 'audio/mpeg' });
      expect(s.storage_uri).toMatch(/_0_mp3\.mp3$/);
      expect(s.assembly.procedure).toBe('single-mp3-v1');
      // The ledger hash is over exactly the bytes Agora uploaded.
      expect(s.sha256).toBe(createHash('sha256').update(fake.written.get(s.agora_sid)!).digest('hex'));
      expect(s.hashed_at.getTime()).toBeLessThanOrEqual(s.first_ai.getTime());
    }
    const flags = await getPool().query(
      `SELECT type FROM flags f JOIN fir_versions v ON v.id = f.version_id WHERE v.session_id = $1`,
      [sid],
    );
    expect(flags.rows.map((x) => x.type)).toContain('INCONSISTENCY'); // the same pipeline result as the upload transport

    // Nothing is left running (SRS-T-008, SRS-N-014).
    const active = await getPool().query(`SELECT count(*)::int n FROM agora_recordings WHERE session_id = $1 AND status IN ('starting','recording')`, [sid]);
    expect(active.rows[0].n).toBe(0);
    const ev = await getPool().query(`SELECT event FROM transport_events WHERE session_id = $1 ORDER BY id`, [sid]);
    expect(ev.rows.map((x) => x.event)).toEqual(['channel_created', 'session_ended']);
  });

  it('a spoken correction over Agora re-processes only that section (SRS-C-009, SRS-R-001)', async () => {
    const { c, sid, token } = await startSession('2-tamil-chain');
    for (const s of c.segments) await record(sid, token, s.question);
    await api('POST', `/api/sessions/${sid}/finish`, token);
    await queue.drain();
    const { done } = await record(sid, token, 'correction', { correction_of: 'incident_date_time' });
    expect(done.body.ingest).toBe('ingested');
    await queue.drain();
    expect(errors).toEqual([]);
    const v = await getPool().query(
      `SELECT v.version_number, f.verbatim_text FROM fir_fields f JOIN fir_versions v ON v.id = f.version_id
       WHERE v.session_id = $1 AND f.field_name = 'incident_date_time' ORDER BY v.version_number`,
      [sid],
    );
    expect(v.rows.map((r) => r.version_number)).toEqual([1, 2]);
    expect(v.rows[1].verbatim_text).toContain('மாலை சுமார் ஆறு');
  });

  it('uploads that finish late arrive by verified webhook; bad signatures and redelivery are harmless', async () => {
    const { sid, token } = await startSession('3-odia-documents');
    fake.stopStatus = 'stranded';
    const { rid, done } = await record(sid, token, 'what');
    fake.stopStatus = 'uploaded';
    expect(done.body).toMatchObject({ uploading_status: 'stranded', ingest: 'not_ready' });
    const rec = await getPool().query('SELECT sid FROM agora_recordings WHERE id = $1', [rid]);
    const agoraSid = rec.rows[0].sid;
    await fake.upload(agoraSid); // the uploader finishes later

    const event = { noticeId: `n-${rid}`, productId: 3, eventType: 31, notifyMs: Date.now(), payload: { sid: agoraSid, cname: `fir_session_${sid}`, details: { msgName: 'uploaded', status: 0 } } };
    expect((await webhook(event, 'wrong-secret')).status).toBe(401);
    expect((await getPool().query('SELECT status FROM agora_recordings WHERE id = $1', [rid])).rows[0].status).toBe('stopped');

    expect((await webhook(event)).status).toBe(200);
    expect((await webhook(event)).status).toBe(200); // redelivered
    await new Promise((r) => setTimeout(r, 300));
    await queue.drain();
    const segs = await getPool().query(`SELECT count(*)::int n FROM audio_segments WHERE session_id = $1`, [sid]);
    expect(segs.rows[0].n).toBe(1);
    const ledger = await getPool().query(
      `SELECT l.sha256 FROM audio_ledger l JOIN agora_recordings r ON r.segment_id = l.segment_id WHERE r.id = $1`,
      [rid],
    );
    expect(ledger.rows[0].sha256).toBe(createHash('sha256').update(fake.written.get(agoraSid)!).digest('hex'));
  });

  it('the sweeper stops orphaned recordings and still keeps their audio (SRS-T-009, SRS-N-005)', async () => {
    const { sid, token } = await startSession('1-hindi-wages');
    const st = await api('POST', `/api/sessions/${sid}/recordings`, token, { question_id: 'what' });
    // The kiosk vanished mid-answer. Age the recording past the token lifetime.
    await getPool().query(`UPDATE agora_recordings SET started_at = clock_timestamp() - interval '2 hours' WHERE id = $1`, [st.body.recording_id]);
    const r = await sweepOnce({ db: getPool(), storage: deps.services.storage, queue, transport: deps.services.transport });
    expect(r.orphansStopped).toBe(1);
    const rec = await getPool().query('SELECT status, error, segment_id FROM agora_recordings WHERE id = $1', [st.body.recording_id]);
    expect(rec.rows[0].status).toBe('ingested');
    expect(rec.rows[0].error).toMatch(/orphaned/);
    const ev = await getPool().query(`SELECT event FROM transport_events WHERE session_id = $1 AND event = 'orphan_stopped'`, [sid]);
    expect(ev.rowCount).toBe(1);
    await queue.drain();
    const l = await getPool().query('SELECT 1 FROM audio_ledger WHERE segment_id = $1', [rec.rows[0].segment_id]);
    expect(l.rowCount).toBe(1);
  });

  it('several MP3 slices are combined by the fixed, logged procedure, and that file is hashed (SRS-T-012)', async () => {
    const { sid, token } = await startSession('1-hindi-wages');
    fake.slices = 3;
    const { rid } = await record(sid, token, 'what');
    fake.slices = 1;
    await queue.drain();
    const r = await getPool().query(
      `SELECT r.sid, r.assembly, s.storage_uri, l.sha256 FROM agora_recordings r JOIN audio_segments s ON s.id = r.segment_id
       JOIN audio_ledger l ON l.segment_id = s.id WHERE r.id = $1`,
      [rid],
    );
    const row = r.rows[0];
    expect(row.assembly.procedure).toBe('concat-mp3-slices-index-order-v1');
    expect(row.assembly.sources.map((s: any) => s.key.match(/_(\d)_mp3\.mp3$/)[1])).toEqual(['0', '1', '2']);
    expect(row.assembly.sources.every((s: any) => /^[0-9a-f]{64}$/.test(s.sha256))).toBe(true);
    expect(row.storage_uri).toContain('/assembled/');
    expect(row.sha256).toBe(createHash('sha256').update(fake.written.get(row.sid)!).digest('hex'));
  });

  it('when no audio reached the recorder, Done returns an error the kiosk can retry (SRS-C-016)', async () => {
    const { sid, token } = await startSession('1-hindi-wages');
    const st = await api('POST', `/api/sessions/${sid}/recordings`, token, { question_id: 'when' });
    fake.failNextStopWith435 = true;
    const done = await api('POST', `/api/sessions/${sid}/recordings/${st.body.recording_id}/complete`, token, {});
    expect(done.status).toBe(502);
    const rec = await getPool().query('SELECT status, error FROM agora_recordings WHERE id = $1', [st.body.recording_id]);
    expect(rec.rows[0]).toMatchObject({ status: 'failed', error: 'no audio reached the recorder' });
    const again = await record(sid, token, 'when');
    expect(again.done.body.ingest).toBe('ingested');
  });

  it('a kiosk token cannot start recordings in another session (SRS-A-004)', async () => {
    const a = await startSession('1-hindi-wages');
    const b = await startSession('1-hindi-wages');
    expect((await api('POST', `/api/sessions/${b.sid}/recordings`, a.token, { question_id: 'what' })).status).toBe(403);
  });
});
