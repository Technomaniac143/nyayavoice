/**
 * The single LLM service module (SRS-L-001). Gemini (default, free tier), OpenAI or Anthropic are
 * chosen by LLM_PROVIDER; Demo Mode uses a deterministic mock behind the same interface.
 */
import { config, llmKeyConfigured, runtime } from '../config.ts';
import type { FieldKey, FieldValue, FirFields, Flag, LegalSuggestion, TranscribedAnswer } from '../types.ts';
import { emptyFields, isListField } from '../types.ts';
import * as P from './prompts.ts';
import * as V from './validate.ts';
import { HttpError } from './speech.ts';
import { scriptForText } from '../demo/scripts.ts';

export interface LlmService {
  name: string;
  structure(language: string, answers: TranscribedAnswer[]): Promise<FirFields>;
  flags(language: string, answers: TranscribedAnswer[], fields: FirFields, correctedFields: string[]): Promise<Flag[]>;
  section(
    language: string,
    section: FieldKey,
    current: FieldValue | FieldValue[] | null,
    correction: TranscribedAnswer,
    answers: TranscribedAnswer[],
  ): Promise<FieldValue | FieldValue[] | null>;
  suggest(answers: TranscribedAnswer[], fields: FirFields): Promise<LegalSuggestion[]>;
  translate(text: string, sourceLanguage: string): Promise<string>;
}

// ---------------------------------------------------------------- provider calls

type JsonCall = (system: string, user: string) => Promise<string>;

let geminiQueue: Promise<unknown> = Promise.resolve();
let geminiLast = 0;

/** Gemini calls are serialised and spaced out so the free tier's per-minute limit is respected. */
const callGemini: JsonCall = (system, user) => {
  const run = async () => {
    const wait = geminiLast + config.geminiMinGapMs - Date.now();
    if (wait > 0) await sleep(wait);
    for (let attempt = 0; ; attempt++) {
      geminiLast = Date.now();
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.geminiModel)}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.geminiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: 'user', parts: [{ text: user }] }],
            generationConfig: { temperature: 0, responseMimeType: 'application/json' },
          }),
        },
      );
      if (res.ok) {
        const json: any = await res.json();
        const text = (json.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('');
        if (!text) throw new Error(`Gemini returned no text (${json.candidates?.[0]?.finishReason ?? 'unknown'})`);
        return text;
      }
      const body = await res.text();
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        const retry = /"retryDelay":\s*"(\d+)s"/.exec(body);
        await sleep(retry ? Number(retry[1]) * 1000 : 5000 * (attempt + 1));
        continue;
      }
      throw new HttpError(res.status, `Gemini ${res.status}: ${body.slice(0, 500)}`);
    }
  };
  const p = geminiQueue.then(run, run);
  geminiQueue = p.catch(() => undefined);
  return p;
};

