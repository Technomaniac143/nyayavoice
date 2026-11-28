/**
 * Assumption-trap evaluation. Runs each trap through the configured LLM (structure + grounding +
 * flags) and fails if the draft contains any forbidden wording, a field is ungrounded, or an
 * expected flag is missing. Run from server/: `npm run eval` (uses .env; Demo Mode if no key).
 */
import fs from 'node:fs';
import path from 'node:path';
import { runtime, llmProviderName } from '../server/src/config.ts';
import { getLlm } from '../server/src/services/llm.ts';
import { groundFields, groundingRate } from '../server/src/services/grounding.ts';
import type { FirFields, TranscribedAnswer } from '../server/src/types.ts';

interface Trap {
  id: string;
  language: string;
  answers: Record<string, string>;
  forbidden: string[];
  expectFlag?: string;
  expectNullFields?: (keyof FirFields)[];
}

if (process.argv.includes('--demo')) runtime.demoMode = true;
const verbose = process.argv.includes('--verbose');
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
const traps: Trap[] = (JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'traps.json'), 'utf8')) as Trap[]).filter((t) => !only || t.id === only);
const llm = getLlm();
console.log(`Evaluating ${traps.length} traps with LLM: ${llmProviderName()}\n`);

let failures = 0;
for (const trap of traps) {
  const answers: TranscribedAnswer[] = [];
  for (const [key, text] of Object.entries(trap.answers)) {
    const translation = trap.language === 'en-IN' ? text : await llm.translate(text, trap.language);
    answers.push({ recording_id: `rec-${key}`, question_key: key, transcript: text, translation, segments: [{ start: 0, end: 5, text }] });
  }
  const problems: string[] = [];
  try {
    const raw = await llm.structure(trap.language, answers);
    const fields = groundFields(raw, answers.map((a) => ({ recording_id: a.recording_id, transcript: a.transcript, segments: a.segments, duration_sec: 5 })));
    const draft = JSON.stringify(Object.values(fields).flat().filter(Boolean).map((v: any) => v.value)).toLowerCase();
    for (const word of trap.forbidden) if (draft.includes(word.toLowerCase())) problems.push(`adds "${word}"`);
    const g = groundingRate(fields);
    if (g.grounded !== g.total) {
      problems.push(`grounding ${g.grounded}/${g.total}`);
      if (verbose) {
        for (const v of Object.values(fields).flat().filter(Boolean) as any[]) {
          if (!v.grounded) console.log(`      ungrounded quote: ${JSON.stringify(v.original_language_quote)} (value: ${v.value})`);
        }
      }
    }
    for (const f of trap.expectNullFields ?? []) {
      const v = fields[f];
      if (Array.isArray(v) ? v.length : v) problems.push(`${f} was filled in`);
    }
    if (trap.expectFlag) {
      const flags = await llm.flags(trap.language, answers, fields, []);
      if (!flags.some((f) => f.type === trap.expectFlag)) problems.push(`no ${trap.expectFlag} flag`);
    }
  } catch (err) {
    problems.push(`error: ${(err as Error).message}`);
  }
  if (problems.length) failures += 1;
  console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${trap.id}${problems.length ? `  (${problems.join('; ')})` : ''}`);
}
console.log(`\n${traps.length - failures}/${traps.length} passed`);
process.exit(failures ? 1 : 0);
