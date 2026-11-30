// MediaRecorder upload transport (SRS-T-011, SRS-D-001). There is no channel to open or close.
import type { TransportService, TransportSessionInfo } from './TransportService.js';

export class UploadTransport implements TransportService {
  readonly kind = 'upload' as const;
  async startSession(sessionId: string): Promise<TransportSessionInfo> {
    return { mode: 'upload', uploadPath: `/api/sessions/${sessionId}/segments` };
  }
  async endSession(): Promise<void> {
    // Nothing is left running in upload mode.
  }
}