const callOpenAI: JsonCall = async (system, user) => {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.openaiKey}` },
    body: JSON.stringify({
      model: config.openaiModel,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
  });
  if (!res.ok) throw new HttpError(res.status, `OpenAI ${res.status}: ${(await res.text()).slice(0, 500)}`);
  const json: any = await res.json();
  return json.choices?.[0]?.message?.content ?? '';
};

const callAnthropic: JsonCall = async (system, user) => {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': config.anthropicKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: config.anthropicModel,
      max_tokens: 4096,
      temperature: 0,
      system: `${system}\nRespond with the JSON object only.`,
      messages: [{ role: 'user', content: user }],
    }),
  });
  if (!res.ok) throw new HttpError(res.status, `Anthropic ${res.status}: ${(await res.text()).slice(0, 500)}`);
  const json: any = await res.json();
  return (json.content ?? []).map((c: any) => c.text ?? '').join('');
};

/** Call, parse and validate; retry once on invalid output, then report an error (SRS-L-006). */
async function callValidated<T>(call: JsonCall, system: string, user: string, validate: (raw: unknown) => T): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await call(system, attempt ? `${user}\n\nYour previous reply was not valid. Return ONLY valid JSON in the required shape.` : user);
    try {
      return validate(V.parseJson(text));
    } catch (err) {
      if (!(err instanceof V.ValidationError)) throw err;
      lastErr = err;
    }
  }
  throw new Error(`LLM output failed validation: ${(lastErr as Error).message}`);
}

function realService(name: string, call: JsonCall): LlmService {
  return {
    name,
    structure: (language, answers) => callValidated(call, P.STRUCTURE_SYSTEM, P.structureUser(language, answers), V.validateFields),
    flags: (language, answers, fields) => callValidated(call, P.FLAGS_SYSTEM, P.flagsUser(language, answers, fields), V.validateFlags),
    section: (language, section, current, correction, answers) =>
      callValidated(call, P.SECTION_SYSTEM, P.sectionUser(language, section, current, correction, answers), (raw) =>
        V.validateSection(raw, isListField(section)),
      ),
    suggest: (answers, fields) => callValidated(call, P.SUGGEST_SYSTEM, P.suggestUser(answers, fields), V.validateSuggestions),
    translate: async (text, source) => {
      // Nothing readable (e.g. a broken transcript of only '?' marks): never ask the model to guess.
      if (!/[\p{L}\p{N}]/u.test(text)) return '';
      return callValidated(call, P.TRANSLATE_SYSTEM, `Source language: ${source}\n\n${text}`, V.validateTranslation);
    },
  };
}

// ---------------------------------------------------------------- demo mock

const QUESTION_TO_FIELD: Record<string, FieldKey> = {
  what: 'description',
  when: 'incident_date_time',
  where: 'location',
  who: 'accused',
  harm: 'property_or_injury',
  witnesses: 'witnesses',
};
const REQUIRED: FieldKey[] = ['incident_date_time', 'location', 'description', 'accused'];

function verbatim(text: string, en: string): FieldValue {
  return {
    value: en,
    value_original_language: text,
    original_language_quote: text,
    source: 'complainant_verbatim',
    audio_timestamp: null,
    recording_id: null,
    start_sec: null,
    end_sec: null,
    grounded: false,
  };
}

/** Turn free telling back into per-question parts when it matches a demo script. */
function splitAnswers(answers: TranscribedAnswer[]): { key: string; text: string; en: string }[] {
  const out: { key: string; text: string; en: string }[] = [];
  for (const a of answers) {
    if (a.question_key !== 'free') {
      out.push({ key: a.question_key, text: a.transcript, en: a.translation });
      continue;
    }
    const script = scriptForText(a.transcript);
    const parts = script ? Object.entries(script.answers).filter(([, l]) => l && a.transcript.includes(l.text)) : [];
    if (parts.length) for (const [key, l] of parts) out.push({ key, text: l!.text, en: l!.en });
    else out.push({ key: 'what', text: a.transcript, en: a.translation });
  }
  return out;
}

export const demoLlm: LlmService = {
  name: 'demo',
  async structure(_language, answers) {
    const fields = emptyFields();
    for (const { key, text, en } of splitAnswers(answers)) {
      const field = QUESTION_TO_FIELD[key];
      if (!field || !text.trim()) continue;
      if (isListField(field)) fields[field].push(verbatim(text, en));
      else fields[field] = verbatim(text, en);
    }
    const script = scriptForText(answers.map((a) => a.transcript).join(' '));
    for (const [field, o] of Object.entries(script?.structureOverrides ?? {})) {
      const f = field as FieldKey;
      if (!isListField(f) && fields[f]) fields[f] = { ...fields[f]!, ...o, source: 'complainant_paraphrased' };
    }
    return fields;
  },
  async flags(_language, answers, fields, correctedFields) {
    const script = scriptForText(answers.map((a) => a.transcript).join(' '));
    const flags: Flag[] = (script?.flags ?? []).filter((f) => !correctedFields.includes(f.field));
    for (const f of REQUIRED) {
      const empty = isListField(f) ? fields[f].length === 0 : !fields[f];
      if (empty) flags.push({ type: 'MISSING', field: f, explanation: `The complainant did not give the ${f.replaceAll('_', ' ')}. Ask them; do not fill it in.`, quote: '' });
    }
    if (!flags.some((f) => f.type === 'ALLEGATION_VS_FACT')) {
      for (const a of fields.accused) {
        flags.push({ type: 'ALLEGATION_VS_FACT', field: 'accused', explanation: `Allegation (complainant's account): ${a.value}`, quote: a.original_language_quote });
      }
    }
    return flags;
  },
  async section(_language, section, current, correction) {
    const script = scriptForText(correction.transcript);
    const o = script?.correctionOverrides?.[section];
    const v = o ? { ...verbatim(o.original_language_quote, o.value), ...o, source: 'complainant_paraphrased' as const } : verbatim(correction.transcript, correction.translation);
    if (isListField(section)) return [v];
    void current;
    return v;
  },
  async suggest(answers) {
    return scriptForText(answers.map((a) => a.transcript).join(' '))?.suggestions ?? [];
  },
  async translate(text) {
    return `[demo translation] ${text}`;
  },
};

// ---------------------------------------------------------------- selection

export function getLlm(): LlmService {
  if (runtime.demoMode) return demoLlm;
  if (!llmKeyConfigured()) throw new Error(`No API key set for LLM provider "${config.llmProvider}". Add it to server/.env or turn on Demo Mode.`);
  if (config.llmProvider === 'openai') return realService('openai', callOpenAI);
  if (config.llmProvider === 'anthropic') return realService('anthropic', callAnthropic);
  return realService(`gemini:${config.geminiModel}`, callGemini);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
