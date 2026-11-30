// Role-based access (SRS-A-004, SRS-N-010). There are two roles:
// - kiosk:   a token scoped to ONE session, issued by POST /api/sessions;
// - officer: issued by POST /api/auth/login (SRS-O-001).
// Every route checks the role, and so does the WebSocket.
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';

export type Principal = { role: 'kiosk'; sid: string } | { role: 'officer'; oid: string };

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      principal?: Principal;
    }
  }
}

export function signToken(p: Principal): string {
  return jwt.sign(p, config.jwtSecret(), { expiresIn: p.role === 'kiosk' ? '2h' : '8h' });
}

export function verifyToken(token: string | undefined | null): Principal | null {
  if (!token) return null;
  try {
    const p = jwt.verify(token, config.jwtSecret()) as Principal & { iat: number };
    if (p.role === 'kiosk' && typeof p.sid === 'string') return { role: 'kiosk', sid: p.sid };
    if (p.role === 'officer' && typeof p.oid === 'string') return { role: 'officer', oid: p.oid };
    return null;
  } catch {
    return null;
  }
}

function bearer(req: Request) {
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7) : null;
}

/** The kiosk token must belong to the :id session in the URL. */
export function requireKioskSession(req: Request, res: Response, next: NextFunction) {
  const p = verifyToken(bearer(req));
  if (!p || p.role !== 'kiosk' || p.sid !== req.params.id) {
    res.status(403).json({ error: 'kiosk token for this session required' });
    return;
  }
  req.principal = p;
  next();
}

export function requireOfficer(req: Request, res: Response, next: NextFunction) {
  const p = verifyToken(bearer(req));
  if (!p || p.role !== 'officer') {
    res.status(401).json({ error: 'officer login required' });
    return;
  }
  req.principal = p;
  next();
}

export function officerId(req: Request): string {
  const p = req.principal;
  if (p?.role !== 'officer') throw new Error('not an officer');
  return p.oid;
}
