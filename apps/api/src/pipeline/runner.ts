// The processing pipeline (SRS-P-009). Fixed order:
//   per segment:   hash → transcribe → translate → mask
//   per statement: structure → flag → unmask → tts
// Hash first: transcribe refuses to run until the segment's hash is in the ledger
// (SRS-P-003, SRS-T-007). The database enforces this as well (transcripts → audio_ledger FK).
// Every stage writes 'started' and 'succeeded'/'failed'/'skipped' to pipeline_jobs, which
// is the evidence for SRS-N-013. Stages are idempotent: re-running one never duplicates
// records (SRS-P-010).
import type pg from 'pg';
import { languageInfo, sectionLabel, SECTION_ORDER, type FieldName, type PipelineStage, type StructuredDraft, type WsMessage } from '@nyaya/shared';
import { withTransaction } from '../db/pool.js';
import { entriesOf, latestVersion, rowsFromDraft, sha256Hex, writeVersion } from '../domain/versions.js';
import { applyGuardrails, type GuardFlag } from '../guardrails/grounding.js';
import { missingFlags } from '../guardrails/rules.js';
import { LlmOutputInvalidError, parseFlagsOutput, parseStructureOutput } from '../guardrails/schema.js';
import type { Services } from '../services/index.js';
import type { LlmCall, LlmSegmentInput } from '../services/llm/LlmService.js';
import { MaskingState, PLACEHOLDER_RE, UnknownPlaceholderError } from '../services/masking/MaskingService.js';
import type { PipelineJob } from '../services/queue/JobQueue.js';
import { loadMaskingState, saveNewEntries } from './piiStore.js';
import { timestampFor } from '../domain/timestamps.js';
import type { Timing, TranscribeResult } from '../services/speech/SpeechService.js';

export class HashGateError extends Error {
  constructor(segmentId: string) {
    super(`Hash gate: segment ${segmentId} has no ledger hash; refusing to process (SRS-P-003)`);
    this.name = 'HashGateError';
  }
}

export interface PipelineContext {
  db: pg.Pool;
  services: Services;
  notify: (sessionId: string, msg: WsMessage) => void;
  /** Waits until server-recorded audio (Agora) for the session has been ingested. */
  awaitAudio?: (sessionId: string) => Promise<void>;
}

type StageOutcome = { skipped?: boolean; detail?: string } | void;
const NON_RETRYABLE = [HashGateError, UnknownPlaceholderError];

async function runStage(
  ctx: PipelineContext,
  sessionId: string,
  segmentId: string | null,
  stage: PipelineStage,
  fn: () => Promise<StageOutcome>,
  maxAttempts = 2,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    await ctx.db.query(
      `INSERT INTO pipeline_jobs (session_id, segment_id, stage, status, attempt) VALUES ($1,$2,$3,'started',$4)`,
      [sessionId, segmentId, stage, attempt],
    );
    try {
      const out = (await fn()) || {};
      await ctx.db.query(
        `INSERT INTO pipeline_jobs (session_id, segment_id, stage, status, attempt, detail) VALUES ($1,$2,$3,$4,$5,$6)`,
        [sessionId, segmentId, stage, out.skipped ? 'skipped' : 'succeeded', attempt, out.detail ?? null],
      );
      return;
    } catch (err: any) {
      await ctx.db.query(
        `INSERT INTO pipeline_jobs (session_id, segment_id, stage, status, attempt, detail) VALUES ($1,$2,$3,'failed',$4,$5)`,
        [sessionId, segmentId, stage, attempt, String(err?.message ?? err).slice(0, 1000)],
      );
      // SRS-P-008: retry, then surface a clear error. Stored audio is never discarded.
      if (attempt >= maxAttempts || NON_RETRYABLE.some((E) => err instanceof E)) throw err;
    }
  }
}

interface SegmentRow {
  id: string;
  session_id: string;
  question_id: string;
  kind: 'answer' | 'free_story' | 'correction';
  storage_uri: string;
  mime_type: string;
  byte_size: string;
  is_correction_of: FieldName | null;
  client_hint_text: string | null;
  start_ms: number | null;
  end_ms: number | null;
  language_code: string;
  demo_case_id: string | null;
}

async function loadSegment(ctx: PipelineContext, segmentId: string): Promise<SegmentRow> {
  const r = await ctx.db.query<SegmentRow>(
    `SELECT s.*, f.language_code, f.demo_case_id FROM audio_segments s JOIN fir_sessions f ON f.id = s.session_id
     WHERE s.id = $1`,
    [segmentId],
  );
  if (!r.rowCount) throw new Error(`Unknown segment ${segmentId}`);
  return r.rows[0];
}

