// Evidence storage interface (SRS-N-008: swappable; SRS 2.5: original audio is never
// deleted or modified by the application).
//
// There is deliberately NO update, overwrite or delete method. `putNew` must fail if the
// key already exists. The S3 implementation (Phase 2) will use an India-region bucket with
// Object Lock (SRS-A-009) and `If-None-Match: *` on PUT.
export interface StoredObject {
  /** Opaque URI recorded in audio_segments.storage_uri */
  uri: string;
  byteSize: number;
}

export interface StorageService {
  readonly kind: string;
  /** Store bytes under a new key. Throws if the key already exists (never overwrites). */
  putNew(key: string, bytes: Uint8Array): Promise<StoredObject>;
  /** Read back the stored bytes exactly (used for hashing, SRS-P-003, and playback). */
  read(uri: string): Promise<Buffer>;
}

export class ObjectExistsError extends Error {
  constructor(key: string) {
    super(`Refusing to overwrite existing evidence object: ${key}`);
    this.name = 'ObjectExistsError';
  }
}
