// Server configuration. Secrets are read from env only and never sent to the client (SRS-A-005).
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function env(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing required environment variable ${name} (see .env.example)`);
  }
  return v;
}

const dbHost = env('DB_HOST', 'localhost');
const dbPort = env('DB_PORT', '5432');
const dbName = env('DB_NAME', 'nyayavoice');

function pgUrl(user: string, password: string) {
  return `postgres://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${dbHost}:${dbPort}/${dbName}`;
}

export const config = {
  /** SRS-D-001: mocked services, upload transport, local storage. */
  demoMode: env('DEMO_MODE', 'true') === 'true',
  apiPort: Number(env('API_PORT', '4000')),
  webOrigin: env('WEB_ORIGIN', 'http://localhost:5173'),
  stationId: env('STATION_ID', 'DEMO-STN-001'),
  jwtSecret: () => env('JWT_SECRET', process.env.NODE_ENV === 'test' ? 'test-secret' : undefined),
  piiKeyHex: () => env('PII_ENCRYPTION_KEY', process.env.NODE_ENV === 'test' ? '0'.repeat(64) : undefined),
  storageDir: path.resolve(apiRoot, env('STORAGE_DIR', './storage')),
  apiRoot,
  db: {
    name: dbName,
    adminUrl: () => env('ADMIN_DATABASE_URL'),
    ownerUser: env('DB_OWNER_USER', 'nyaya_owner'),
    ownerPassword: () => env('DB_OWNER_PASSWORD'),
    appUser: env('DB_APP_USER', 'nyaya_app'),
    appPassword: () => env('DB_APP_PASSWORD'),
    /** The API connects as the restricted app role (SRS-A-002). */
    appUrl: () => process.env.DATABASE_URL || pgUrl(env('DB_APP_USER', 'nyaya_app'), env('DB_APP_PASSWORD')),
    ownerUrl: () => pgUrl(env('DB_OWNER_USER', 'nyaya_owner'), env('DB_OWNER_PASSWORD')),
  },
  seedOfficer: {
    id: env('SEED_OFFICER_ID', 'officer1'),
    password: env('SEED_OFFICER_PASSWORD', 'demo1234'),
  },
};
