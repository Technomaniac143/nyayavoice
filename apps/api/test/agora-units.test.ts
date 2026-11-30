// Phase 2 unit tests that need no Agora account and no database:
// Cloud Recording request shapes (SRS-T-004/006), webhook signatures (SRS 10.4) and S3
// write-once storage (SRS-P-002, SRS-A-009).
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CloudRecordingClient, CloudRecordingError, prefixPart, type FetchLike } from '../src/services/transport/agora/cloudRecording.js';
import { verifyAgoraSignature } from '../src/routes/agoraWebhook.js';
import { parseS3Uri, S3WriteOnceStorage, s3Uri } from '../src/services/storage/S3WriteOnceStorage.js';
import { ObjectExistsError } from '../src/services/storage/StorageService.js';

function recordingFetch(responses: Record<string, unknown>) {
  const calls: { url: string; method: string; headers: Record<string, string>; body: any }[] = [];
  const f: FetchLike = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
    const key = Object.keys(responses).find((k) => url.includes(k))!;
    const r = responses[key] as any;
    return { ok: !r?.__status, status: r?.__status ?? 200, text: async () => JSON.stringify(r) };
  };
  return { f, calls };
}

describe('CloudRecordingClient (individual recording v2, raw mode)', () => {
  const { f, calls } = recordingFetch({
    '/acquire': { resourceId: 'RID' },
    '/mode/raw/start': { sid: 'SID', resourceId: 'RID' },
    '/mode/raw/stop': { serverResponse: { uploadingStatus: 'uploaded', fileList: [{ fileName: 'x.m3u8' }] } },
  });
  const c = new CloudRecordingClient({ appId: 'APP', customerId: 'cust', customerSecret: 'sec', base: 'https://api.agora.io', fetch: f });

  it('acquires, starts and stops with the documented paths and Basic auth', async () => {
    expect(await c.acquire('fir_session_abc', '12345')).toBe('RID');
    const sid = await c.start('RID', 'fir_session_abc', '12345', {
      token: 'TOK',
      subscribeAudioUid: '1001',
      maxIdleTime: 120,
      encryption: { secret: 'k', saltBase64: 'c2FsdA==' },
      storage: { vendor: 1, region: 14, bucket: 'b', accessKey: 'ak', secretKey: 'sk', fileNamePrefix: ['nyayavoice', 'abc'] },
    });
    expect(sid).toBe('SID');
    const stop = await c.stop('RID', 'SID', 'fir_session_abc', '12345');
    expect(stop.uploadingStatus).toBe('uploaded');

    expect(calls.map((x) => `${x.method} ${x.url.replace('https://api.agora.io', '')}`)).toEqual([
      'POST /v1/apps/APP/cloud_recording/acquire',
      'POST /v1/apps/APP/cloud_recording/resourceid/RID/mode/raw/start',
      'POST /v1/apps/APP/cloud_recording/resourceid/RID/sid/SID/mode/raw/stop',
    ]);
    expect(calls[0].headers.Authorization).toBe('Basic ' + Buffer.from('cust:sec').toString('base64'));
  });

  it('records audio only, from the kiosk only, as HLS + MP3, decrypting AES-256-GCM2, into S3 Mumbai', () => {
    const req = calls[1].body.clientRequest;
    expect(req.recordingConfig).toMatchObject({
      streamTypes: 0,
      channelType: 0,
      subscribeAudioUids: ['1001'],
      subscribeUidGroup: 0,
      maxIdleTime: 120,
      decryptionMode: 8,
      secret: 'k',
      salt: 'c2FsdA==',
    });
    expect(req.recordingFileConfig.avFileType).toEqual(['hls', 'mp3']);
    expect(req.storageConfig).toMatchObject({ vendor: 1, region: 14, bucket: 'b', extensionParams: { sse: 'aes256' } });
    expect(req.extensionServiceConfig).toBeUndefined(); // individual v2 rejects it
  });

  it('keeps fileNamePrefix parts to letters and digits only', () => {
    expect(prefixPart('5f1c2b9e-0a7d-4c1e-9b2f-3d4e5f6a7b8c')).toBe('5f1c2b9e0a7d4c1e9b2f3d4e5f6a7b8c');
  });

  it('surfaces code 435 (no audio recorded) distinctly', async () => {
    const { f: f2 } = recordingFetch({ '/mode/raw/stop': { __status: 404, code: 435, reason: 'no recorded data' } });
    const c2 = new CloudRecordingClient({ appId: 'A', customerId: 'c', customerSecret: 's', base: 'https://x', fetch: f2 });
    const err = await c2.stop('R', 'S', 'c', 'u').catch((e) => e);
    expect(err).toBeInstanceOf(CloudRecordingError);
    expect(err.noFilesRecorded).toBe(true);
  });
});

