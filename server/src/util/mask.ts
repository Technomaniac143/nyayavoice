/** Mask all but the last `keep` digits/characters, e.g. 9876543210 -> ******3210. */
export function maskIdentifier(value: string | null | undefined, keep = 4): string | null {
  if (!value) return null;
  const chars = [...value];
  const total = chars.filter((c) => /[0-9A-Za-z]/.test(c)).length;
  let seen = 0;
  return chars
    .map((c) => {
      if (!/[0-9A-Za-z]/.test(c)) return c;
      seen += 1;
      return seen > total - keep ? c : '•';
    })
    .join('');
}

export function toMmSs(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
