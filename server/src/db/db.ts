import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const APPEND_ONLY_TABLES = [
  'status_events',
  'consents',
  'recordings',
  'transcripts',
  'translations',
  'fir_versions',
  'corrections',
  'flags',
  'officer_edits',
  'legal_suggestions',
  'approvals',
  'access_log',
];

export type DB = DatabaseSync;

export function openDb(file: string): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(fs.readFileSync(path.join(import.meta.dirname, 'schema.sql'), 'utf8'));
  for (const t of APPEND_ONLY_TABLES) {
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS ${t}_no_update BEFORE UPDATE ON ${t}
      BEGIN SELECT RAISE(ABORT, '${t} is append-only'); END;
      CREATE TRIGGER IF NOT EXISTS ${t}_no_delete BEFORE DELETE ON ${t}
      BEGIN SELECT RAISE(ABORT, '${t} is append-only'); END;`);
  }
  // Statements may change status, but never be deleted or have their identity rewritten.
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS statements_no_delete BEFORE DELETE ON statements
    BEGIN SELECT RAISE(ABORT, 'statements cannot be deleted'); END;
    CREATE TRIGGER IF NOT EXISTS statements_immutable_cols BEFORE UPDATE ON statements
    WHEN NEW.id IS NOT OLD.id OR NEW.reference IS NOT OLD.reference OR NEW.language IS NOT OLD.language
      OR NEW.created_at IS NOT OLD.created_at
    BEGIN SELECT RAISE(ABORT, 'only status may change on statements'); END;`);
  return db;
}

export const now = () => new Date().toISOString();
