// Speech and language interface (SRS-N-008).
// - MockSpeechService: Demo Mode.
// - SarvamSpeechService: verbatim speech-to-text (saaras), translation (mayura) and speech
//   (bulbul), Phase 3.
// Transcription and translation are separate calls, so the two artefacts stay separate (SRS-P-006).
import type { FieldName, QuestionId } from '@nyaya/shared';

export interface TranscribeInput {
  audio: Buffer;
  mimeType: string;
  /** Our language code (e.g. 'hi'). Implementations map it to the provider's code. */
  languageCode: string;
  /** Client-reported duration, if known. Used to choose sync (≤30 s) or batch transcription. */
  durationMs?: number | null;
  /**
   * Context hints. Real providers ignore these. The Demo Mode mock uses them to return the
   * scripted transcript, and clientText is the browser Web Speech fallback (SRS-P-007).
   */
  hints: {
    demoCaseId?: string | null;
    questionId: QuestionId | string;
    correctionOf?: FieldName | null;
    clientText?: string | null;
  };
}

/** A stretch of the transcript with its position in the audio, in seconds. */
export interface Timing {
  text: string;
  start: number;
  end: number;
}

export interface TranscribeResult {
  text: string;
  engine: string;
  timings?: Timing[] | null;
  /** The provider's request or job id, for tracing. */
  providerRef?: string | null;
}

export interface TranslateResult {
  text: string;
  engine: string;
}

/** Read-back audio. Either real audio bytes, or text for the tablet to speak (SRS-P-007). */
export type SynthesizedSpeech =
  | { mode: 'browser'; text: string; lang: string }
  | { mode: 'bytes'; bytes: Buffer; mimeType: string; engine: string };

export interface SpeechService {
  readonly kind: string;
  transcribe(input: TranscribeInput): Promise<TranscribeResult>;
  translate(text: string, from: string, to: string): Promise<TranslateResult>;
  /** Read-back audio, played locally on the tablet (SRS-T-010). */
  synthesize(text: string, languageCode: string): Promise<SynthesizedSpeech>;
}
