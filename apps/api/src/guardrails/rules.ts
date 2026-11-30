// Deterministic MISSING check (SRS-F-005, SRS-L-008). Missing information is flagged and
// never supplied. This runs in code, so it does not depend on the LLM noticing.
import { LIST_FIELDS, REQUIRED_FIELDS, sectionLabel, type StructuredDraft } from '@nyaya/shared';
import type { GuardFlag } from './grounding.js';

export function missingFlags(draft: StructuredDraft): GuardFlag[] {
  return REQUIRED_FIELDS.filter((f) => {
    const v = draft[f];
    return (LIST_FIELDS as readonly string[]).includes(f) ? !(v as unknown[] | undefined)?.length : !v;
  }).map((f) => ({
    type: 'MISSING' as const,
    field: f,
    explanation: `${sectionLabel('en', f)}: the complainant did not give this information. It has not been filled in.`,
    quote: null,
    origin: 'rules' as const,
  }));
}
