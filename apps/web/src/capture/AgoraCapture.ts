// Agora voice transport for the kiosk (SRS section 4).
// - Joins the session's own channel with the server-minted token, restricted to the India
//   area (SRS-T-003), using AES-256-GCM2 with the per-session key and salt (SRS-T-004).
// - If a direct join fails (e.g. a strict station firewall), it retries through Agora's
//   cloud proxy on TLS 443 (mode 5, SRS-T-005, SRS-N-016). If that also fails, connect()
//   throws and the kiosk falls back to MediaRecorder upload (SRS-T-011).
// - Each answer: the server starts a Cloud Recording, the mic track is published, and the
//   "Listening" state waits until the recorder has joined the channel, so the first words
//   aren't lost. Done unpublishes the mic, and the server stops the recording (SRS-T-008).
// - It renews the token before expiry and leaves the channel after 2 minutes idle (SRS-T-008).
// - Read-back plays locally and is never published into the channel (SRS-T-010).
// The SDK is loaded lazily, so Demo Mode never downloads it.
import type { IAgoraRTCClient, IMicrophoneAudioTrack, AREAS } from 'agora-rtc-sdk-ng';
import type { TransportSessionInfo } from '@nyaya/shared';
import {
  MicrophoneUnavailableError,
  TransportUnavailableError,
  type CaptureStartOptions,
  type CaptureTransport,
  type CapturedSegment,
} from './CaptureTransport';

type AgoraInfo = Extract<TransportSessionInfo, { mode: 'agora' }>;

export interface AgoraBackend {
  startRecording(questionId: string, correctionOf?: string): Promise<{ recording_id: string; recorder_uid: string }>;
  renewToken(): Promise<{ token: string }>;
  report(event: string, detail?: Record<string, unknown>): void;
}

const JOIN_TIMEOUT_MS = 10_000;
const RECORDER_WAIT_MS = 8_000;
const IDLE_LEAVE_MS = 2 * 60_000;

