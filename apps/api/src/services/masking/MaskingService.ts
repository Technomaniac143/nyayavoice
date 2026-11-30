// PII masking interface (SRS-M-001 to SRS-M-005, SRS-N-008).
// Phase 1 uses RuleBasedMasker. A later version adds NER on the English translation
// (SRS-M-003, P1) behind this same interface.

export type PiiKind = 'PERSON' | 'PHONE' | 'ID' | 'ADDRESS';

export interface PlaceholderEntry {
  placeholder: string; // e.g. [ID_1]
  kind: PiiKind;
  /** Normalised identity of the value. The same key gives the same placeholder (SRS-M-002). */
  key: string;
  /** Surface form as first seen in the original-language transcript. */
  original: string;
  /** Form used when re-hydrating English text (ASCII digits, canonical name). */
  english: string;
}

/** Per-session placeholder map. It stays on the server and is never sent to an LLM (SRS-M-004). */
export class MaskingState {
  constructor(public readonly entries: PlaceholderEntry[] = []) {}

  find(kind: PiiKind, key: string) {
    return this.entries.find((e) => e.kind === kind && e.key === key);
  }
  byPlaceholder(p: string) {
    return this.entries.find((e) => e.placeholder === p);
  }
  add(kind: PiiKind, key: string, original: string, english: string): PlaceholderEntry {
    const existing = this.find(kind, key);
    if (existing) return existing;
    const n = this.entries.filter((e) => e.kind === kind).length + 1;
    const entry = { placeholder: `[${kind}_${n}]`, kind, key, original, english };
    this.entries.push(entry);
    return entry;
  }
}

export const PLACEHOLDER_RE = /\[(PERSON|PHONE|ID|ADDRESS)_(\d+)\]/g;

export interface MaskingService {
  readonly kind: string;
  /**
   * Mask one text, adding any new values to `state`. Masking the transcript and its
   * translation with the same state gives both the same placeholders (SRS-M-002).
   */
  mask(text: string, state: MaskingState, context: 'original' | 'english'): string;
  /** Re-hydrate placeholders, on our server only (SRS-M-005). Unknown placeholders throw. */
  unmask(text: string, state: MaskingState, context: 'original' | 'english'): string;
}

export class UnknownPlaceholderError extends Error {
  constructor(public readonly placeholder: string) {
    super(`Placeholder ${placeholder} was not in the masked input`);
    this.name = 'UnknownPlaceholderError';
  }
}