// ---------------------------------------------------------------- segment stages

export async function processSegment(ctx: PipelineContext, sessionId: string, segmentId: string) {
  const seg = await loadSegment(ctx, segmentId);
  const { storage, speech, masking } = ctx.services;

  // 1. HASH: SHA-256 over the bytes read back from storage (SRS-P-003).
  await runStage(ctx, sessionId, segmentId, 'hash', async () => {
    const done = await ctx.db.query('SELECT sha256 FROM audio_ledger WHERE segment_id = $1', [segmentId]);
    if (done.rowCount) return { skipped: true, detail: 'already in ledger' };
    const bytes = await storage.read(seg.storage_uri);
    if (bytes.byteLength !== Number(seg.byte_size)) {
      throw new Error(`Stored size ${bytes.byteLength} differs from recorded size ${seg.byte_size}`);
    }
    const sha = sha256Hex(bytes);
    await ctx.db.query(
      `INSERT INTO audio_ledger (segment_id, sha256, byte_size) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
      [segmentId, sha, bytes.byteLength],
    );
    return { detail: sha };
  });

  // 2. TRANSCRIBE, only behind the hash gate.
  await runStage(ctx, sessionId, segmentId, 'transcribe', async () => {
    const gate = await ctx.db.query('SELECT 1 FROM audio_ledger WHERE segment_id = $1', [segmentId]);
    if (!gate.rowCount) throw new HashGateError(segmentId);
    const done = await ctx.db.query('SELECT 1 FROM transcripts WHERE segment_id = $1', [segmentId]);
    if (done.rowCount) return { skipped: true };
    let t: TranscribeResult;
    try {
      t = await speech.transcribe({
        audio: await storage.read(seg.storage_uri),
        mimeType: seg.mime_type,
        languageCode: seg.language_code,
        durationMs: seg.start_ms != null && seg.end_ms != null ? seg.end_ms - seg.start_ms : null,
        hints: {
          demoCaseId: seg.demo_case_id,
          questionId: seg.question_id,
          correctionOf: seg.is_correction_of,
          clientText: seg.client_hint_text,
        },
      });
    } catch (e) {
      // SRS-P-007 / SRS-P-008: the provider failed even after its retries. If the browser
      // recognised the speech, use that (and label it). Otherwise surface the error. The
      // stored audio is kept either way.
      const hint = seg.client_hint_text?.trim();
      if (!hint) throw e;
      t = { text: hint, engine: `browser-web-speech (fallback: ${String((e as Error).message).slice(0, 120)})` };
    }
    await ctx.db.query(
      `INSERT INTO transcripts (segment_id, original_text, language_code, engine, timings, provider_ref)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (segment_id) DO NOTHING`,
      [segmentId, t.text, seg.language_code, t.engine, t.timings ? JSON.stringify(t.timings) : null, t.providerRef ?? null],
    );
    return { detail: t.engine };
  });

  // 3. TRANSLATE: a separate step and a separate artefact (SRS-P-006).
  await runStage(ctx, sessionId, segmentId, 'translate', async () => {
    const t = await ctx.db.query<{ id: string; original_text: string }>(
      'SELECT id, original_text FROM transcripts WHERE segment_id = $1',
      [segmentId],
    );
    const done = await ctx.db.query('SELECT 1 FROM translations WHERE transcript_id = $1', [t.rows[0].id]);
    if (done.rowCount) return { skipped: true };
    const tr = await speech.translate(t.rows[0].original_text, seg.language_code, 'en');
    await ctx.db.query(
      `INSERT INTO translations (transcript_id, english_text, engine) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
      [t.rows[0].id, tr.text, tr.engine],
    );
    return { detail: tr.engine };
  });

  // 4. MASK: the same placeholders in transcript and translation (SRS-M-001/002).
  await runStage(ctx, sessionId, segmentId, 'mask', async () => {
    return withTransaction(async (client) => {
      const done = await client.query('SELECT 1 FROM masked_segments WHERE segment_id = $1', [segmentId]);
      if (done.rowCount) return { skipped: true };
      const r = await client.query<{ original_text: string; english_text: string }>(
        `SELECT t.original_text, tr.english_text FROM transcripts t JOIN translations tr ON tr.transcript_id = t.id
         WHERE t.segment_id = $1`,
        [segmentId],
      );
      const state = await loadMaskingState(client, sessionId);
      const before = state.entries.length;
      const mt = masking.mask(r.rows[0].original_text, state, 'original');
      const mtr = masking.mask(r.rows[0].english_text, state, 'english');
      await saveNewEntries(client, sessionId, before, state);
      await client.query(
        `INSERT INTO masked_segments (segment_id, masked_transcript, masked_translation) VALUES ($1,$2,$3)`,
        [segmentId, mt, mtr],
      );
      return { detail: `${state.entries.length - before} new placeholder(s)` };
    });
  });
}

