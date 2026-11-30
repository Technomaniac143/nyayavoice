// S3 evidence storage in an India region (SRS-A-009, SRS-P-002).
// - putNew uses a conditional write (If-None-Match: *), so S3 itself refuses to overwrite
//   an existing key;
// - objects are server-side encrypted (SSE-S3 by default, or KMS);
// - URIs pin the object version (s3://bucket/key?versionId=…). With bucket versioning and
//   Object Lock on (recommended, PRD A7), a hashed recording can never be swapped out
//   under its record;
// - there is no delete and no public URL. Playback streams through the API (SRS-A-010).
import {
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { ObjectExistsError, type StorageService, type StoredObject } from './StorageService.js';

type Sendable = Pick<S3Client, 'send'>;

export function s3Uri(bucket: string, key: string, versionId?: string | null) {
  return `s3://${bucket}/${key}${versionId ? `?versionId=${encodeURIComponent(versionId)}` : ''}`;
}

export function parseS3Uri(uri: string) {
  const m = /^s3:\/\/([^/]+)\/([^?]+)(?:\?versionId=(.+))?$/.exec(uri);
  if (!m) throw new Error(`Not an S3 URI: ${uri}`);
  return { bucket: m[1], key: m[2], versionId: m[3] ? decodeURIComponent(m[3]) : undefined };
}

export class S3WriteOnceStorage implements StorageService {
  readonly kind = 's3-write-once';
  private client: Sendable;

  constructor(
    private readonly bucket: string,
    opts: { client?: Sendable; config?: S3ClientConfig; sse?: 'AES256' | 'aws:kms' } = {},
  ) {
    this.client = opts.client ?? new S3Client(opts.config ?? {});
    this.sse = opts.sse ?? 'AES256';
  }
  private sse: 'AES256' | 'aws:kms';

  private checkKey(key: string) {
    if (!/^[A-Za-z0-9_\-./]+$/.test(key) || key.includes('..') || key.startsWith('/')) {
      throw new Error(`Invalid storage key: ${key}`);
    }
  }

  async putNew(key: string, bytes: Uint8Array): Promise<StoredObject> {
    this.checkKey(key);
    try {
      const r = await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: bytes,
          IfNoneMatch: '*', // S3 conditional write: fail with 412 if the key exists
          ServerSideEncryption: this.sse,
        }),
      );
      return { uri: s3Uri(this.bucket, key, r.VersionId), byteSize: bytes.byteLength };
    } catch (e: any) {
      const status = e?.$metadata?.httpStatusCode;
      if (status === 412 || e?.name === 'PreconditionFailed' || e?.Code === 'PreconditionFailed') {
        throw new ObjectExistsError(key);
      }
      throw e;
    }
  }

  async read(uri: string): Promise<Buffer> {
    const { bucket, key, versionId } = parseS3Uri(uri);
    const r = await this.client.send(new GetObjectCommand({ Bucket: bucket, Key: key, VersionId: versionId }));
    if (!r.Body) throw new Error(`Empty body for ${uri}`);
    return Buffer.from(await (r.Body as any).transformToByteArray());
  }

  async list(prefix: string): Promise<{ key: string; size: number }[]> {
    const out: { key: string; size: number }[] = [];
    let token: string | undefined;
    do {
      const r = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }),
      );
      for (const o of r.Contents ?? []) if (o.Key) out.push({ key: o.Key, size: Number(o.Size ?? 0) });
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
    return out.sort((a, b) => a.key.localeCompare(b.key));
  }

  async locate(key: string): Promise<StoredObject> {
    this.checkKey(key);
    const h = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
    return { uri: s3Uri(this.bucket, key, h.VersionId), byteSize: Number(h.ContentLength ?? 0) };
  }
}
