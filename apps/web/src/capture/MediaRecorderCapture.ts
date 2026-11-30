import { MicrophoneUnavailableError, type CaptureStartOptions, type CaptureTransport, type CapturedSegment } from './CaptureTransport';

type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  start(): void;
  stop(): void;
};

export class MediaRecorderCapture implements CaptureTransport {
  readonly kind = 'mediarecorder' as const;
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private recognition: Recognition | null = null;
  private recognised: string[] = [];

  async start({ lang, recognise }: CaptureStartOptions) {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      throw new MicrophoneUnavailableError(String(e));
    }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'].find((m) =>
      MediaRecorder.isTypeSupported(m),
    );
    this.recorder = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined);
    this.chunks = [];
    this.recorder.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.recorder.start(1000); // 1 s chunks: if the network drops, what has been recorded is kept in memory
    this.startedAt = performance.now();

    this.recognised = [];
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (recognise && SR) {
      const r: Recognition = new SR();
      r.lang = lang;
      r.continuous = true;
      r.interimResults = false;
      r.onresult = (e: any) => {
        for (let i = e.resultIndex; i < e.results.length; i++) {
          if (e.results[i].isFinal) this.recognised.push(e.results[i][0].transcript);
        }
      };
      r.onerror = () => {};
      try {
        r.start();
        this.recognition = r;
      } catch {
        this.recognition = null;
      }
    }
  }

  stop(): Promise<CapturedSegment> {
    return new Promise((resolve, reject) => {
      const rec = this.recorder;
      if (!rec) return reject(new Error('not recording'));
      rec.onstop = () => {
        const mimeType = rec.mimeType || 'audio/webm';
        const out: CapturedSegment = {
          blob: new Blob(this.chunks, { type: mimeType }),
          mimeType,
          durationMs: Math.round(performance.now() - this.startedAt),
          clientText: this.recognised.join(' ').trim() || undefined,
        };
        this.release();
        // Recognition results can trail the stop slightly.
        setTimeout(() => resolve({ ...out, clientText: this.recognised.join(' ').trim() || out.clientText }), 400);
      };
      this.recognition?.stop();
      rec.stop();
    });
  }

  cancel() {
    try {
      this.recognition?.stop();
      this.recorder?.state === 'recording' && this.recorder.stop();
    } catch {
      /* ignore */
    }
    this.release();
  }

  private release() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.recorder = null;
    this.recognition = null;
  }
}
