import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { DB } from './db/db.ts';
import * as R from './repo.ts';
import { checkPassword, issueToken, requireKiosk, requireOfficer } from './auth.ts';
import { config, llmKeyConfigured, llmProviderName, runtime, speechProviderName } from './config.ts';
import { LANGUAGES, getLanguage } from './languages.ts';
import { officerEdit, processStatement, readbackSections, reprocessSection } from './pipeline.ts';
import { getSpeech } from './services/speech.ts';
import { groundingRate } from './services/grounding.ts';
import { sha256 } from './util/hash.ts';
import { maskIdentifier } from './util/mask.ts';
import { wavDuration } from './util/wav.ts';
import type { FirFields } from './types.ts';
import { isFieldKey } from './types.ts';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });
const DAY = 24 * 3600 * 1000;

type Handler = (req: Request, res: Response) => Promise<unknown> | unknown;
const h = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => Promise.resolve(fn(req, res)).catch(next);

const MIME_EXT: Record<string, string> = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/wav': 'wav', 'audio/mpeg': 'mp3' };

export function buildRouter(db: DB) {
  const api = express.Router();

  // ------------------------------------------------------------ public
  api.get('/config', (_req, res) => {
    res.json({
      demoMode: runtime.demoMode,
      speechProvider: speechProviderName(),
      llmProvider: llmProviderName(),
      llmKeyConfigured: llmKeyConfigured(),
      sarvamConfigured: !!config.sarvamKey,
      languages: LANGUAGES,
    });
  });

  const ttsCache = new Map<string, Buffer>();
  api.post(
    '/tts',
    express.json(),
    h(async (req, res) => {
      const { text, language } = req.body ?? {};
      if (typeof text !== 'string' || !text.trim() || !getLanguage(language)) return res.status(400).json({ error: 'text and language required' });
      const key = sha256(`${language}|${text}`);
      let audio = ttsCache.get(key) ?? null;
      if (!audio) {
        try {
          audio = await getSpeech().tts(text, language);
        } catch (err) {
          console.warn('TTS failed, client will use browser voice:', (err as Error).message);
          audio = null;
        }
        if (audio) {
          if (ttsCache.size > 300) ttsCache.delete(ttsCache.keys().next().value!);
          ttsCache.set(key, audio);
        }
      }
      if (!audio) return res.status(204).end(); // client falls back to the browser voice
      res.type('audio/wav').send(audio);
    }),
  );

  api.post(
    '/auth/login',
    express.json(),
    h(async (req, res) => {
      const { username, password } = req.body ?? {};
      const user = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username ?? '')) as any;
      if (!user || !checkPassword(String(password ?? ''), user.password_hash)) return res.status(401).json({ error: 'Wrong username or password' });
      R.logAccess(db, user.id, null, 'login');
      res.json({ token: issueToken({ role: 'officer', uid: user.id, name: user.display_name, exp: Date.now() + DAY }), name: user.display_name });
    }),
  );

  // ------------------------------------------------------------ kiosk (complainant)
  api.post(
    '/kiosk/statements',
    express.json(),
    h(async (req, res) => {
      const lang = getLanguage(req.body?.language);
      if (!lang) return res.status(400).json({ error: 'Unknown language' });
      const st = R.createStatement(db, { language: lang.code, isDemo: runtime.demoMode });
      res.json({ id: st.id, reference: st.reference, token: issueToken({ role: 'kiosk', sid: st.id, exp: Date.now() + DAY }) });
    }),
  );

  api.post(
    '/kiosk/statements/:id/consent',
    requireKiosk,
    express.json(),
    h(async (req, res) => {
      const st = R.getStatement(db, String(req.params.id))!;
      R.addConsent(db, st.id, !!req.body?.given, String(req.body?.text ?? ''), st.language);
      res.json({ ok: true });
    }),
  );

  /** Store a recording. `original` = exact browser bytes (hashed); `working` = 16 kHz WAV copy. */
  function storeRecording(req: Request, statementId: string, kind: 'original' | 'correction', questionKey: string) {
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const original = files?.original?.[0];
    if (!original) throw Object.assign(new Error('No audio uploaded'), { status: 400 });
    const working = files?.working?.[0];
    const id = randomUUID();
    const dir = path.join(config.dataDir, 'audio', statementId);
    fs.mkdirSync(dir, { recursive: true });
    const mime = (original.mimetype || 'application/octet-stream').split(';')[0];
    const originalPath = path.join(dir, `${id}.original.${MIME_EXT[mime] ?? 'bin'}`);
    fs.writeFileSync(originalPath, original.buffer, { flag: 'wx' }); // never overwrite
    let workingPath: string | null = null;
    let duration: number | null = null;
    if (working) {
      workingPath = path.join(dir, `${id}.working.wav`);
      fs.writeFileSync(workingPath, working.buffer, { flag: 'wx' });
      try {
        duration = wavDuration(working.buffer);
      } catch {
        duration = null;
      }
    }
    const ct = typeof req.body?.client_transcript === 'string' ? req.body.client_transcript.slice(0, 20000) : null;
    return R.addRecording(db, {
      id,
      statement_id: statementId,
      kind,
      question_key: questionKey,
      original_path: originalPath,
      original_mime: mime,
      working_path: workingPath,
      sha256: sha256(fs.readFileSync(originalPath)), // hash of the stored bytes (SRS-P-003)
      duration_sec: duration ?? (Number(req.body?.duration_sec) || null),
      client_transcript: ct,
    });
  }

  const audioFields = upload.fields([
    { name: 'original', maxCount: 1 },
    { name: 'working', maxCount: 1 },
  ]);

  api.post(
    '/kiosk/statements/:id/recordings',
    requireKiosk,
    audioFields,
    h(async (req, res) => {
      const st = R.getStatement(db, String(req.params.id))!;
      if (st.status !== 'recording') return res.status(409).json({ error: 'Statement is no longer recording' });
      const q = String(req.body?.question_key ?? 'free');
      const rec = storeRecording(req, st.id, 'original', q);
      res.json({ recordingId: rec.id, sha256: rec.sha256 });
    }),
  );

  api.post(
    '/kiosk/statements/:id/process',
    requireKiosk,
    h(async (req, res) => {
      const st = R.getStatement(db, String(req.params.id))!;
      if (st.status === 'readback') return res.json({ sections: readbackSections(JSON.parse(R.latestVersion(db, st.id)!.fields_json)) });
      if (st.status !== 'recording' && st.status !== 'error') return res.status(409).json({ error: `Cannot process in status ${st.status}` });
      res.json({ sections: await processStatement(db, st.id) });
    }),
  );

  api.post(
    '/kiosk/statements/:id/sections/:section/correction',
    requireKiosk,
    audioFields,
    h(async (req, res) => {
      const st = R.getStatement(db, String(req.params.id))!;
      const section = String(req.params.section);
      if (!isFieldKey(section)) return res.status(400).json({ error: 'Unknown section' });
      if (st.status !== 'readback') return res.status(409).json({ error: 'Corrections are only possible during read-back' });
      const rec = storeRecording(req, st.id, 'correction', section);
      res.json({ section: await reprocessSection(db, st.id, section, rec.id) });
    }),
  );

  api.post(
    '/kiosk/statements/:id/submit',
    requireKiosk,
    h(async (req, res) => {
      const st = R.getStatement(db, String(req.params.id))!;
      if (st.status !== 'readback') return res.status(409).json({ error: 'Nothing to submit' });
      R.setStatus(db, st.id, 'pending_review', 'complainant confirmed read-back');
      res.json({ reference: st.reference });
    }),
  );

  // ------------------------------------------------------------ officer
  const off = express.Router();
  off.use(requireOfficer);

  off.post('/demo', express.json(), (req, res) => {
    runtime.demoMode = !!req.body?.enabled;
    R.logAccess(db, (req.auth as any).uid, null, `demo_mode=${runtime.demoMode}`);
    res.json({ demoMode: runtime.demoMode, speechProvider: speechProviderName(), llmProvider: llmProviderName() });
  });

  off.get('/statements', (req, res) => {
    const rows = db.prepare(`SELECT * FROM statements WHERE status != 'recording' ORDER BY created_at DESC`).all() as unknown as R.StatementRow[];
    R.logAccess(db, (req.auth as any).uid, null, 'list');
    res.json(
      rows.map((s) => ({
        id: s.id,
        reference: s.reference,
        language: s.language,
        status: s.status,
        created_at: s.created_at,
        is_demo: !!s.is_demo,
        phone: maskIdentifier(s.complainant_phone), // masked server-side (SRS-O-003)
        id_number: maskIdentifier(s.complainant_id_number),
        flag_count: R.currentFlags(db, s.id).length,
      })),
    );
  });

  off.get('/statements/:id', (req, res) => {
    const st = R.getStatement(db, String(req.params.id));
    if (!st) return res.status(404).json({ error: 'Not found' });
    R.logAccess(db, (req.auth as any).uid, st.id, 'view');
    const versions = R.listVersions(db, st.id);
    const latest = versions[versions.length - 1];
    const fields: FirFields | null = latest ? JSON.parse(latest.fields_json) : null;
    res.json({
      statement: {
        id: st.id,
        reference: st.reference,
        language: st.language,
        status: st.status,
        created_at: st.created_at,
        is_demo: !!st.is_demo,
        phone: maskIdentifier(st.complainant_phone),
        id_number: maskIdentifier(st.complainant_id_number),
      },
      consent: R.latestConsent(db, st.id) ?? null,
      answers: R.listAnswers(db, st.id).map((a) => ({
        recording_id: a.recording.id,
        kind: a.recording.kind,
        question_key: a.recording.question_key,
        sha256: a.recording.sha256,
        duration_sec: a.recording.duration_sec,
        created_at: a.recording.created_at,
        transcript: a.transcript,
        stt_provider: a.stt_provider,
        translation: a.translation,
        translation_provider: a.translation_provider,
      })),
      fields,
      version: latest ? { id: latest.id, version: latest.version, hash: latest.hash, prev_hash: latest.prev_hash } : null,
      versions: versions.map((v) => ({ id: v.id, version: v.version, author: v.author, reason: v.reason, hash: v.hash, prev_hash: v.prev_hash, created_at: v.created_at })),
      chain: R.verifyChain(db, st.id),
      grounding: fields ? groundingRate(fields) : null,
      flags: R.currentFlags(db, st.id),
      suggestions: R.latestSuggestions(db, st.id),
      corrections: R.listCorrections(db, st.id),
      edits: R.listOfficerEdits(db, st.id),
      approval: R.latestApproval(db, st.id) ?? null,
      readback: fields ? readbackSections(fields) : [],
    });
  });

  off.get('/statements/:id/versions/:version', (req, res) => {
    const v = R.listVersions(db, String(req.params.id)).find((x) => x.version === Number(req.params.version));
    if (!v) return res.status(404).json({ error: 'Not found' });
    res.json({ ...v, fields: JSON.parse(v.fields_json) });
  });

  off.post(
    '/statements/:id/edits',
    express.json(),
    h(async (req, res) => {
      const st = R.getStatement(db, String(req.params.id));
      if (!st) return res.status(404).json({ error: 'Not found' });
      if (st.status === 'approved') return res.status(409).json({ error: 'Approved statements cannot be edited' });
      const { field, index, value } = req.body ?? {};
      if (!isFieldKey(field) || typeof value !== 'string' || !value.trim()) return res.status(400).json({ error: 'field and value required' });
      const fields = await officerEdit(db, st.id, (req.auth as any).uid, field, typeof index === 'number' ? index : null, value.trim());
      res.json({ fields });
    }),
  );

  off.post('/statements/:id/approve', (req, res) => {
    const st = R.getStatement(db, String(req.params.id));
    if (!st) return res.status(404).json({ error: 'Not found' });
    if (st.status !== 'pending_review') return res.status(409).json({ error: `Cannot approve in status ${st.status}` });
    const latest = R.latestVersion(db, st.id)!;
    R.addApproval(db, st.id, latest.id, (req.auth as any).uid);
    R.setStatus(db, st.id, 'approved', `approved version ${latest.version}`);
    R.logAccess(db, (req.auth as any).uid, st.id, 'approve');
    res.json({ ok: true });
  });

  off.get('/recordings/:rid/audio', (req, res) => {
    const rec = R.getRecording(db, String(req.params.rid));
    if (!rec) return res.status(404).end();
    const which = req.query.which === 'original' ? rec.original_path : (rec.working_path ?? rec.original_path);
    R.logAccess(db, (req.auth as any).uid, rec.statement_id, `play ${rec.id}`);
    res.sendFile(path.resolve(which));
  });

  api.use('/officer', off);

  // ------------------------------------------------------------ errors
  api.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    res.status(err.status ?? 500).json({ error: err.message ?? 'Server error' });
  });

  return api;
}
