// Speech and language interface (SRS-N-008). Phase 3 adds a Sarvam implementation
// (verbatim STT, /translate, /text-to-speech). Transcription and translation are
// separate calls, so the two artefacts stay separate (SRS-P-006).
import type { FieldName, QuestionId, TtsClip } from '@nyaya/shared';

export interface TranscribeInput {
  audio: Buffer;
  mimeType: string;
  languageCode: string;
  /**
   * Context hints. Real providers ignore these. The Demo Mode mock uses them to
   * return the scripted transcript, and clientText is the browser Web Speech fallback
   * (SRS-P-007).
   */
  hints: {
    demoCaseId?: string | null;
    questionId: QuestionId | string;
    correctionOf?: FieldName | null;
    clientText?: string | null;
  };
}

export interface TranscribeResult {
  text: string;
  engine: string;
}

export interface TranslateResult {
  text: string;
  engine: string;
}

export interface SpeechService {
  readonly kind: string;
  transcribe(input: TranscribeInput): Promise<TranscribeResult>;
  translate(text: string, from: string, to: string): Promise<TranslateResult>;
  /** Read-back audio, played locally on the tablet (SRS-T-010). */
  synthesize(text: string, languageCode: string): Promise<TtsClip>;
}
