/** Minimal PCM WAV helpers (16-bit, mono). Used to split audio into chunks for speech-to-text. */

export interface WavInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  dataOffset: number;
  dataLength: number;
}

export function parseWav(buf: Buffer): WavInfo {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Not a WAV file');
  }
  let offset = 12;
  let fmt: Omit<WavInfo, 'dataOffset' | 'dataLength'> | null = null;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === 'fmt ') {
      fmt = {
        channels: buf.readUInt16LE(offset + 10),
        sampleRate: buf.readUInt32LE(offset + 12),
        bitsPerSample: buf.readUInt16LE(offset + 22),
      };
    } else if (id === 'data') {
      if (!fmt) throw new Error('WAV data before fmt');
      return { ...fmt, dataOffset: offset + 8, dataLength: Math.min(size, buf.length - offset - 8) };
    }
    offset += 8 + size + (size % 2);
  }
  throw new Error('WAV has no data chunk');
}

export function wavDuration(buf: Buffer): number {
  const w = parseWav(buf);
  return w.dataLength / (w.sampleRate * w.channels * (w.bitsPerSample / 8));
}

export function buildWav(pcm: Buffer, sampleRate: number, channels = 1, bitsPerSample = 16): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(channels * (bitsPerSample / 8), 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Split a WAV into chunks of at most `maxSec` seconds. Returns each chunk with its start offset. */
export function splitWav(buf: Buffer, maxSec: number): { offsetSec: number; wav: Buffer }[] {
  const w = parseWav(buf);
  const frame = w.channels * (w.bitsPerSample / 8);
  const chunkBytes = Math.floor(maxSec * w.sampleRate) * frame;
  const out: { offsetSec: number; wav: Buffer }[] = [];
  for (let pos = 0; pos < w.dataLength; pos += chunkBytes) {
    const pcm = buf.subarray(w.dataOffset + pos, w.dataOffset + Math.min(pos + chunkBytes, w.dataLength));
    out.push({ offsetSec: pos / frame / w.sampleRate, wav: buildWav(Buffer.from(pcm), w.sampleRate, w.channels, w.bitsPerSample) });
  }
  return out;
}

/** Quiet placeholder audio for seeded demo cases (a soft tone at each sentence start). */
export function placeholderWav(durationSec: number, markers: number[] = [], sampleRate = 16000): Buffer {
  const n = Math.max(1, Math.round(durationSec * sampleRate));
  const pcm = Buffer.alloc(n * 2);
  for (const m of markers) {
    const start = Math.round(m * sampleRate);
    for (let i = 0; i < sampleRate * 0.15 && start + i < n; i++) {
      const v = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 2000 * (1 - i / (sampleRate * 0.15));
      pcm.writeInt16LE(Math.round(v), (start + i) * 2);
    }
  }
  return buildWav(pcm, sampleRate);
}
