// Abuse and cost limits for a public deployment. The provider keys never leave the server
// (SRS-A-005). These limits stop strangers with the link from spending them.
// Every limit is tunable by environment variable, and 0 turns it off.
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type pg from 'pg';

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 ? v : fallback;
}

export const limits = {
  /** New kiosk sessions per client IP per hour. Only when a paid service (Sarvam, Gemini) is on. */
  sessionsPerIpPerHour: num('LIMIT_SESSIONS_PER_IP_HOUR', 10),
  /** New kiosk sessions per UTC day, across everyone. Only when a paid service is on. Counted in the DB, so restarts don't reset it. */
  sessionsPerDay: num('LIMIT_SESSIONS_PER_DAY', 60),
  /** Audio segments (answers plus corrections) per session. */
  segmentsPerSession: num('LIMIT_SEGMENTS_PER_SESSION', 20),
  /** Largest accepted audio segment. */
  uploadMb: num('LIMIT_UPLOAD_MB', 10),
  /** Officer login attempts per client IP per 15 minutes. */
  loginsPerIpPer15Min: num('LIMIT_LOGINS_PER_IP_15MIN', 10),
  /** All API requests per client IP per minute. */
  apiPerIpPerMinute: num('LIMIT_API_PER_IP_MINUTE', 300),
};

function tooMany(res: Response, limit: string, retryAfterS?: number) {
  if (retryAfterS) res.setHeader('Retry-After', String(retryAfterS));
  res.status(429).json({ error: 'rate_limited', limit, retry_after_s: retryAfterS ?? null });
}

const PRIVATE = /^(10\.|127\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|169\.254\.|::1$|f[cd][0-9a-f]{2}:|fe80:|::ffff:(10|127|192\.168)\.)/i;

/** Logs once, without any IP address, how the client IP is derived, so TRUST_PROXY can be checked. */
export const clientIpCheck: RequestHandler = (() => {
  let done = false;
  return (req, _res, next) => {
    // The host's own health checks arrive without X-Forwarded-For, so wait for a forwarded request.
    if (!done && req.path.startsWith('/api/') && req.headers['x-forwarded-for']) {
      done = true;
      const chain = String(req.headers['x-forwarded-for'] ?? '').split(',').filter((s) => s.trim()).length;
      const ip = req.ip ?? '';
      console.log(
        `[limits] client IP check: X-Forwarded-For has ${chain} entr${chain === 1 ? 'y' : 'ies'}, trust proxy = ${String(req.app.get('trust proxy'))}, ` +
          `the IP used for limits looks ${PRIVATE.test(ip) ? 'PRIVATE (a proxy: raise TRUST_PROXY)' : 'public'}`,
      );
    }
    next();
  };
})();

/** Fixed-window limit per client IP, kept in memory (one instance). max 0 = off. */
export function perIpLimit(name: string, max: number, windowMs: number): RequestHandler {
  const hits = new Map<string, { n: number; reset: number }>();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, windowMs).unref();
  return (req: Request, res: Response, next: NextFunction) => {
    if (!max) return next();
    const key = req.ip ?? 'unknown';
    const now = Date.now();
    let h = hits.get(key);
    if (!h || h.reset <= now) hits.set(key, (h = { n: 0, reset: now + windowMs }));
    if (++h.n > max) return tooMany(res, name, Math.ceil((h.reset - now) / 1000));
    next();
  };
}

/** Caps new sessions per UTC day across all clients. */
export function dailySessionCap(db: pg.Pool, max: number): RequestHandler {
  return async (_req, res, next) => {
    if (!max) return next();
    const r = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM fir_sessions WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`);
    if (r.rows[0].n >= max) {
      const now = new Date();
      const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
      console.warn(`[limits] daily session cap of ${max} reached`);
      return tooMany(res, 'sessions_per_day', Math.ceil((midnight - now.getTime()) / 1000));
    }
    next();
  };
}

/** Basic browser hardening for every response. The microphone is allowed for this origin only. */
export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=(), payment=()');
  next();
};

/** TRUST_PROXY: how many proxy hops sit in front of the API (nginx in Docker = 1). Unset = none. */
export function trustProxySetting(): number | boolean {
  const raw = process.env.TRUST_PROXY?.trim();
  if (!raw) return false;
  if (raw === 'true') return true;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : false;
}
