/**
 * One-shot Sarvam check, using the app's own speech service (official sarvamai SDK):
 *   text-to-speech (Kannada) -> speech-to-text (verbatim) -> translate to English.
 * Run from server/:  npm run sarvam:check
 * The API key is read from server/.env and is never printed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config.ts';
import { sarvamSpeech } from '../src/services/speech.ts';
import { wavDuration } from '../src/util/wav.ts';

const LANG = process.argv[2] ?? 'kn-IN';
const SENTENCE = process.argv[3] ?? 'ನಾನು ಮಾರುಕಟ್ಟೆಯಲ್ಲಿ ತರಕಾರಿ ಖರೀದಿಸುತ್ತಿದ್ದೆ. ಯಾರೋ ನನ್ನ ಚೀಲದಿಂದ ಪರ್ಸ್ ತೆಗೆದುಕೊಂಡರು.';

if (!config.sarvamKey) {
  console.error('SARVAM_API_KEY is empty. Add it to server/.env and run again.');
  process.exit(1);
}

const out = path.join(config.dataDir, 'sarvam-check.wav');

console.log(`1) Text-to-speech (${config.sarvamTtsModel}, ${LANG})`);
const audio = await sarvamSpeech.tts(SENTENCE, LANG);
if (!audio) throw new Error('No audio returned');
fs.mkdirSync(config.dataDir, { recursive: true });
fs.writeFileSync(out, audio);
const seconds = wavDuration(audio);
console.log(`   OK: ${seconds.toFixed(1)} s of audio saved to ${out}`);

console.log(`2) Speech-to-text (${config.sarvamSttModel}, verbatim)`);
const stt = await sarvamSpeech.transcribe({ language: LANG, questionKey: 'what', kind: 'original', wav: audio, durationSec: seconds, clientTranscript: null });
console.log(`   Sent:  ${SENTENCE}`);
console.log(`   Heard: ${stt.text}`);
console.log(`   Segments with timestamps: ${stt.segments.length} ${stt.segments.map((s) => `[${s.start}-${s.end}s]`).join(' ')}`);

console.log(`3) Translate to English (${config.sarvamTranslateModel})`);
console.log(`   ${await sarvamSpeech.translate(stt.text, LANG, 'en-IN')}`);

console.log('\nAll three Sarvam calls worked.');
