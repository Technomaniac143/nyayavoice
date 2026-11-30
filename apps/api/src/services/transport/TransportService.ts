// Voice transport interface (SRS-N-008, PRD 5.2).
// - UploadTransport: MediaRecorder plus HTTPS upload (SRS-T-011, Demo Mode).
// - AgoraTransport: an encrypted per-session channel and one Cloud Recording per answer,
//   written straight to our S3 bucket in Mumbai (SRS-T-001..010).
// Both paths end in a stored audio_segments row, and processing from there is identical (SRS-P-001).
import type { FieldName, TransportSessionInfo } from '@nyaya/shared';

export type { TransportSessionInfo };

export interface RecordingRequest {
  questionId: string;
  kind: 'answer' | 'free_story' | 'correction';
  correctionOf?: FieldName | null;
  baseVersionId?: string | null;
}

export interface TransportService {
  readonly kind: 'upload' | 'agora';
  startSession(sessionId: string): Promise<TransportSessionInfo>;
  /** Called when the complainant finishes. Must leave nothing running (SRS-T-008, SRS-N-014). */
  endSession(sessionId: string): Promise<void>;
}

/** Transports where the server records each answer (Agora Cloud Recording). */
export interface ServerRecordingTransport extends TransportService {
  renewToken(sessionId: string): Promise<{ token: string; expiresAt: string }>;
  startRecording(sessionId: string, req: RecordingRequest): Promise<{ recordingId: string; recorderUid: string }>;
  stopRecording(
    sessionId: string,
    recordingId: string,
    times: { startMs?: number; endMs?: number },
  ): Promise<{ uploadingStatus: string | null }>;
  /** SRS-T-009: stop recordings older than the token lifetime and log them as orphaned. */
  stopOrphans(): Promise<number>;
}

export function isServerRecording(t: TransportService): t is ServerRecordingTransport {
  return typeof (t as ServerRecordingTransport).startRecording === 'function';
}
