import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

// Tests use a separate database (<DB_NAME>_test) so they never touch demo data.
export default defineConfig(() => {
  const loaded = loadEnv('test', '../..', '');
  const testEnv = {
    ...loaded,
    NODE_ENV: 'test',
    DB_NAME: `${loaded.DB_NAME || 'nyayavoice'}_test`,
    STORAGE_DIR: './.test-storage',
  };
  // globalSetup runs in this process, so it needs the same env as the workers.
  Object.assign(process.env, testEnv);
  return {
    test: {
      environment: 'node',
      fileParallelism: false,
      testTimeout: 30000,
      hookTimeout: 60000,
      globalSetup: ['./test/globalSetup.ts'],
      env: testEnv,
    },
  };
});
