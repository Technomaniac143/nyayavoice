// Recreates the test database (<DB_NAME>_test) once per test run.
// DB-backed tests are skipped when ADMIN_DATABASE_URL is not configured.
import fs from 'node:fs';
import path from 'node:path';
import { setupDatabase, optionsFromEnv } from '../src/db/setup.js';

export default async function () {
  const storage = path.resolve(process.cwd(), '.test-storage');
  if (fs.existsSync(storage)) {
    // Test-only scratch evidence. Files are read-only by design, so make them writable first.
    for (const f of fs.readdirSync(storage, { recursive: true, withFileTypes: true })) {
      if (f.isFile()) fs.chmodSync(path.join(f.parentPath, f.name), 0o666);
    }
    fs.rmSync(storage, { recursive: true, force: true });
  }
  if (!process.env.ADMIN_DATABASE_URL) {
    console.warn('ADMIN_DATABASE_URL not set: DB tests will be skipped.');
    return;
  }
  await setupDatabase(optionsFromEnv({ reset: true, log: () => {} }));
}