// ---------------------------------------------------------------- statement stages

async function loadLlmSegments(ctx: PipelineContext, sessionId: string): Promise<LlmSegmentInput[]> {
  if (ctx.awaitAudio) await ctx.awaitAudio(sessionId);
  // Process any segment that has not finished its segment stages, so no answer is silently dropped.
  const pending = await ctx.db.query<{ id: string }>(
    `SELECT s.id FROM audio_segments s LEFT JOIN masked_segments m ON m.segment_id = s.id
     WHERE s.session_id = $1 AND m.segment_id IS NULL ORDER BY s.created_at`,
    [sessionId],
  );
  for (const p of pending.rows) await processSegment(ctx, sessionId, p.id);
  const r = await ctx.db.query<LlmSegmentInput>(
    `SELECT s.id AS segment_id, s.question_id, s.kind, m.masked_transcript, m.masked_translation
     FROM audio_segments s JOIN masked_segments m ON m.segment_id = s.id
     WHERE s.session_id = $1 ORDER BY s.created_at, s.id`,
    [sessionId],
  );
  return r.rows;
}

async function logLlm(ctx: PipelineContext, sessionId: string, pass: 'structure' | 'flag', call: LlmCall) {
  // SRS-M-006: the request is logged exactly as sent, and it is masked.
  await ctx.db.query(
    `INSERT INTO llm_requests (session_id, pass, provider, masked_request, masked_response) VALUES ($1,$2,$3,$4,$5)`,
    [sessionId, pass, call.provider, JSON.stringify(call.request), JSON.stringify(call.output)],
  );
}

async function sessionInfo(ctx: PipelineContext, sessionId: string) {
  const r = await ctx.db.query<{ language_code: string; demo_case_id: string | null }>(
    'SELECT language_code, demo_case_id FROM fir_sessions WHERE id = $1',
    [sessionId],
  );
  return r.rows[0];
}

/** Call the LLM, validate against the schema, and retry once if invalid (SRS-L-006). */
async function callValidated<T>(
  ctx: PipelineContext,
  sessionId: string,
  pass: 'structure' | 'flag',
  call: () => Promise<LlmCall>,
  parse: (raw: unknown) => T,
): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < 2; i++) {
    const c = await call();
    await logLlm(ctx, sessionId, pass, c);
    try {
      return parse(c.output);
    } catch (e) {
      if (!(e instanceof LlmOutputInvalidError)) throw e;
      lastErr = e;
    }
  }
  throw lastErr;
}

/** Unmask on the server and fill in each field's audio timestamp from the STT timings. */
function unmaskDraft(
  ctx: PipelineContext,
  draft: StructuredDraft,
  state: MaskingState,
  transcripts: Map<string, { original_text: string; timings: Timing[] | null }>,
): StructuredDraft {
  const { masking } = ctx.services;
  const out: Record<string, unknown> = {};
  for (const [field, v] of Object.entries(draft)) {
    const one = (e: any) => {
      const quote = masking.unmask(e.original_language_quote, state, 'original');
      const t = transcripts.get(e.segment_id);
      return {
        ...e,
        value: masking.unmask(e.value, state, 'english'),
        original_language_quote: quote,
        audio_timestamp: t ? timestampFor(t.original_text, t.timings, quote) : e.audio_timestamp,
      };
    };
    out[field] = Array.isArray(v) ? v.map(one) : v ? one(v) : null;
  }
  return out as StructuredDraft;
}

function unmaskFlag(ctx: PipelineContext, f: GuardFlag, state: MaskingState): GuardFlag {
  const safe = (s: string, c: 'original' | 'english') =>
    ctx.services.masking.unmask(
      s.replace(PLACEHOLDER_RE, (p) => (state.byPlaceholder(p) ? p : '[unknown placeholder]')),
      state,
      c,
    );
  return { ...f, explanation: safe(f.explanation, 'english'), quote: f.quote === null ? null : safe(f.quote, 'original') };
}