describe('Agora webhook signature (Agora-Signature-V2, HMAC-SHA256)', () => {
  const body = Buffer.from(JSON.stringify({ noticeId: 'n1', eventType: 31 }));
  const good = createHmac('sha256', 'whsec').update(body).digest('hex');
  it('accepts a correct signature and rejects tampering or a missing header', () => {
    expect(verifyAgoraSignature(body, good, 'whsec')).toBe(true);
    expect(verifyAgoraSignature(body, good.toUpperCase(), 'whsec')).toBe(true);
    expect(verifyAgoraSignature(Buffer.from(body.toString().replace('31', '32')), good, 'whsec')).toBe(false);
    expect(verifyAgoraSignature(body, good, 'other-secret')).toBe(false);
    expect(verifyAgoraSignature(body, undefined, 'whsec')).toBe(false);
  });
});

describe('S3WriteOnceStorage', () => {
  function fakeS3() {
    const objects = new Map<string, { body: Uint8Array; versions: string[] }>();
    const sent: any[] = [];
    const client = {
      send: async (cmd: any) => {
        const name = cmd.constructor.name;
        const i = cmd.input;
        sent.push({ name, input: i });
        if (name === 'PutObjectCommand') {
          if (i.IfNoneMatch === '*' && objects.has(i.Key)) {
            throw Object.assign(new Error('PreconditionFailed'), { name: 'PreconditionFailed', $metadata: { httpStatusCode: 412 } });
          }
          objects.set(i.Key, { body: i.Body, versions: ['v1'] });
          return { VersionId: 'v1' };
        }
        if (name === 'GetObjectCommand') {
          const o = objects.get(i.Key)!;
          return { Body: { transformToByteArray: async () => o.body } };
        }
        if (name === 'HeadObjectCommand') return { VersionId: 'v1', ContentLength: objects.get(i.Key)!.body.byteLength };
        if (name === 'ListObjectsV2Command') {
          return { Contents: [...objects.keys()].filter((k) => k.startsWith(i.Prefix)).map((k) => ({ Key: k, Size: 1 })), IsTruncated: false };
        }
        throw new Error('unexpected ' + name);
      },
    };
    return { client, sent };
  }

  it('writes with If-None-Match: * and server-side encryption, and pins the version in the URI', async () => {
    const { client, sent } = fakeS3();
    const s = new S3WriteOnceStorage('evidence-mumbai', { client: client as any });
    const obj = await s.putNew('sessions/a/b.webm', new Uint8Array([1, 2, 3]));
    expect(obj.uri).toBe('s3://evidence-mumbai/sessions/a/b.webm?versionId=v1');
    expect(sent[0].input).toMatchObject({ IfNoneMatch: '*', ServerSideEncryption: 'AES256', Bucket: 'evidence-mumbai' });
    expect([...(await s.read(obj.uri))]).toEqual([1, 2, 3]);
    expect(sent[1].input).toMatchObject({ Key: 'sessions/a/b.webm', VersionId: 'v1' });
  });

  it('refuses to overwrite: S3 412 becomes ObjectExistsError', async () => {
    const { client } = fakeS3();
    const s = new S3WriteOnceStorage('b', { client: client as any });
    await s.putNew('k.webm', new Uint8Array([1]));
    await expect(s.putNew('k.webm', new Uint8Array([2]))).rejects.toBeInstanceOf(ObjectExistsError);
  });

  it('locates objects written by Agora and pins their version', async () => {
    const { client } = fakeS3();
    const s = new S3WriteOnceStorage('b', { client: client as any });
    await s.putNew('nyayavoice/s/r/x_0_mp3.mp3', new Uint8Array([9, 9]));
    expect(await s.list('nyayavoice/s/r/')).toEqual([{ key: 'nyayavoice/s/r/x_0_mp3.mp3', size: 1 }]);
    expect(await s.locate('nyayavoice/s/r/x_0_mp3.mp3')).toEqual({ uri: 's3://b/nyayavoice/s/r/x_0_mp3.mp3?versionId=v1', byteSize: 2 });
  });

  it('round-trips S3 URIs', () => {
    expect(parseS3Uri(s3Uri('b', 'a/b c.mp3', 'v/1'))).toEqual({ bucket: 'b', key: 'a/b c.mp3', versionId: 'v/1' });
    expect(parseS3Uri('s3://b/k')).toEqual({ bucket: 'b', key: 'k', versionId: undefined });
  });
});
