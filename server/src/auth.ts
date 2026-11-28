import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from './config.ts';
import type { DB } from './db/db.ts';

export type Token =
  | { role: 'officer'; uid: string; name: string; exp: number }
  | { role: 'kiosk'; sid: string; exp: number };

export function hashPassword(pw: string): string {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(pw, salt, 32).toString('hex')}`;
}

export function checkPassword(pw: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  const a = scryptSync(pw, salt, 32);
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

const sign = (body: string) => createHmac('sha256', config.tokenSecret).update(body).digest('base64url');

export function issueToken(t: Token): string {
  const body = Buffer.from(JSON.stringify(t)).toString('base64url');
  return `${body}.${sign(body)}`;
}

export function readToken(raw: string | undefined): Token | null {
  if (!raw) return null;
  const [body, sig] = raw.split('.');
  if (!body || !sig) return null;
  const expected = Buffer.from(sign(body));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const t = JSON.parse(Buffer.from(body, 'base64url').toString()) as Token;
    return t.exp > Date.now() ? t : null;
  } catch {
    return null;
  }
}

function tokenFrom(req: Request): Token | null {
  const h = req.headers.authorization;
  const raw = h?.startsWith('Bearer ') ? h.slice(7) : typeof req.query.token === 'string' ? req.query.token : undefined;
  return readToken(raw);
}

declare global {
  namespace Express {
    interface Request {
      auth?: Token;
    }
  }
}

/** Officer-only routes. Kiosk tokens are rejected (SRS-O-001, SRS-A-004). */
export function requireOfficer(req: Request, res: Response, next: NextFunction) {
  const t = tokenFrom(req);
  if (!t || t.role !== 'officer') return res.status(401).json({ error: 'Officer login required' });
  req.auth = t;
  next();
}

/** Kiosk routes: a kiosk token is bound to exactly one statement. */
export function requireKiosk(req: Request, res: Response, next: NextFunction) {
  const t = tokenFrom(req);
  if (!t || t.role !== 'kiosk' || t.sid !== req.params.id) return res.status(401).json({ error: 'Kiosk session not valid for this statement' });
  req.auth = t;
  next();
}

export function seedOfficers(db: DB) {
  const exists = db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
  if (exists.n > 0) return;
  const ins = db.prepare('INSERT INTO users (id, username, display_name, role, password_hash) VALUES (?, ?, ?, ?, ?)');
  ins.run(randomUUID(), 'officer1', 'SI Priya Raman', 'officer', hashPassword(process.env.OFFICER1_PASSWORD ?? 'demo1234'));
  ins.run(randomUUID(), 'officer2', 'ASI Kiran Rao', 'officer', hashPassword(process.env.OFFICER2_PASSWORD ?? 'demo1234'));
}
