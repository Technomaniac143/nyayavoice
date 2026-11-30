// Database setup: roles, database, migrations, grants and the seeded officer.
//
// Two roles (SRS-A-002):
//   * owner role: owns the tables and runs migrations;
//   * app role:   the API connects as this role. It has SELECT/INSERT only on audit
//                 tables. UPDATE, DELETE and TRUNCATE are revoked at the database level,
//                 not just left out of application code.
//
// Usage: npm run db:setup              (idempotent)
//        npm run db:setup -- --reset   (Demo Mode only: drop and recreate the database)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import bcrypt from 'bcryptjs';

const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

/** Insert-only tables. UPDATE/DELETE/TRUNCATE are revoked on these (SRS-A-002, SRS 11.3). */
export const APPEND_ONLY_TABLES = [
  'audio_segments',
  'audio_ledger',
  'transcripts',
  'translations',
  'masked_segments',
  'pii_placeholders',
  'fir_versions',
  'fir_fields',
  'section_verifications',
  'corrections',
  'flags',
  'readback_clips',
  'audit_logs',
  'access_logs',
  'pipeline_jobs',
  'llm_requests',
  'agora_events',
  'transport_events',
] as const;

export interface SetupOptions {
  adminUrl: string;
  host: string;
  port: string;
  dbName: string;
  ownerUser: string;
  ownerPassword: string;
  appUser: string;
  appPassword: string;
  officer: { id: string; password: string };
  reset?: boolean;
  log?: (msg: string) => void;
}

const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`Unsafe SQL identifier: ${s}`);
  return `"${s}"`;
};

export async function setupDatabase(o: SetupOptions) {
  const log = o.log ?? console.log;
  const admin = new pg.Client({ connectionString: o.adminUrl });
  await admin.connect();
  try {
    if (o.reset) {
      log(`Dropping database ${o.dbName} (reset requested)`);
      await admin.query(`DROP DATABASE IF EXISTS ${ident(o.dbName)} WITH (FORCE)`);
    }
    for (const [user, password] of [
      [o.ownerUser, o.ownerPassword],
      [o.appUser, o.appPassword],
    ]) {
      const exists = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [user]);
      const verb = exists.rowCount ? 'ALTER' : 'CREATE';
      await admin.query(`${verb} ROLE ${ident(user)} LOGIN PASSWORD ${admin.escapeLiteral(password)}`);
      log(`${verb === 'CREATE' ? 'Created' : 'Updated'} role ${user}`);
    }
    const db = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [o.dbName]);
    if (!db.rowCount) {
      // Managed Postgres (e.g. Render) gives a CREATEROLE user, not a superuser. On PostgreSQL 16+
      // that user can't SET ROLE to a role it created until it grants the role to itself, and
      // CREATE DATABASE ... OWNER needs that. The app role is never granted (SRS-A-002).
      const me = await admin.query<{ rolsuper: boolean }>('SELECT rolsuper FROM pg_roles WHERE rolname = current_user');
      if (!me.rows[0]?.rolsuper) await admin.query(`GRANT ${ident(o.ownerUser)} TO CURRENT_USER`);
      await admin.query(`CREATE DATABASE ${ident(o.dbName)} OWNER ${ident(o.ownerUser)} ENCODING 'UTF8'`);
      log(`Created database ${o.dbName}`);
    }
  } finally {
    await admin.end();
  }

  const ownerUrl = `postgres://${encodeURIComponent(o.ownerUser)}:${encodeURIComponent(o.ownerPassword)}@${o.host}:${o.port}/${o.dbName}`;
  const owner = new pg.Client({ connectionString: ownerUrl });
  await owner.connect();
  try {
    await owner.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT clock_timestamp())`);
    const applied = new Set(
      (await owner.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name),
    );
    const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files) {
      if (applied.has(f)) continue;
      const sql = fs.readFileSync(path.join(migrationsDir, f), 'utf8');
      await owner.query('BEGIN');
      try {
        await owner.query(sql);
        await owner.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f]);
        await owner.query('COMMIT');
        log(`Applied migration ${f}`);
      } catch (e) {
        await owner.query('ROLLBACK');
        throw e;
      }
    }

    // ---- Grants (SRS-A-002) ----
    const app = ident(o.appUser);
    await owner.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${app}`);
    await owner.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC`);
    for (const t of APPEND_ONLY_TABLES) {
      await owner.query(`GRANT SELECT, INSERT ON ${ident(t)} TO ${app}`);
      await owner.query(`REVOKE UPDATE, DELETE, TRUNCATE ON ${ident(t)} FROM ${app}`);
    }
    // Sessions carry mutable status/consent; the trigger in 001 guards identity and the sealed hash.
    await owner.query(`GRANT SELECT, INSERT, UPDATE ON fir_sessions TO ${app}`);
    // Recording state moves through statuses. It is operational, not evidence (the MP3 plus the ledger is).
    await owner.query(`GRANT SELECT, INSERT, UPDATE ON agora_recordings TO ${app}`);
    await owner.query(`GRANT SELECT ON users TO ${app}`);
    await owner.query(`GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO ${app}`);
    log(`Granted insert-only access to ${o.appUser} on ${APPEND_ONLY_TABLES.length} audit tables`);

    // ---- Seeded officer (SRS-O-001) ----
    const hash = await bcrypt.hash(o.officer.password, 10);
    await owner.query(
      `INSERT INTO users (id, role, display_name, password_hash) VALUES ($1, 'officer', $2, $3)
       ON CONFLICT (id) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
      [o.officer.id, `Demo Officer (${o.officer.id})`, hash],
    );
    log(`Seeded officer login "${o.officer.id}"`);
  } finally {
    await owner.end();
  }
}

export function optionsFromEnv(overrides: Partial<SetupOptions> = {}): SetupOptions {
  const req = (n: string, fb?: string) => {
    const v = process.env[n] || fb;
    if (!v) throw new Error(`Missing ${n}. Copy .env.example to .env and fill it in.`);
    return v;
  };
  return {
    adminUrl: req('ADMIN_DATABASE_URL'),
    host: req('DB_HOST', 'localhost'),
    port: req('DB_PORT', '5432'),
    dbName: req('DB_NAME', 'nyayavoice'),
    ownerUser: req('DB_OWNER_USER', 'nyaya_owner'),
    ownerPassword: req('DB_OWNER_PASSWORD'),
    appUser: req('DB_APP_USER', 'nyaya_app'),
    appPassword: req('DB_APP_PASSWORD'),
    officer: { id: req('SEED_OFFICER_ID', 'officer1'), password: req('SEED_OFFICER_PASSWORD', 'demo1234') },
    ...overrides,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const reset = process.argv.includes('--reset');
  if (reset && process.env.DEMO_MODE !== 'true') {
    console.error('Refusing --reset outside Demo Mode: it would drop the evidence database.');
    process.exit(1);
  }
  setupDatabase(optionsFromEnv({ reset }))
    .then(() => console.log('Database ready.'))
    .catch((e) => {
      console.error('Database setup failed:', e.message);
      process.exit(1);
    });
}
