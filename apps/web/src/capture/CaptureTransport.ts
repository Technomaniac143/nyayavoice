// Client-side capture interface (SRS-N-008).
// - MediaRecorderCapture records locally and uploads the blob (SRS-T-011, Demo Mode).
// - AgoraCapture publishes the mic into the session's encrypted channel, while Cloud
//   Recording on the server records it straight into our bucket (SRS-T-006).
// The kiosk screens don't know which one is in use.
export interface CapturedSegment {
  /** Upload transport: exactly the bytes recorded, uploaded untouched (SRS-P-002). */
  blob?: Blob;
  /** Agora transport: the server-side recording to complete. There are no local bytes. */
  remote?: { recordingId: string };
  mimeType: string;
  durationMs: number;
  /** Browser Web Speech text, only when the user enabled it (SRS-P-007). */
  clientText?: string;
  /** The connection dropped while recording. The audio is kept, and the complainant is asked to repeat (SRS-C-016). */
  interrupted?: boolean;
}

export interface CaptureStartOptions {
  lang: string;
  recognise: boolean;
  questionId: string;
  correctionOf?: string;
}

export interface CaptureTransport {
  readonly kind: 'mediarecorder' | 'agora';
  start(opts: CaptureStartOptions): Promise<void>;
  stop(): Promise<CapturedSegment>;
  cancel(): void;
}

export class MicrophoneUnavailableError extends Error {}
export class TransportUnavailableError extends Error {}
