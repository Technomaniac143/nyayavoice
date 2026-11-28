/**
 * Processing pipeline: transcribe -> translate (separate steps, both stored) -> structure (LLM pass 1)
 * -> grounding check in code -> flags (independent LLM pass 2) -> officer-only suggestions.
 */
import fs from 'node:fs';
import type { DB } from './db/db.ts';
import * as R from './repo.ts';
import { getSpeech } from './services/speech.ts';
import { getLlm } from './services/llm.ts';
import { groundFields, groundValue, locateQuote, type GroundingSource } from './services/grounding.ts';
import type { FieldKey, FieldValue, FirFields, Flag, TranscribedAnswer } from './types.ts';
import { ALL_FIELDS, isListField } from './types.ts';
import { config, speechProviderName } from './config.ts';

export interface ReadbackSection {
  key: FieldKey;
  text: string; // in the complainant's language
  english: string;
}

/** Transcribe and translate every recording of a kind that has no transcript yet. */
export async function transcribePending(db: DB, statementId: string, kind: 'original' | 'correction', onlyRecordingId?: string) {
  const st = R.getStatement(db, statementId)!;
  const speech = getSpeech();
  for (const row of R.listAnswers(db, statementId, kind)) {
    if (onlyRecordingId && row.recording.id !== onlyRecordingId) continue;
    let transcriptId = row.transcript_id;
    let text = row.transcript ?? '';
    if (!transcriptId) {
      const wav = row.recording.working_path && fs.existsSync(row.recording.working_path) ? fs.readFileSync(row.recording.working_path) : null;
      const res = await speech.transcribe({
        language: st.language,
        questionKey: row.recording.question_key,
        kind,
        wav,
        durationSec: row.recording.duration_sec,
        clientTranscript: row.recording.client_transcript,
      });
      transcriptId = R.addTranscript(db, row.recording.id, st.language, res.text, res.segments, res.provider);
      text = res.text;
    }
    if (row.translation == null && text.trim()) {
      const { english, provider } = await translateToEnglish(text, st.language);
      R.addTranslation(db, transcriptId, english, provider);
    }
  }
}

async function translateToEnglish(text: string, language: string): Promise<{ english: string; provider: string }> {
  if (language === 'en-IN') return { english: text, provider: 'none (already English)' };
  const speech = getSpeech();
  try {
    const viaSpeech = await speech.translate(text, language, 'en-IN');
    if (viaSpeech != null) return { english: viaSpeech, provider: speech.name === 'sarvam' ? `sarvam:${config.sarvamTranslateModel}` : speech.name };
  } catch (err) {
    console.warn('Speech-service translation failed, using the LLM instead:', (err as Error).message);
  }
  const llm = getLlm();
  return { english: await llm.translate(text, language), provider: llm.name };
}

/** English -> complainant language, for reading back an officer's edit. */
async function translateForReadback(english: string, language: string): Promise<string> {
  if (language === 'en-IN') return english;
  try {
    const out = await getSpeech().translate(english, 'en-IN', language);
    if (out) return out;
  } catch {
    /* fall through: read back in English rather than invent a translation */
  }
  return english;
}

/**
 * Read-back must verify what will actually be WRITTEN. So with a real translation service, the
 * read-back text is the English draft value translated back into the complainant's language
 * (not the LLM's own rendering, which could differ from the English it wrote).
 */
async function backTranslate(value: FieldValue, language: string): Promise<FieldValue> {
  if (language === 'en-IN') return { ...value, value_original_language: value.value };
  if (getSpeech().name !== 'sarvam') return value;
  try {
    const back = await getSpeech().translate(value.value, 'en-IN', language);
    if (back) return { ...value, value_original_language: back };
  } catch (err) {
    console.warn('Back-translation failed; keeping the LLM rendering:', (err as Error).message);
  }
  return value;
}

async function backTranslateFields(fields: FirFields, language: string, only?: FieldKey): Promise<FirFields> {
  const out: FirFields = { ...fields };
  for (const key of ALL_FIELDS) {
    if (only && key !== only) continue;
    if (isListField(key)) out[key] = await Promise.all(fields[key].map((v) => backTranslate(v, language)));
    else if (fields[key]) out[key] = await backTranslate(fields[key]!, language);
  }
  return out;
}

/** Flag quotes must also come from the transcript; a quote that does not is removed and noted. */
export function verifyFlagQuotes(flags: Flag[], sources: GroundingSource[]): Flag[] {
  return flags.map((f) => {
    if (!f.quote.trim()) return f;
    const parts = f.quote.split(/\s+\/\s+/).filter((q) => q.trim());
    if (parts.every((q) => locateQuote(q, sources))) return f;
    return { ...f, quote: '', explanation: `${f.explanation} (The checker's quote did not match the transcript word for word, so it was removed.)` };
  });
}

