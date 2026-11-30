// Agora Cloud Recording REST client, individual recording v2 ("raw" mode).
// Sources: Agora docs, "Individual recording" and "start" API reference, checked 2026-11-30.
//   acquire: POST /v1/apps/{appid}/cloud_recording/acquire
//   start:   POST /v1/apps/{appid}/cloud_recording/resourceid/{rid}/mode/raw/start
//   query:   GET  /v1/apps/{appid}/cloud_recording/resourceid/{rid}/sid/{sid}/mode/raw/query
//   stop:    POST /v1/apps/{appid}/cloud_recording/resourceid/{rid}/sid/{sid}/mode/raw/stop
// Auth: HTTP Basic with the RESTful API Customer ID and secret.
// fetch is injectable so the flow can be tested without an Agora account.

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

export class CloudRecordingError extends Error {
  constructor(
    public readonly op: string,
    public readonly status: number,
    public readonly body: unknown,
  ) {
    super(`Agora Cloud Recording ${op} failed (HTTP ${status}): ${JSON.stringify(body).slice(0, 300)}`);
    this.name = 'CloudRecordingError';
  }
  /** Agora code 435: the recorder received no audio, so there is no file. */
  get noFilesRecorded() {
    return (this.body as any)?.code === 435;
  }
}

export interface StartRecordingConfig {
  token: string;
  subscribeAudioUid: string;
  maxIdleTime: number;
  encryption: { secret: string; saltBase64: string };
  storage: {
    vendor: number;
    region: number;
    bucket: string;
    accessKey: string;
    secretKey: string;
    fileNamePrefix: string[];
  };
}

export interface StopResult {
  uploadingStatus: string | null;
  fileList: unknown;
  raw: unknown;
}

export class CloudRecordingClient {
  constructor(
    private readonly opts: {
      appId: string;
      customerId: string;
      customerSecret: string;
      base: string;
      fetch?: FetchLike;
    },
  ) {}

  private get auth() {
    return 'Basic ' + Buffer.from(`${this.opts.customerId}:${this.opts.customerSecret}`).toString('base64');
  }

  private async call(op: string, method: 'GET' | 'POST', path: string, body?: unknown): Promise<any> {
    const f = this.opts.fetch ?? (fetch as unknown as FetchLike);
    const res = await f(`${this.opts.base}/v1/apps/${this.opts.appId}/cloud_recording${path}`, {
      method,
      headers: { Authorization: this.auth, 'Content-Type': 'application/json;charset=utf-8' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: unknown = text;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      /* keep the text */
    }
    if (!res.ok) throw new CloudRecordingError(op, res.status, json);
    return json;
  }

  async acquire(cname: string, uid: string): Promise<string> {
    const r = await this.call('acquire', 'POST', '/acquire', {
      cname,
      uid,
      clientRequest: { resourceExpiredHour: 24, scene: 0 },
    });
    if (!r.resourceId) throw new CloudRecordingError('acquire', 200, r);
    return r.resourceId;
  }

  async start(resourceId: string, cname: string, uid: string, c: StartRecordingConfig): Promise<string> {
    const r = await this.call('start', 'POST', `/resourceid/${resourceId}/mode/raw/start`, {
      cname,
      uid,
      clientRequest: {
        token: c.token,
        recordingConfig: {
          channelType: 0, // communication
          streamTypes: 0, // audio only
          maxIdleTime: c.maxIdleTime, // SRS-T-008: the recorder exits by itself if nothing is published
          subscribeAudioUids: [c.subscribeAudioUid], // only the complainant's device (SRS-T-001)
          subscribeUidGroup: 0, // 1–2 UIDs
          decryptionMode: 8, // AES_256_GCM2, matching the client's "aes-256-gcm2" (SRS-T-004)
          secret: c.encryption.secret,
          salt: c.encryption.saltBase64,
        },
        // Audio-only individual recording: HLS plus one MP3 per user. MP3 alone is not supported.
        // The MP3 is the single defined file we hash (SRS-T-012).
        recordingFileConfig: { avFileType: ['hls', 'mp3'] },
        storageConfig: {
          vendor: c.storage.vendor,
          region: c.storage.region,
          bucket: c.storage.bucket,
          accessKey: c.storage.accessKey,
          secretKey: c.storage.secretKey,
          fileNamePrefix: c.storage.fileNamePrefix,
          extensionParams: { sse: 'aes256' }, // SRS-A-009: server-side encryption
        },
      },
    });
    if (!r.sid) throw new CloudRecordingError('start', 200, r);
    return r.sid;
  }

  async stop(resourceId: string, sid: string, cname: string, uid: string): Promise<StopResult> {
    const r = await this.call('stop', 'POST', `/resourceid/${resourceId}/sid/${sid}/mode/raw/stop`, {
      cname,
      uid,
      clientRequest: { async_stop: false },
    });
    return {
      uploadingStatus: r?.serverResponse?.uploadingStatus ?? null,
      fileList: r?.serverResponse?.fileList ?? null,
      raw: r,
    };
  }

  async query(resourceId: string, sid: string): Promise<unknown> {
    return this.call('query', 'GET', `/resourceid/${resourceId}/sid/${sid}/mode/raw/query`);
  }
}

/** fileNamePrefix entries may only contain letters and digits (Agora start API reference). */
export function prefixPart(s: string) {
  return s.replace(/[^A-Za-z0-9]/g, '');
}
