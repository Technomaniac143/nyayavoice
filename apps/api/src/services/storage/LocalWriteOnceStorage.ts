// Local write-once storage for Demo Mode (SRS-D-001, SRS-P-002).
// - opens files with the 'wx' flag, so an existing file is never overwritten;
// - marks each file read-only after writing;
// - keys are validated so they cannot escape the storage root.
import fs from 'node:fs/promises';
import path from 'node:path';
import { ObjectExistsError, type StorageService, type StoredObject } from './StorageService.js';

const SCHEME = 'local://';

export class LocalWriteOnceStorage implements StorageService {
  readonly kind = 'local-write-once';
  constructor(private readonly root: string) {}

  private resolve(key: string): string {
    if (!/^[A-Za-z0-9_\-./]+$/.test(key) || key.includes('..') || key.startsWith('/')) {
      throw new Error(`Invalid storage key: ${key}`);
    }
    const full = path.resolve(this.root, key);
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw new Error(`Invalid storage key: ${key}`);
    return full;
  }

  async putNew(key: string, bytes: Uint8Array): Promise<StoredObject> {
    const full = this.resolve(key);
    await fs.mkdir(path.dirname(full), { recursive: true });
    let handle: fs.FileHandle;
    try {
      handle = await fs.open(full, 'wx', 0o444);
    } catch (e: any) {
      if (e?.code === 'EEXIST') throw new ObjectExistsError(key);
      throw e;
    }
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.chmod(full, 0o444); // read-only on disk (Windows: sets the read-only attribute)
    return { uri: SCHEME + key, byteSize: bytes.byteLength };
  }

  async list(prefix: string): Promise<{ key: string; size: number }[]> {
    const dir = this.resolve(prefix.replace(/\/+$/, '') || '.');
    const out: { key: string; size: number }[] = [];
    let entries: import('node:fs').Dirent[];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true, recursive: true });
    } catch (e: any) {
      if (e?.code === 'ENOENT') return [];
      throw e;
    }
    for (const e of entries) {
      if (!e.isFile()) continue;
      const full = path.join(e.parentPath, e.name);
      const key = path.relative(path.resolve(this.root), full).split(path.sep).join('/');
      out.push({ key, size: (await fs.stat(full)).size });
    }
    return out.sort((a, b) => a.key.localeCompare(b.key));
  }

  async locate(key: string): Promise<StoredObject> {
    const st = await fs.stat(this.resolve(key));
    return { uri: SCHEME + key, byteSize: st.size };
  }

  async read(uri: string): Promise<Buffer> {
    if (!uri.startsWith(SCHEME)) throw new Error(`Not a local storage URI: ${uri}`);
    return fs.readFile(this.resolve(uri.slice(SCHEME.length)));
  }
}
