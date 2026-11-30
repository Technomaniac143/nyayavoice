// Generates PLACEHOLDER audio for the seed cases: short, quiet tone patterns, unique per
// segment, so each has its own hash. They are not speech. To demo with real voices, put
// recordings with the same file names in seed/audio/ (16-bit PCM WAV) and re-run the seed.
// Existing files are never overwritten.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { loadDemoCases, seedAudioDir, seedAudioFile } from '../src/demo/cases.js';

const RATE = 16000;

function wav(seed: string, ms: number): Buffer {
  const n = Math.round((Math.min(ms, 4000) / 1000) * RATE);
  const h = createHash('sha256').update(seed).digest();
  const f1 = 180 + (h[0] % 120);
  const f2 = 240 + (h[1] % 160);
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const syll = 0.5 + 0.5 * Math.sin(2 * Math.PI * (3 + (h[2] % 3)) * t); // speech-like rhythm
    const env = Math.min(1, t * 8, (n / RATE - t) * 8);
    const s = env * syll * (0.5 * Math.sin(2 * Math.PI * f1 * t) + 0.3 * Math.sin(2 * Math.PI * f2 * t));
    data.writeInt16LE(Math.round(s * 0.25 * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

export function generateSeedAudio(log = console.log) {
  fs.mkdirSync(seedAudioDir, { recursive: true });
  let made = 0;
  for (const c of loadDemoCases()) {
    const items: [string, number][] = [
      ...c.segments.map((s) => [s.question, s.duration_ms] as [string, number]),
      ...Object.entries(c.corrections).map(([sec, s]) => [`correction__${sec}`, s!.duration_ms] as [string, number]),
    ];
    for (const [key, ms] of items) {
      const file = seedAudioFile(c.id, key);
      if (fs.existsSync(file)) continue;
      fs.writeFileSync(file, wav(`${c.id}/${key}`, ms), { flag: 'wx' });
      made++;
    }
  }
  log(`Seed audio: ${made} placeholder file(s) generated in ${seedAudioDir}`);
}
