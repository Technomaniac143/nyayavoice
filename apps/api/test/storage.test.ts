// SRS-P-002: original audio is never overwritten.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalWriteOnceStorage } from '../src/services/storage/LocalWriteOnceStorage.js';
import { ObjectExistsError } from '../src/services/storage/StorageService.js';

const root = path.resolve('.test-storage/unit');

describe('LocalWriteOnceStorage', () => {
  const storage = new LocalWriteOnceStorage(root);

  it('stores bytes unchanged and reads them back exactly', async () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255]);
    const obj = await storage.putNew('s1/a.webm', bytes);
    expect(obj.byteSize).toBe(5);
    expect([...(await storage.read(obj.uri))]).toEqual([...bytes]);
  });

  it('refuses to overwrite an existing object', async () => {
    const obj = await storage.putNew('s1/b.webm', new Uint8Array([1]));
    await expect(storage.putNew('s1/b.webm', new Uint8Array([2]))).rejects.toBeInstanceOf(ObjectExistsError);
    expect([...(await storage.read(obj.uri))]).toEqual([1]);
  });

  it('marks stored files read-only on disk', async () => {
    await storage.putNew('s1/c.webm', new Uint8Array([1]));
    expect(() => fs.writeFileSync(path.join(root, 's1/c.webm'), 'x')).toThrow();
  });

  it('rejects keys that escape the storage root', async () => {
    await expect(storage.putNew('../evil.webm', new Uint8Array([1]))).rejects.toThrow(/Invalid storage key/);
    await expect(storage.putNew('/abs.webm', new Uint8Array([1]))).rejects.toThrow(/Invalid storage key/);
  });

  it('exposes no update or delete operation', () => {
    const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(storage));
    expect(methods.filter((m) => /update|delete|remove|overwrite|unlink/i.test(m))).toEqual([]);
  });
});
