// Which FIR field a segment answers (SRS-C-004 questions → SRS-L-002 fields).
import { QUESTIONS, type FieldName } from '@nyaya/shared';

export function fieldForSegment(
  s: { question_id: string; kind: 'answer' | 'free_story' | 'correction' },
  onlySection?: FieldName,
): FieldName | null {
  if (s.kind === 'correction') return onlySection ?? null;
  if (s.kind === 'free_story') return 'description';
  return (QUESTIONS.find((q) => q.id === s.question_id)?.field ?? null) as FieldName | null;
}
