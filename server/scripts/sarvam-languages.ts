/**
 * Coverage check for all nine languages: Sarvam TTS -> STT (verbatim) -> translate, using each
 * language's kiosk greeting. Run from server/: npm run sarvam:languages
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config.ts';
import { LANGUAGES } from '../src/languages.ts';
import { sarvamSpeech } from '../src/services/speech.ts';
import { normalise } from '../src/services/grounding.ts';
import { wavDuration } from '../src/util/wav.ts';

// The question "What happened?" in each language (same text as client/src/i18n.ts).
const PROMPT: Record<string, string> = {
  'ta-IN': 'நான் பேருந்து நிறுத்தத்தில் காத்திருந்தேன். ஒருவன் என் சங்கிலியை பறித்துச் சென்றான்.',
  'hi-IN': 'ठेकेदार ने मुझे तीन महीने की मज़दूरी नहीं दी। उसने मेरा फ़ोन ले लिया।',
  'te-IN': 'నేను బస్టాండ్ దగ్గర ఉన్నాను. ఎవరో నా ఫోన్ తీసుకెళ్లారు.',
  'bn-IN': 'আমি বাজারে ছিলাম। কেউ আমার ব্যাগ থেকে টাকা নিয়ে গেছে।',
  'od-IN': 'ମୋ ମାଲିକ ମୋର ଆଧାର କାର୍ଡ ରଖିଦେଇଛନ୍ତି। ଫେରାଇ ଦେଉନାହାନ୍ତି।',
  'mr-IN': 'मी बाजारात होतो. कोणीतरी माझा मोबाईल घेऊन गेला.',
  'kn-IN': 'ನಾನು ಮಾರುಕಟ್ಟೆಯಲ್ಲಿ ಇದ್ದೆ. ಯಾರೋ ನನ್ನ ಪರ್ಸ್ ತೆಗೆದುಕೊಂಡರು.',
  'en-IN': 'I was at the bus stop. Someone took my phone.',
  'ml-IN': 'ഞാൻ ബസ് സ്റ്റോപ്പിൽ നിൽക്കുകയായിരുന്നു. ആരോ എന്റെ ഫോൺ എടുത്തുകൊണ്ടുപോയി.',
};

if (!config.sarvamKey) {
  console.error('SARVAM_API_KEY is empty. Add it to server/.env and run again.');
  process.exit(1);
}

const dir = path.join(config.dataDir, 'language-check');
fs.mkdirSync(dir, { recursive: true });

/** Share of words in `sent` that came back unchanged (punctuation ignored). */
function wordMatch(sent: string, heard: string): number {
  const a = normalise(sent).split(' ');
  const b = new Set(normalise(heard).split(' '));
  return a.filter((w) => b.has(w)).length / a.length;
}

const rows: string[][] = [];
let failed = 0;
for (const lang of LANGUAGES) {
  const text = PROMPT[lang.code];
  const row = [lang.english];
  try {
    const audio = await sarvamSpeech.tts(text, lang.code);
    if (!audio) throw new Error('no audio');
    fs.writeFileSync(path.join(dir, `${lang.code}.wav`), audio);
    const sec = wavDuration(audio);
    row.push(`ok ${sec.toFixed(1)}s`);
    const stt = await sarvamSpeech.transcribe({ language: lang.code, questionKey: 'what', kind: 'original', wav: audio, durationSec: sec, clientTranscript: null });
    row.push(`${Math.round(wordMatch(text, stt.text) * 100)}% words`);
    row.push(await sarvamSpeech.translate(stt.text, lang.code, 'en-IN') ?? '');
  } catch (err) {
    failed += 1;
    row.push(`FAILED: ${(err as Error).message.slice(0, 160)}`);
  }
  rows.push(row);
  console.log(row.join(' | '));
}
console.log(`\n${LANGUAGES.length - failed}/${LANGUAGES.length} languages worked. Audio saved in ${dir}`);
process.exit(failed ? 1 : 0);