/** structure → flag → unmask → tts for a whole statement, or for one corrected section. */
async function structureAndPublish(
  ctx: PipelineContext,
  sessionId: string,
  opts: { correction?: { segmentId: string; section: FieldName; baseVersionId: string } },
) {
  const { llm } = ctx.services;
  const info = await sessionInfo(ctx, sessionId);
  const allSegments = await loadLlmSegments(ctx, sessionId);
  const corr = opts.correction;

  let guarded!: { draft: StructuredDraft; flags: GuardFlag[] };
  let merged!: StructuredDraft;
  let noSpeech = false;

  // 5. STRUCTURE (pass 1) on masked text, then the code guardrails.
  await runStage(ctx, sessionId, corr?.segmentId ?? null, 'structure', async () => {
    const segments = corr ? allSegments.filter((s) => s.segment_id === corr.segmentId) : allSegments.filter((s) => s.kind !== 'correction');
    if (corr && !segments[0]?.masked_transcript.trim()) {
      noSpeech = true;
      return { skipped: true, detail: 'correction contained no speech' };
    }
    const draft = await callValidated(
      ctx,
      sessionId,
      'structure',
      () => llm.structure({ language_code: info.language_code, segments, only_section: corr?.section, demo_case_id: info.demo_case_id }),
      (raw) => parseStructureOutput(raw, corr?.section),
    );
    guarded = applyGuardrails(draft, segments, corr?.section);
    if (corr) {
      const base = await ctx.db.query<{ masked_fields_json: StructuredDraft }>(
        'SELECT masked_fields_json FROM fir_versions WHERE id = $1',
        [corr.baseVersionId],
      );
      merged = { ...base.rows[0].masked_fields_json, [corr.section]: guarded.draft[corr.section] ?? null };
    } else {
      merged = guarded.draft;
    }
    return { detail: `${guarded.flags.length} guardrail flag(s)` };
  });

  if (noSpeech) {
    const v = await latestVersion(ctx.db, sessionId);
    await ctx.db.query(`UPDATE fir_sessions SET status = 'readback' WHERE id = $1`, [sessionId]);
    ctx.notify(sessionId, { type: 'readback_ready', session_id: sessionId, version_number: v.version_number });
    return;
  }

  // 6. FLAG (pass 2): an independent checker on masked text (SRS-F-006), plus the MISSING rule.
  let flags: GuardFlag[] = [];
  let carriedFlags: GuardFlag[] = [];
  await runStage(ctx, sessionId, null, 'flag', async () => {
    const out = await callValidated(
      ctx,
      sessionId,
      'flag',
      () => llm.flag({ language_code: info.language_code, segments: allSegments, draft: merged, demo_case_id: info.demo_case_id }),
      parseFlagsOutput,
    );
    flags = [...guarded.flags, ...out.map((f) => ({ ...f, origin: 'flag_pass' as const })), ...missingFlags(merged)];
    if (corr) {
      // Guardrail findings on sections this correction did not touch still stand. Carry
      // them forward. (They are stored unmasked, so they skip the unmask step below.)
      const carried = await ctx.db.query<GuardFlag>(
        `SELECT type, field, explanation, quote, origin FROM flags
         WHERE version_id = $1 AND origin IN ('grounding','placeholder_check') AND field IS DISTINCT FROM $2`,
        [corr.baseVersionId, corr.section],
      );
      carriedFlags = carried.rows;
    }
    return { detail: `${flags.length + carriedFlags.length} flag(s)` };
  });

  // 7. UNMASK on our server, then write the new version (SRS-M-005, SRS-R-002).
  let version!: { versionId: string; versionNumber: number };
  await runStage(ctx, sessionId, null, 'unmask', async () => {
    version = await withTransaction(async (client) => {
      const state = await loadMaskingState(client, sessionId);
      const tr = await client.query<{ segment_id: string; original_text: string; timings: Timing[] | null }>(
        `SELECT t.segment_id, t.original_text, t.timings FROM transcripts t JOIN audio_segments s ON s.id = t.segment_id
         WHERE s.session_id = $1`,
        [sessionId],
      );
      const draft = unmaskDraft(ctx, merged, state, new Map(tr.rows.map((r) => [r.segment_id, r])));
      const w = await writeVersion(client, {
        sessionId,
        reason: corr ? 'correction' : 'initial',
        createdBy: 'pipeline',
        rows: rowsFromDraft(draft),
        maskedDraft: merged,
        flags: [...flags.map((f) => unmaskFlag(ctx, f, state)), ...carriedFlags],
      });
      if (corr) {
        await client.query(
          `INSERT INTO corrections (session_id, section, correction_segment_id, base_version_id, resulting_version_id)
           VALUES ($1,$2,$3,$4,$5)`,
          [sessionId, corr.section, corr.segmentId, corr.baseVersionId, w.versionId],
        );
        // Sections already confirmed and not corrected stay confirmed in the new version.
        await client.query(
          `INSERT INTO section_verifications (session_id, version_id, section, verdict)
           SELECT DISTINCT session_id, $3::uuid, section, 'correct' FROM section_verifications
           WHERE version_id = $1 AND verdict = 'correct' AND section <> $2`,
          [corr.baseVersionId, corr.section, w.versionId],
        );
      }
      return w;
    });
    return { detail: `version ${version.versionNumber}` };
  });

  // 8. TTS: read-back text in the complainant's language, played on the tablet (SRS-C-008, SRS-T-010).
  await runStage(ctx, sessionId, null, 'tts', async () => {
    const { speech } = ctx.services;
    const v = await ctx.db.query<{ fields_json: StructuredDraft }>('SELECT fields_json FROM fir_versions WHERE id = $1', [
      version.versionId,
    ]);
    const draft = v.rows[0].fields_json;
    // A correction changes one section. Reuse earlier read-back for sections whose English
    // values are unchanged, so we don't pay for (and wait on) translation and speech again.
    const previous = new Map<string, { values: string; spoken_text: string; tts_json: unknown }>();
    if (corr) {
      const prev = await ctx.db.query<{ section: string; spoken_text: string; tts_json: unknown; fields_json: StructuredDraft }>(
        `SELECT c.section, c.spoken_text, c.tts_json, v.fields_json FROM readback_clips c JOIN fir_versions v ON v.id = c.version_id
         WHERE c.version_id = $1`,
        [corr.baseVersionId],
      );
      for (const p of prev.rows) {
        previous.set(p.section, {
          values: JSON.stringify(entriesOf(p.fields_json, p.section as FieldName).map((e) => e.value)),
          spoken_text: p.spoken_text,
          tts_json: p.tts_json,
        });
      }
    }
    for (const section of SECTION_ORDER) {
      const entries = entriesOf(draft, section);
      if (!entries.length) continue;
      const reuse = previous.get(section);
      if (reuse && reuse.values === JSON.stringify(entries.map((e) => e.value))) {
        await ctx.db.query(
          `INSERT INTO readback_clips (version_id, section, spoken_text, tts_json) VALUES ($1,$2,$3,$4)
           ON CONFLICT (version_id, section) DO NOTHING`,
          [version.versionId, section, reuse.spoken_text, JSON.stringify(reuse.tts_json)],
        );
        continue;
      }
      // Read back what the FIR draft says, translated back into the complainant's language,
      // so they verify the written record, not their own words (SRS-C-008).
      const parts: string[] = [];
      for (const e of entries) parts.push((await speech.translate(e.value, 'en', info.language_code)).text);
      const spoken = `${sectionLabel(info.language_code, section)}. ${parts.join(' ')}`;
      const fallback = { mode: 'browser' as const, text: spoken, lang: languageInfo(info.language_code)?.bcp47 ?? 'en-IN' };
      let clip: unknown = fallback;
      try {
        const out = await speech.synthesize(spoken, info.language_code);
        if (out.mode === 'bytes') {
          // Stored write-once and served only through short-lived signed links (SRS-A-010).
          const stored = await ctx.services.storage.putNew(`tts/${version.versionId}/${section}.mp3`, out.bytes);
          clip = { mode: 'stored', uri: stored.uri, mimeType: out.mimeType, engine: out.engine, fallback };
        } else clip = out;
      } catch (e) {
        // SRS-P-007/008: if speech synthesis fails, the tablet speaks the text itself.
        clip = { ...fallback, note: `tts failed: ${String((e as Error).message).slice(0, 160)}` };
      }
      await ctx.db.query(
        `INSERT INTO readback_clips (version_id, section, spoken_text, tts_json) VALUES ($1,$2,$3,$4)
         ON CONFLICT (version_id, section) DO NOTHING`,
        [version.versionId, section, spoken, JSON.stringify(clip)],
      );
    }
  });

  await ctx.db.query(`UPDATE fir_sessions SET status = 'readback' WHERE id = $1 AND status = 'processing'`, [sessionId]);
  ctx.notify(sessionId, { type: 'readback_ready', session_id: sessionId, version_number: version.versionNumber });
}

export function createJobHandler(ctx: PipelineContext) {
  return async (job: PipelineJob) => {
    switch (job.kind) {
      case 'segment':
        return processSegment(ctx, job.sessionId, job.segmentId);
      case 'statement':
        return structureAndPublish(ctx, job.sessionId, {});
      case 'correction':
        return structureAndPublish(ctx, job.sessionId, {
          correction: { segmentId: job.segmentId, section: job.section, baseVersionId: job.baseVersionId },
        });
    }
  };
}
