/** The nine supported languages. Codes are Sarvam's BCP-47 codes (Odia is od-IN). */
export interface Language {
  code: string;
  english: string;
  native: string;
  browserCode: string; // Web Speech API code
}

export const LANGUAGES: Language[] = [
  { code: 'ta-IN', english: 'Tamil', native: 'தமிழ்', browserCode: 'ta-IN' },
  { code: 'hi-IN', english: 'Hindi', native: 'हिन्दी', browserCode: 'hi-IN' },
  { code: 'te-IN', english: 'Telugu', native: 'తెలుగు', browserCode: 'te-IN' },
  { code: 'bn-IN', english: 'Bengali', native: 'বাংলা', browserCode: 'bn-IN' },
  { code: 'od-IN', english: 'Odia', native: 'ଓଡ଼ିଆ', browserCode: 'or-IN' },
  { code: 'mr-IN', english: 'Marathi', native: 'मराठी', browserCode: 'mr-IN' },
  { code: 'kn-IN', english: 'Kannada', native: 'ಕನ್ನಡ', browserCode: 'kn-IN' },
  { code: 'en-IN', english: 'English', native: 'English', browserCode: 'en-IN' },
  { code: 'ml-IN', english: 'Malayalam', native: 'മലയാളം', browserCode: 'ml-IN' },
];

export function getLanguage(code: string): Language | undefined {
  return LANGUAGES.find((l) => l.code === code);
}