export async function processStatement(db: DB, statementId: string): Promise<ReadbackSection[]> {
  const st = R.getStatement(db, statementId);
  if (!st) throw new Error('Statement not found');
  R.setStatus(db, statementId, 'processing');
  try {
    await transcribePending(db, statementId, 'original');
    const rows = R.listAnswers(db, statementId, 'original');
    const answers = R.toTranscribed(rows);
    const llm = getLlm();
    const raw = await llm.structure(st.language, answers);
    const fields = await backTranslateFields(groundFields(raw, R.toGroundingSources(rows)), st.language);
    const version = R.addVersion(db, statementId, fields, 'system', `structured by ${llm.name}, speech by ${speechProviderName()}`);
    R.addFlags(db, statementId, version.id, verifyFlagQuotes(await llm.flags(st.language, answers, fields, []), R.toGroundingSources(rows)));
    try {
      R.addSuggestions(db, statementId, version.id, await llm.suggest(answers, fields), llm.name);
    } catch (err) {
      console.warn('Suggestions skipped:', (err as Error).message);
    }
    R.setStatus(db, statementId, 'readback');
    return readbackSections(fields);
  } catch (err) {
    R.setStatus(db, statementId, 'error', (err as Error).message.slice(0, 500));
    throw err;
  }
}

export function readbackSections(fields: FirFields): ReadbackSection[] {
  const out: ReadbackSection[] = [];
  for (const key of ALL_FIELDS) {
    const vals = isListField(key) ? fields[key] : fields[key] ? [fields[key]!] : [];
    if (!vals.length) continue;
    out.push({
      key,
      text: vals.map((v) => v.value_original_language || v.original_language_quote || v.value).join(' • '),
      english: vals.map((v) => v.value).join(' • '),
    });
  }
  return out;
}

/** "Change this": re-process only one section and write a new version (SRS-R-001..003). */
export async function reprocessSection(db: DB, statementId: string, section: FieldKey, recordingId: string): Promise<ReadbackSection | null> {
  const st = R.getStatement(db, statementId)!;
  await transcribePending(db, statementId, 'correction', recordingId);
  const all = R.listAnswers(db, statementId);
  const originals = R.toTranscribed(all.filter((r) => r.recording.kind === 'original'));
  const corrRow = all.find((r) => r.recording.id === recordingId)!;
  const correction: TranscribedAnswer = R.toTranscribed([corrRow])[0] ?? {
    recording_id: recordingId,
    question_key: section,
    transcript: '',
    translation: '',
    segments: [],
  };
  const latest = R.latestVersion(db, statementId);
  if (!latest) throw new Error('No draft to correct');
  const fields = JSON.parse(latest.fields_json) as FirFields;
  const llm = getLlm();
  const updated = await llm.section(st.language, section, fields[section], correction, originals);
  // Ground against the correction first, then the original answers.
  const sources = R.toGroundingSources([corrRow, ...all.filter((r) => r.recording.id !== recordingId)]);
  const next: FirFields = { ...fields };
  if (isListField(section)) next[section] = ((updated as FieldValue[]) ?? []).filter((v) => v.value.trim()).map((v) => groundValue(v, sources));
  else next[section] = updated ? groundValue(updated as FieldValue, sources) : null;

  const readyNext = await backTranslateFields(next, st.language, section);
  const version = R.addVersion(db, statementId, readyNext, 'complainant_correction', `spoken correction of ${section}`);
  R.addCorrection(db, statementId, section, recordingId, version.id);
  const corrected = R.listCorrections(db, statementId).map((c) => c.section as string);
  R.addFlags(db, statementId, version.id, verifyFlagQuotes(await llm.flags(st.language, originals, readyNext, corrected), sources));
  return readbackSections(readyNext).find((s) => s.key === section) ?? null;
}

/** Officer edit: new version + edit log row. Returns the new fields. */
export async function officerEdit(
  db: DB,
  statementId: string,
  officerId: string,
  field: FieldKey,
  index: number | null,
  newValue: string,
): Promise<FirFields> {
  const st = R.getStatement(db, statementId)!;
  const latest = R.latestVersion(db, statementId);
  if (!latest) throw new Error('No draft to edit');
  const fields = JSON.parse(latest.fields_json) as FirFields;
  const readback = await translateForReadback(newValue, st.language);
  const fresh = (): FieldValue => ({
    value: newValue,
    value_original_language: readback,
    original_language_quote: '',
    source: 'officer_entered',
    audio_timestamp: null,
    recording_id: null,
    start_sec: null,
    end_sec: null,
    grounded: false,
    officer_edited: true,
  });
  let oldValue: string | null = null;
  if (isListField(field)) {
    const list = [...fields[field]];
    if (index == null || index >= list.length) list.push(fresh());
    else {
      oldValue = list[index].value;
      list[index] = { ...list[index], value: newValue, value_original_language: readback, officer_edited: true };
    }
    fields[field] = list;
  } else {
    const cur = fields[field];
    oldValue = cur?.value ?? null;
    fields[field] = cur ? { ...cur, value: newValue, value_original_language: readback, officer_edited: true } : fresh();
  }
  const version = R.addVersion(db, statementId, fields, officerId, `officer edit of ${field}`);
  R.addOfficerEdit(db, { statementId, field, index, oldValue, newValue, officerId, versionId: version.id });
  return fields;
}
