/**
 * Demo Mode content. The three seeded cases from the PRD (Hindi, Tamil, Odia), plus a Kannada
 * script (the first real language) and an English script used for the other languages.
 * Mock speech-to-text returns these answers; mock translation returns the English lines.
 * NOTE: native speakers should review the non-English text before any public demo.
 */
import type { Flag, LegalSuggestion, QuestionKey } from '../types.ts';

export interface Line {
  text: string;
  en: string;
}

export interface SectionOverride {
  value: string;
  value_original_language: string;
  original_language_quote: string;
}

export interface DemoScript {
  id: string;
  language: string;
  title: string;
  seeded: boolean; // shown as a pending case on the officer dashboard
  phone?: string;
  idNumber?: string;
  answers: Partial<Record<Exclude<QuestionKey, 'free'>, Line>>;
  correction: Line;
  /** Draft wording the mock "writer" produces instead of the faithful default (to demo flags). */
  structureOverrides?: Record<string, SectionOverride>;
  correctionOverrides?: Record<string, SectionOverride>;
  flags: Flag[];
  suggestions: LegalSuggestion[];
}

const hindi: DemoScript = {
  id: 'demo-hindi-wages',
  language: 'hi-IN',
  title: 'Hindi-speaking migrant construction worker in Chennai: unpaid wages, phone taken',
  seeded: true,
  phone: '9876543210',
  idNumber: '1234 5678 9012',
  answers: {
    what: {
      text: 'मैं चेन्नई में एक इमारत पर मज़दूरी करता हूँ। ठेकेदार ने मुझे तीन महीने की मज़दूरी नहीं दी। जब मैंने पैसे माँगे तो उसने मेरा फ़ोन ले लिया।',
      en: 'I work as a labourer on a building in Chennai. The contractor did not pay me three months of wages. When I asked for the money, he took my phone.',
    },
    when: { text: 'पिछले सोमवार, शाम को लगभग सात बजे।', en: 'Last Monday, around seven in the evening.' },
    where: { text: 'वेलाचेरी में निर्माण स्थल के ऑफ़िस के बाहर।', en: 'Outside the construction site office in Velachery.' },
    who: { text: 'ठेकेदार रमेश। उसका पूरा नाम मुझे नहीं पता।', en: 'The contractor, Ramesh. I do not know his full name.' },
    harm: {
      text: 'मुझे चोट नहीं लगी। मेरा फ़ोन ले लिया गया और मेरी मज़दूरी के लगभग बीस हज़ार रुपये बाकी हैं।',
      en: 'I was not hurt. My phone was taken and about twenty thousand rupees of my wages are still owed.',
    },
    witnesses: { text: 'मेरा साथी मज़दूर सुरेश वहाँ था।', en: 'My fellow worker Suresh was there.' },
  },
  correction: { text: 'उसने ज़बरदस्ती नहीं की। उसने बस मेरा फ़ोन ले लिया।', en: 'He did not use force. He just took my phone.' },
  structureOverrides: {
    // Deliberate assumption by the "writer" so the independent checker can catch it.
    description: {
      value:
        'The contractor did not pay the complainant three months of wages and forcibly snatched his phone when he asked for the money.',
      value_original_language: 'ठेकेदार ने तीन महीने की मज़दूरी नहीं दी और पैसे माँगने पर ज़बरदस्ती फ़ोन छीन लिया।',
      original_language_quote: 'जब मैंने पैसे माँगे तो उसने मेरा फ़ोन ले लिया।',
    },
  },
  correctionOverrides: {
    description: {
      value:
        'The complainant works as a labourer on a building in Chennai. The contractor did not pay him three months of wages. When he asked for the money, the contractor took his phone. The complainant says no force was used.',
      value_original_language:
        'मैं चेन्नई में एक इमारत पर मज़दूरी करता हूँ। ठेकेदार ने मुझे तीन महीने की मज़दूरी नहीं दी। जब मैंने पैसे माँगे तो उसने मेरा फ़ोन ले लिया। उसने ज़बरदस्ती नहीं की।',
      original_language_quote: 'उसने ज़बरदस्ती नहीं की।',
    },
  },
  flags: [
    {
      type: 'ASSUMPTION',
      field: 'description',
      explanation:
        'The draft says the phone was "forcibly snatched". The complainant said the contractor "took" his phone (ले लिया) and did not mention force.',
      quote: 'उसने मेरा फ़ोन ले लिया',
    },
  ],
  suggestions: [
    { section: 'BNS 303', title: 'Theft', reason: 'Complainant says the contractor took his phone.' },
    {
      section: 'BNS 316',
      title: 'Criminal breach of trust',
      reason: 'Complainant says three months of wages were not paid. Officer to consider whether this is a labour or civil matter.',
    },
  ],
};

