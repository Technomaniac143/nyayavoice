// Short-lived signed links for read-back audio (SRS-A-010: never public URLs; playback goes
// through the backend or short-lived signed URLs). An <audio src> can't send an
// Authorization header, so the link carries an HMAC over the clip id and expiry.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';

const TTL_SECONDS = 15 * 60;

function sig(clipId: string, exp: number) {
  return createHmac('sha256', config.jwtSecret()).update(`tts:${clipId}:${exp}`).digest('base64url');
}

export function signedClipUrl(clipId: string, now = Date.now()) {
  const exp = Math.floor(now / 1000) + TTL_SECONDS;
  return `/api/tts/${clipId}?exp=${exp}&sig=${sig(clipId, exp)}`;
}

export function verifyClipSignature(clipId: string, exp: string | undefined, signature: string | undefined, now = Date.now()) {
  const e = Number(exp);
  if (!signature || !Number.isFinite(e) || e < Math.floor(now / 1000)) return false;
  const a = Buffer.from(sig(clipId, e));
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}
