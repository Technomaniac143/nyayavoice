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

const demoMode = env('DEMO_MODE', 'true') === 'true';
/** Demo Mode forces every service to its no-key implementation (SRS-D-001). */
const pick = <T extends string>(name: string, fallback: T, allowed: readonly T[]): T => {
  if (demoMode) return fallback;
  const v = env(name, fallback) as T;
  if (!allowed.includes(v)) throw new Error(`${name} must be one of ${allowed.join(', ')}`);
  return v;
};

export const config = {
  demoMode,
  /** SRS-N-008: each provider is chosen by configuration. */
  services: {
    transport: pick('TRANSPORT', 'upload', ['upload', 'agora'] as const),
    storage: pick('STORAGE', 'local', ['local', 's3'] as const),
    speech: pick('SPEECH', 'mock', ['mock', 'sarvam'] as const),
    llm: pick('LLM', 'mock', ['mock', 'gemini'] as const), // openai / anthropic can be added behind the same interface
  },
  agora: {
    appId: () => env('AGORA_APP_ID'),
    appCertificate: () => env('AGORA_APP_CERTIFICATE'),
    /** RESTful API credentials (Console → RESTful API), used as HTTP Basic auth for Cloud Recording. */
    customerId: () => env('AGORA_CUSTOMER_ID'),
    customerSecret: () => env('AGORA_CUSTOMER_SECRET'),
    /** Signing secret for Agora Notifications webhooks (SRS 10.4). */
    webhookSecret: () => env('AGORA_WEBHOOK_SECRET'),
    restBase: env('AGORA_REST_BASE', 'https://api.agora.io'),
    /** SRS-T-002: 15–30 minutes. */
    tokenTtlSeconds: Number(env('AGORA_TOKEN_TTL_SECONDS', '1800')),
    /** SRS-T-008: the recorder exits by itself after this much silence (no stream). */
    maxIdleSeconds: Number(env('AGORA_MAX_IDLE_SECONDS', '120')),
    /** Cloud Recording storage. Vendor 1 = Amazon S3, region 14 = AP_SOUTH_1 (Mumbai), per Agora's region table. */
    storageVendor: Number(env('AGORA_STORAGE_VENDOR', '1')),
    storageRegion: Number(env('AGORA_STORAGE_REGION', '14')),
    /** Write-only keys handed to Agora so the recorder can PUT into our bucket. Use a separate, PUT-only IAM user. */
    storageAccessKey: () => env('AGORA_S3_ACCESS_KEY_ID'),
    storageSecretKey: () => env('AGORA_S3_SECRET_ACCESS_KEY'),
  },
  sarvam: {
    apiKey: () => env('SARVAM_API_KEY'),
    sttModel: env('SARVAM_STT_MODEL', 'saaras:v4'),
    // mayura:v1: in this team's earlier tests, sarvam-translate:v1 added events that were never spoken.
    translateModel: env('SARVAM_TRANSLATE_MODEL', 'mayura:v1'),
    ttsModel: env('SARVAM_TTS_MODEL', 'bulbul:v4-flash'),
    ttsSpeaker: process.env.SARVAM_TTS_SPEAKER || undefined,
  },
  gemini: {
    apiKey: () => env('GEMINI_API_KEY'),
    model: env('GEMINI_MODEL', 'gemini-3.5-flash-lite'),
    minGapMs: Number(env('GEMINI_MIN_GAP_MS', '0')),
  },
  s3: {
    bucket: () => env('S3_BUCKET'),
    region: env('S3_REGION', 'ap-south-1'), // SRS-A-009: India region
    endpoint: process.env.S3_ENDPOINT || undefined, // only for S3-compatible test servers
    forcePathStyle: env('S3_FORCE_PATH_STYLE', 'false') === 'true',
    accessKeyId: process.env.S3_ACCESS_KEY_ID || undefined, // falls back to the default AWS credential chain
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || undefined,
    sse: env('S3_SSE', 'AES256') as 'AES256' | 'aws:kms',
  },
  apiPort: Number(env('API_PORT', '4000')),
  webOrigin: env('WEB_ORIGIN', 'http://localhost:5173'),
  /** When set, the API also serves the built web app from this folder (single-service hosting). */
  webDistDir: process.env.WEB_DIST_DIR || undefined,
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