const tamil: DemoScript = {
  id: 'demo-tamil-chain',
  language: 'ta-IN',
  title: 'Elderly Tamil woman: chain snatched near a bus stop',
  seeded: true,
  phone: '9444012345',
  idNumber: '5678 1234 4321',
  answers: {
    what: {
      text: 'நான் காலையில் பேருந்து நிறுத்தத்தில் காத்திருந்தேன். ஒருவன் பைக்கில் வந்து என் கழுத்தில் இருந்த தங்கச் சங்கிலியை பறித்துச் சென்றான்.',
      en: 'I was waiting at the bus stop in the morning. A man came on a bike, pulled the gold chain from my neck and left.',
    },
    when: { text: 'நேற்று மாலை ஆறு மணி இருக்கும்.', en: 'It was yesterday, around six in the evening.' },
    where: { text: 'மயிலாப்பூர் பேருந்து நிறுத்தம் அருகே.', en: 'Near the Mylapore bus stop.' },
    who: { text: 'எனக்கு அவனைத் தெரியாது. அவன் ஹெல்மெட் அணிந்திருந்தான்.', en: 'I do not know him. He was wearing a helmet.' },
    harm: {
      text: 'என் கழுத்தில் சிறிய கீறல். இரண்டு பவுன் தங்கச் சங்கிலி போய்விட்டது.',
      en: 'A small scratch on my neck. A two-sovereign gold chain is gone.',
    },
    witnesses: { text: 'ஒரு பூ விற்கும் பெண் பார்த்தாள். அவள் பெயர் தெரியாது.', en: 'A woman selling flowers saw it. I do not know her name.' },
  },
  correction: { text: 'அது நேற்று காலை சுமார் பத்து மணி.', en: 'It was yesterday morning, around ten o’clock.' },
  flags: [
    {
      type: 'INCONSISTENCY',
      field: 'incident_date_time',
      explanation:
        'Two different times: the complainant says she was waiting "in the morning", and later says it was "around six in the evening".',
      quote: 'நான் காலையில் பேருந்து நிறுத்தத்தில் காத்திருந்தேன். / நேற்று மாலை ஆறு மணி இருக்கும்.',
    },
  ],
  suggestions: [
    { section: 'BNS 304', title: 'Snatching', reason: 'Complainant says a man on a bike pulled the gold chain from her neck.' },
  ],
};

const odia: DemoScript = {
  id: 'demo-odia-documents',
  language: 'od-IN',
  title: 'Odia-speaking domestic worker: employer withheld her ID documents',
  seeded: true,
  phone: '9437098765',
  idNumber: '8765 4321 1122',
  answers: {
    what: {
      text: 'ମୁଁ ଗୋଟିଏ ଘରେ କାମ କରେ। ମୋ ମାଲିକ ମୋର ଆଧାର କାର୍ଡ ଓ ଅନ୍ୟ କାଗଜପତ୍ର ରଖିଦେଇଛନ୍ତି, ଫେରାଇ ଦେଉନାହାନ୍ତି।',
      en: 'I work in a house. My employer has kept my Aadhaar card and other documents and is not returning them.',
    },
    who: { text: 'ମୋ ମାଲିକ, ଶ୍ରୀମତୀ ଶର୍ମା।', en: 'My employer, Mrs. Sharma.' },
    harm: { text: 'ମୋତେ ମାଡ଼ ମାରିନାହାନ୍ତି। ମୋ କାଗଜପତ୍ର ତାଙ୍କ ପାଖରେ ଅଛି।', en: 'She has not beaten me. My documents are with her.' },
  },
  correction: { text: 'ଗତ ମାସରୁ ସେ ମୋ କାଗଜପତ୍ର ରଖିଛନ୍ତି।', en: 'She has kept my documents since last month.' },
  flags: [], // MISSING flags (time, place) are produced by the checker itself
  suggestions: [
    {
      section: 'BNS 316',
      title: 'Criminal breach of trust',
      reason: 'Complainant says her employer is keeping her Aadhaar card and documents and will not return them.',
    },
  ],
};

