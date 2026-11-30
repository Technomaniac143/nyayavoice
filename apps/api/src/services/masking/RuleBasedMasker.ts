// Rule-based PII masker (SRS-M-001, SRS-M-002, SRS-M-003 numbers P0).
//
// Numbers: ASCII digits and the native digits of every Indic script among the nine
// languages are normalised to ASCII before matching. Each of those digits is a single
// UTF-16 code unit, so offsets in the normalised string equal offsets in the original.
// Spoken digit runs (English and Hindi number words) are also caught.
// Names: a configured dictionary. In Demo Mode it is built from the seed cases. NER on the
// English translation is the P1 follow-up (SRS-M-003).
import {
  MaskingState,
  PLACEHOLDER_RE,
  UnknownPlaceholderError,
  type MaskingService,
  type PiiKind,
} from './MaskingService.js';

/** Zero code point of each script's digits. */
const DIGIT_ZEROS = [
  0x0966, // Devanagari (Hindi, Marathi)
  0x09e6, // Bengali
  0x0b66, // Odia
  0x0be6, // Tamil
  0x0c66, // Telugu
  0x0ce6, // Kannada
  0x0d66, // Malayalam
];

export function normalizeDigits(s: string): string {
  let out = '';
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    const zero = DIGIT_ZEROS.find((z) => cp >= z && cp <= z + 9);
    out += zero !== undefined ? String(cp - zero) : ch;
  }
  return out;
}

const SPOKEN_DIGITS: Record<string, string> = {
  zero: '0', oh: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  // Hindi
  'शून्य': '0', 'एक': '1', 'दो': '2', 'तीन': '3', 'चार': '4', 'पांच': '5', 'पाँच': '5', 'छह': '6', 'छः': '6', 'सात': '7', 'आठ': '8', 'नौ': '9',
};
const NOT_LETTER_BEFORE = '(?<![\\p{L}\\p{M}])';
const NOT_LETTER_AFTER = '(?![\\p{L}\\p{M}])';
const spokenWord = `${NOT_LETTER_BEFORE}(?:${Object.keys(SPOKEN_DIGITS).join('|')})${NOT_LETTER_AFTER}`;
const SPOKEN_RUN_RE = new RegExp(`${spokenWord}(?:[\\s,.-]+${spokenWord}){5,}`, 'giu');
const DIGIT_RUN_RE = /(\+91[\s-]?)?(?<!\d)\d(?:[ -]?\d){5,}(?!\d)/g;
const ALNUM_ID_RE = /(?<![A-Za-z0-9])(?:[A-Z]{5}\d{4}[A-Z]|[A-Z]{3}\d{7})(?![A-Za-z0-9])/g; // PAN, voter EPIC

interface Hit {
  start: number;
  end: number;
  kind: PiiKind;
  key: string;
  english: string;
}

function classifyNumber(digits: string, hasCountryCode: boolean): { kind: PiiKind; key: string } {
  if (hasCountryCode && digits.length >= 12) return { kind: 'PHONE', key: digits.slice(-10) };
  if (digits.length === 10 && /^[6-9]/.test(digits)) return { kind: 'PHONE', key: digits };
  if (digits.length === 11 && /^0[6-9]/.test(digits)) return { kind: 'PHONE', key: digits.slice(1) };
  return { kind: 'ID', key: digits }; // Aadhaar (12 digits) and other ID numbers
}

export interface NameEntry {
  canonical: string;
  variants: string[];
}

export class RuleBasedMasker implements MaskingService {
  readonly kind = 'rules';
  private nameRes: { re: RegExp; canonical: string }[];

  constructor(names: NameEntry[] = []) {
    this.nameRes = names.flatMap((n) =>
      n.variants.map((v) => {
        const escaped = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        // Latin variants need a word boundary on both sides. Indic variants only need one
        // before, so attached case suffixes (e.g. Tamil) are still caught. Over-masking
        // is the safe direction.
        const latin = /^[\x00-\x7F]+$/.test(v);
        return {
          re: new RegExp(`${NOT_LETTER_BEFORE}${escaped}${latin ? NOT_LETTER_AFTER : ''}`, 'giu'),
          canonical: n.canonical,
        };
      }),
    );
  }

  detect(text: string): Hit[] {
    const norm = normalizeDigits(text);
    const hits: Hit[] = [];
    for (const m of norm.matchAll(SPOKEN_RUN_RE)) {
      const digits = m[0]
        .split(/[\s,.-]+/)
        .map((w) => SPOKEN_DIGITS[w.toLowerCase()] ?? '')
        .join('');
      const c = classifyNumber(digits, false);
      hits.push({ start: m.index!, end: m.index! + m[0].length, ...c, english: digits });
    }
    for (const m of norm.matchAll(DIGIT_RUN_RE)) {
      const digits = m[0].replace(/\D/g, '');
      const c = classifyNumber(digits, !!m[1]);
      hits.push({ start: m.index!, end: m.index! + m[0].length, ...c, english: m[0].trim() });
    }
    for (const m of norm.matchAll(ALNUM_ID_RE)) {
      hits.push({ start: m.index!, end: m.index! + m[0].length, kind: 'ID', key: m[0].toUpperCase(), english: m[0] });
    }
    for (const { re, canonical } of this.nameRes) {
      for (const m of text.matchAll(re)) {
        hits.push({
          start: m.index!,
          end: m.index! + m[0].length,
          kind: 'PERSON',
          key: canonical.toLowerCase(),
          english: canonical,
        });
      }
    }
    // Earliest first, longest first; drop overlaps.
    hits.sort((a, b) => a.start - b.start || b.end - a.end);
    const kept: Hit[] = [];
    for (const h of hits) {
      if (kept.length && h.start < kept[kept.length - 1].end) continue;
      kept.push(h);
    }
    return kept;
  }

  mask(text: string, state: MaskingState, _context: 'original' | 'english'): string {
    // Placeholders already in the text (e.g. typed by someone) are left alone; the
    // placeholder check rejects unknown ones later.
    const hits = this.detect(text);
    let out = '';
    let cursor = 0;
    for (const h of hits) {
      const entry = state.add(h.kind, h.key, text.slice(h.start, h.end), h.english);
      out += text.slice(cursor, h.start) + entry.placeholder;
      cursor = h.end;
    }
    return out + text.slice(cursor);
  }

  unmask(text: string, state: MaskingState, context: 'original' | 'english'): string {
    return text.replace(PLACEHOLDER_RE, (p) => {
      const e = state.byPlaceholder(p);
      if (!e) throw new UnknownPlaceholderError(p);
      return context === 'english' ? e.english : e.original;
    });
  }
}
