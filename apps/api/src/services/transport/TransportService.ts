// Voice transport interface (SRS-N-008, PRD 5.2).
// Phase 1: UploadTransport (MediaRecorder + HTTPS upload, SRS-T-011).
// Phase 2: AgoraTransport mints a per-session token (SRS-T-001/002), starts Cloud Recording
// (SRS-T-006) and stops it on Done (SRS-T-008). Both paths end in the same
// ingestSegment() call, so downstream processing is identical (SRS-P-001).

export type TransportSessionInfo =
  | { mode: 'upload'; uploadPath: string }
  | { mode: 'agora'; appId: string; channel: string; token: string; uid: number; expiresAt: string };

export interface TransportService {
  readonly kind: 'upload' | 'agora';
  startSession(sessionId: string): Promise<TransportSessionInfo>;
  /** Called when the complainant finishes. Must leave nothing running (SRS-T-008). */
  endSession(sessionId: string): Promise<void>;
}