const kannada: DemoScript = {
  id: 'demo-kannada-purse',
  language: 'kn-IN',
  title: 'Kannada speaker: purse taken at a market',
  seeded: false,
  answers: {
    what: {
      text: 'ನಾನು ಮಾರುಕಟ್ಟೆಯಲ್ಲಿ ತರಕಾರಿ ಖರೀದಿಸುತ್ತಿದ್ದೆ. ಯಾರೋ ನನ್ನ ಚೀಲದಿಂದ ಪರ್ಸ್ ತೆಗೆದುಕೊಂಡರು.',
      en: 'I was buying vegetables at the market. Someone took my purse from my bag.',
    },
    when: { text: 'ಇಂದು ಬೆಳಿಗ್ಗೆ ಸುಮಾರು ಹತ್ತು ಗಂಟೆಗೆ.', en: 'Today, around ten in the morning.' },
    where: { text: 'ಕೆ.ಆರ್. ಮಾರುಕಟ್ಟೆ, ಬೆಂಗಳೂರು.', en: 'K.R. Market, Bengaluru.' },
    who: { text: 'ನನಗೆ ಗೊತ್ತಿಲ್ಲ. ನನ್ನ ಹಿಂದೆ ಒಬ್ಬ ಯುವಕ ನಿಂತಿದ್ದ.', en: 'I do not know. A young man was standing behind me.' },
    harm: {
      text: 'ನನಗೆ ಗಾಯವಾಗಿಲ್ಲ. ಪರ್ಸ್‌ನಲ್ಲಿ ಎರಡು ಸಾವಿರ ರೂಪಾಯಿ ಮತ್ತು ನನ್ನ ಬಸ್ ಪಾಸ್ ಇತ್ತು.',
      en: 'I was not hurt. The purse had two thousand rupees and my bus pass.',
    },
    witnesses: { text: 'ತರಕಾರಿ ಅಂಗಡಿಯವರು ಇದ್ದರು.', en: 'The vegetable shopkeeper was there.' },
  },
  correction: { text: 'ಸಮಯ ಸುಮಾರು ಹನ್ನೊಂದು ಗಂಟೆ.', en: 'The time was around eleven o’clock.' },
  flags: [
    {
      type: 'ALLEGATION_VS_FACT',
      field: 'accused',
      explanation:
        'Stated as directly witnessed: a young man was standing behind her. She did not say she saw him take the purse, so he should not be recorded as the person who took it.',
      quote: 'ನನ್ನ ಹಿಂದೆ ಒಬ್ಬ ಯುವಕ ನಿಂತಿದ್ದ.',
    },
  ],
  suggestions: [{ section: 'BNS 303', title: 'Theft', reason: 'Complainant says someone took her purse from her bag.' }],
};

const english: DemoScript = {
  id: 'demo-english-bicycle',
  language: 'en-IN',
  title: 'English speaker: bicycle taken outside a shop',
  seeded: false,
  answers: {
    what: { text: 'I parked my bicycle outside the medical shop. When I came out, it was gone.', en: 'I parked my bicycle outside the medical shop. When I came out, it was gone.' },
    when: { text: 'Yesterday, around seven in the morning.', en: 'Yesterday, around seven in the morning.' },
    where: { text: 'Outside the medical shop near the railway station.', en: 'Outside the medical shop near the railway station.' },
    who: { text: 'I did not see who took it.', en: 'I did not see who took it.' },
    harm: { text: 'Nobody was hurt. My black bicycle was taken.', en: 'Nobody was hurt. My black bicycle was taken.' },
    witnesses: { text: 'The shop owner may have seen something.', en: 'The shop owner may have seen something.' },
  },
  correction: { text: 'It was around eight in the morning, not seven.', en: 'It was around eight in the morning, not seven.' },
  flags: [],
  suggestions: [{ section: 'BNS 303', title: 'Theft', reason: 'Complainant says the bicycle was gone when they came out.' }],
};

export const DEMO_SCRIPTS: DemoScript[] = [hindi, tamil, odia, kannada, english];

/** Script used by mock speech-to-text for a language (English script for languages without one). */
export function scriptForLanguage(language: string): DemoScript {
  return DEMO_SCRIPTS.find((s) => s.language === language) ?? english;
}

/** Find the script a transcript came from (used by the mock LLM). */
export function scriptForText(text: string): DemoScript | undefined {
  return DEMO_SCRIPTS.find((s) =>
    Object.values(s.answers).some((a) => a && text.includes(a.text)) || text.includes(s.correction.text),
  );
}

export function demoTranslate(text: string): string | undefined {
  const lines = DEMO_SCRIPTS.flatMap((s) => [...Object.values(s.answers), s.correction]).filter(Boolean) as Line[];
  const exact = lines.find((l) => l.text === text.trim());
  if (exact) return exact.en;
  // Free telling: the transcript is several answers joined together.
  const parts = lines.filter((l) => text.includes(l.text));
  return parts.length ? parts.map((l) => l.en).join(' ') : undefined;
}
