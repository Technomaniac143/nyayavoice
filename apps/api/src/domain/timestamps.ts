// Points each FIR field at the moment in the audio where its quote was spoken (SRS-L-003
// audio_timestamp, SRS-O-005). It uses the speech-to-text timings. Without timings, the
// per-answer segment itself is the coarse offset, so "00:00" (core technique 8).
import type { Timing } from '../services/speech/SpeechService.js';

export function mmss(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Find where `quote` starts in `transcript`, then which timed stretch covers that character
 * offset. Timing texts are laid end to end, a space apart, which matches how the provider
 * joins them. If the quote can't be located exactly, the stretch sharing its first word is
 * used, else 00:00.
 */
export function timestampFor(transcript: string, timings: Timing[] | null | undefined, quote: string): string {
  if (!timings?.length || !quote.trim()) return '00:00';
  const norm = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim();
  const t = norm(transcript);
  const q = norm(quote);
  const at = t.indexOf(q);
  if (at >= 0) {
    let cursor = 0;
    for (const seg of timings) {
      const piece = norm(seg.text);
      const idx = t.indexOf(piece, cursor);
      const start = idx >= 0 ? idx : cursor;
      const end = start + piece.length;
      if (at < end) return mmss(seg.start);
      cursor = end;
    }
  }
  const first = q.split(' ')[0];
  const hit = timings.find((s) => norm(s.text).includes(first));
  return mmss(hit?.start ?? 0);
}
