// Client-side capture interface (SRS-N-008). Phase 1 uses MediaRecorder (SRS-T-011,
// SRS-D-001). Phase 2 adds an Agora implementation: join fir_session_<uuid>, publish audio,
// and leave the channel on Done (SRS-T-008). The kiosk screens do not change.
export interface CapturedSegment {
  /** Exactly the bytes recorded. Uploaded untouched, never re-encoded (SRS-P-002). */
  blob: Blob;
  mimeType: string;
  durationMs: number;
  /** Browser Web Speech text, only when the user enabled it (SRS-P-007). */
  clientText?: string;
}

export interface CaptureTransport {
  readonly kind: 'mediarecorder' | 'agora';
  start(opts: { lang: string; recognise: boolean }): Promise<void>;
  stop(): Promise<CapturedSegment>;
  cancel(): void;
}

export class MicrophoneUnavailableError extends Error {}