function base64ToBytes(b64: string) {
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what} timed out`)), ms);
    p.then((v) => (clearTimeout(t), resolve(v)), (e) => (clearTimeout(t), reject(e)));
  });
}

export class AgoraCapture implements CaptureTransport {
  readonly kind = 'agora' as const;
  private client: IAgoraRTCClient | null = null;
  private sdk: typeof import('agora-rtc-sdk-ng').default | null = null;
  private joined = false;
  private usingProxy = false;
  private track: IMicrophoneAudioTrack | null = null;
  private recordingId: string | null = null;
  private startedAt = 0;
  private interrupted = false;
  private remoteUids = new Set<string>();
  private idleTimer: number | undefined;
  private token: string;

  constructor(
    private readonly info: AgoraInfo,
    private readonly backend: AgoraBackend,
  ) {
    this.token = info.token;
  }

  /** Join the session channel: direct first, then TLS 443 cloud proxy. Throws if both fail. */
  async connect() {
    if (this.joined) return;
    const mod = await import('agora-rtc-sdk-ng');
    const AgoraRTC = mod.default;
    this.sdk = AgoraRTC;
    AgoraRTC.setLogLevel(2); // warnings and above
    AgoraRTC.setArea([this.info.area as AREAS]); // SRS-T-003
    for (const proxy of [false, true]) {
      const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
      client.setEncryptionConfig(this.info.encryption.mode, this.info.encryption.secret, base64ToBytes(this.info.encryption.saltBase64));
      if (proxy) client.startProxyServer(this.info.proxyMode);
      this.wire(client);
      try {
        await withTimeout(client.join(this.info.appId, this.info.channel, this.token, this.info.uid), JOIN_TIMEOUT_MS, 'join');
        this.client = client;
        this.joined = true;
        this.usingProxy = proxy;
        this.backend.report(proxy ? 'proxy_enabled' : 'joined', { proxy });
        this.armIdle();
        return;
      } catch (e) {
        this.backend.report('join_failed', { proxy, message: String((e as Error)?.message ?? e).slice(0, 300) });
        await client.leave().catch(() => {});
      }
    }
    throw new TransportUnavailableError('Agora channel unavailable');
  }

  private wire(client: IAgoraRTCClient) {
    client.on('user-joined', (u) => this.remoteUids.add(String(u.uid)));
    client.on('user-left', (u) => this.remoteUids.delete(String(u.uid)));
    client.on('connection-state-change', (cur, _prev, reason) => {
      if (cur === 'RECONNECTING' || cur === 'DISCONNECTED') {
        if (this.track) this.interrupted = true; // the drop happened mid-answer
        if (cur === 'DISCONNECTED' && reason !== 'LEAVE' && this.joined) {
          this.joined = false;
          this.backend.report('connection_lost', { reason: String(reason ?? '') });
        }
      }
    });
    // SRS-T-002: tokens are short-lived, so renew before expiry.
    client.on('token-privilege-will-expire', async () => {
      try {
        const { token } = await this.backend.renewToken();
        this.token = token;
        await client.renewToken(token);
        this.backend.report('token_renewed');
      } catch {
        /* the next join will use a fresh token */
      }
    });
  }

  private armIdle() {
    window.clearTimeout(this.idleTimer);
    this.idleTimer = window.setTimeout(() => {
      if (!this.track) void this.leave('idle');
    }, IDLE_LEAVE_MS);
  }

  async start(opts: CaptureStartOptions) {
    window.clearTimeout(this.idleTimer);
    if (!this.joined) {
      // Rejoin after an idle leave or a drop. The old token may have expired.
      try {
        this.token = (await this.backend.renewToken()).token;
      } catch {
        /* use the current token */
      }
      await this.connect();
    }
    let track: IMicrophoneAudioTrack;
    try {
      track = await this.sdk!.createMicrophoneAudioTrack({ encoderConfig: 'speech_standard', AEC: true, ANS: true });
    } catch (e) {
      throw new MicrophoneUnavailableError(String(e));
    }
    this.track = track;
    this.interrupted = false;
    try {
      const rec = await this.backend.startRecording(opts.questionId, opts.correctionOf);
      this.recordingId = rec.recording_id;
      await this.client!.publish(track);
      // Don't say "listening" until the recorder is actually in the channel.
      const t0 = Date.now();
      while (!this.remoteUids.has(rec.recorder_uid) && Date.now() - t0 < RECORDER_WAIT_MS) {
        await new Promise((r) => setTimeout(r, 150));
      }
      if (!this.remoteUids.has(rec.recorder_uid)) {
        this.backend.report('joined', { warning: 'recorder not seen in channel before recording', recorder_uid: rec.recorder_uid });
      }
      this.startedAt = performance.now();
    } catch (e) {
      track.close();
      this.track = null;
      throw e;
    }
  }

  async stop(): Promise<CapturedSegment> {
    const track = this.track;
    const recordingId = this.recordingId;
    if (!track || !recordingId) throw new Error('not recording');
    await this.client?.unpublish(track).catch(() => {});
    track.close();
    this.track = null;
    this.recordingId = null;
    this.armIdle();
    return {
      remote: { recordingId },
      mimeType: 'audio/mpeg',
      durationMs: Math.round(performance.now() - this.startedAt),
      interrupted: this.interrupted,
    };
  }

  cancel() {
    if (this.track) {
      void this.client?.unpublish(this.track).catch(() => {});
      this.track.close();
      this.track = null;
    }
    // An abandoned recording is stopped by the server when the session ends, or by the sweeper.
    this.recordingId = null;
  }

  async leave(reason = 'finished') {
    window.clearTimeout(this.idleTimer);
    this.cancel();
    if (this.client && this.joined) {
      await this.client.leave().catch(() => {});
      this.backend.report('left', { reason, proxy: this.usingProxy });
    }
    this.joined = false;
  }
}
