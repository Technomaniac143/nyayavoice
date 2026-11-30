// Demo Mode speech service (SRS-D-001, SRS-D-002).
// - transcribe: scripted transcript for the active seed case, otherwise the browser
//   Web Speech text sent with the upload (SRS-P-007), otherwise empty;
// - translate: dictionary built from the seed cases. Unknown text is marked as
//   untranslated rather than invented;
// - synthesize: asks the tablet to speak with speechSynthesis (SRS-P-007, SRS-T-010).
import { languageInfo } from '@nyaya/shared';
import { getDemoCase, loadDemoCases } from '../../demo/cases.js';
import type { SpeechService, TranscribeInput, TranscribeResult, TranslateResult } from './SpeechService.js';

export const UNTRANSLATED_PREFIX = '[demo: untranslated] ';

export class MockSpeechService implements SpeechService {
  readonly kind = 'mock';
  private toEnglish = new Map<string, string>();
  private fromEnglish = new Map<string, string>();

  constructor() {
    for (const c of loadDemoCases()) {
      const pairs = [...c.segments, ...Object.values(c.corrections)];
      for (const s of pairs) {
        if (!s) continue;
        this.toEnglish.set(norm(s.transcript), s.translation);
        this.fromEnglish.set(norm(s.translation), s.transcript);
      }
    }
  }

  async transcribe(input: TranscribeInput): Promise<TranscribeResult> {
    const demo = getDemoCase(input.hints.demoCaseId);
    if (demo) {
      if (input.hints.correctionOf) {
        const c = demo.corrections[input.hints.correctionOf];
        if (c) return { text: c.transcript, engine: 'mock:seed-script' };
      } else {
        const s = demo.segments.find((x) => x.question === input.hints.questionId);
        if (s) return { text: s.transcript, engine: 'mock:seed-script' };
      }
    }
    const hint = input.hints.clientText?.trim();
    if (hint) return { text: hint, engine: 'browser-web-speech' };
    return { text: '', engine: 'mock:no-speech' };
  }

  async translate(text: string, from: string, to: string): Promise<TranslateResult> {
    if (!text.trim() || from === to) return { text, engine: 'identity' };
    if (to === 'en') {
      const hit = this.toEnglish.get(norm(text));
      return hit ? { text: hit, engine: 'mock:seed-dictionary' } : { text: UNTRANSLATED_PREFIX + text, engine: 'mock:none' };
    }
    if (from === 'en') {
      if (text.startsWith(UNTRANSLATED_PREFIX)) return { text: text.slice(UNTRANSLATED_PREFIX.length), engine: 'mock:none' };
      const hit = this.fromEnglish.get(norm(text));
      if (hit) return { text: hit, engine: 'mock:seed-dictionary' };
    }
    return { text: UNTRANSLATED_PREFIX + text, engine: 'mock:none' };
  }

  async synthesize(text: string, languageCode: string) {
    return { mode: 'browser' as const, text, lang: languageInfo(languageCode)?.bcp47 ?? 'en-IN' };
  }
}

function norm(s: string) {
  return s.normalize('NFC').replace(/\s+/g, ' ').trim();
}
