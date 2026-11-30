// Complainant-facing strings. Every one is also spoken aloud (SRS-C-011).
// en, hi, ta and or are drafted for the seed languages and NEED NATIVE-SPEAKER REVIEW before
// real use. te, bn, mr, kn and ml fall back to English, with a visible marker, until Phase 6
// (SRS-N-003).
import type { LanguageCode } from '@nyaya/shared';

export interface KioskStrings {
  chooseLanguage: string;
  consent: string;
  agree: string;
  decline: string;
  declined: string;
  q_what: string;
  q_when: string;
  q_where: string;
  q_who: string;
  q_harm: string;
  q_witnesses: string;
  q_free_story: string;
  tapMic: string;
  done: string;
  skip: string;
  tellFreely: string;
  recording: string;
  saving: string;
  preparing: string;
  processing: string;
  readbackIntro: string;
  correct: string;
  change: string;
  correctionPrompt: string;
  confirmation: string;
  yourReference: string;
  finish: string;
  micDenied: string;
  retry: string;
  networkDrop: string;
  processingError: string;
  busy: string;
  replay: string;
  back: string;
}

const en: KioskStrings = {
  chooseLanguage: 'Choose your language',
  consent: 'Your voice will be recorded to make sure your complaint is written exactly as you say it.',
  agree: 'I agree',
  decline: 'No',
  declined: 'Without your permission we cannot record. Please speak to the officer.',
  q_what: 'What happened? Please tell us in your own words.',
  q_when: 'When did it happen?',
  q_where: 'Where did it happen?',
  q_who: 'Who was involved?',
  q_harm: 'Was anyone hurt, or was anything taken?',
  q_witnesses: 'Were there any witnesses?',
  q_free_story: 'Tell us everything that happened, in your own words.',
  tapMic: 'Tap the microphone and speak. Tap Done when you finish.',
  done: 'Done',
  skip: 'Skip',
  tellFreely: 'Tell my story freely',
  recording: 'Listening…',
  saving: 'Saving…',
  preparing: 'Getting ready… please wait a moment.',
  processing: 'Please wait, we are writing down your complaint.',
  readbackIntro: 'We will now read your complaint back to you. Tell us if each part is correct.',
  correct: 'Correct',
  change: 'Change this',
  correctionPrompt: 'Please say the correct information for this part.',
  confirmation: 'Your statement has been sent to an officer for review.',
  yourReference: 'Your reference number is',
  finish: 'Finish',
  micDenied: 'We cannot hear you. Please allow the microphone and try again.',
  retry: 'Try again',
  networkDrop: 'The connection was lost. Your recording is safe. Please try again.',
  processingError: 'Sorry, something went wrong. Your recording is safe. Please tell the officer.',
  busy: 'This service is not available right now. Please try again later, or ask the officer for help.',
  replay: 'Listen again',
  back: 'Back',
};

const hi: KioskStrings = {
  chooseLanguage: 'अपनी भाषा चुनें',
  consent: 'आपकी आवाज़ रिकॉर्ड की जाएगी, ताकि आपकी शिकायत ठीक वैसे ही लिखी जाए जैसे आप कहते हैं।',
  agree: 'मैं सहमत हूँ',
  decline: 'नहीं',
  declined: 'आपकी अनुमति के बिना हम रिकॉर्ड नहीं कर सकते। कृपया अधिकारी से बात करें।',
  q_what: 'क्या हुआ? कृपया अपने शब्दों में बताइए।',
  q_when: 'यह कब हुआ?',
  q_where: 'यह कहाँ हुआ?',
  q_who: 'इसमें कौन शामिल था?',
  q_harm: 'क्या किसी को चोट लगी, या कुछ लिया गया?',
  q_witnesses: 'क्या कोई गवाह था?',
  q_free_story: 'जो कुछ हुआ, सब अपने शब्दों में बताइए।',
  tapMic: 'माइक्रोफ़ोन दबाइए और बोलिए। बात पूरी होने पर "हो गया" दबाइए।',
  done: 'हो गया',
  skip: 'छोड़ें',
  tellFreely: 'अपनी बात खुलकर बताएँ',
  recording: 'सुन रहे हैं…',
  saving: 'सहेज रहे हैं…',
  preparing: 'तैयारी हो रही है… कृपया एक क्षण रुकें।',
  processing: 'कृपया प्रतीक्षा करें, हम आपकी शिकायत लिख रहे हैं।',
  readbackIntro: 'अब हम आपकी शिकायत आपको पढ़कर सुनाएँगे। हर हिस्से के बाद बताइए कि वह सही है या नहीं।',
  correct: 'सही है',
  change: 'इसे बदलें',
  correctionPrompt: 'कृपया इस हिस्से की सही जानकारी बोलिए।',
  confirmation: 'आपका बयान समीक्षा के लिए अधिकारी को भेज दिया गया है।',
  yourReference: 'आपकी संदर्भ संख्या है',
  finish: 'समाप्त',
  micDenied: 'हमें आपकी आवाज़ सुनाई नहीं दे रही। कृपया माइक्रोफ़ोन की अनुमति दें और फिर से कोशिश करें।',
  retry: 'फिर से कोशिश करें',
  networkDrop: 'कनेक्शन टूट गया। आपकी रिकॉर्डिंग सुरक्षित है। कृपया फिर से कोशिश करें।',
  processingError: 'माफ़ कीजिए, कुछ गड़बड़ हुई। आपकी रिकॉर्डिंग सुरक्षित है। कृपया अधिकारी को बताइए।',
  busy: 'यह सेवा अभी उपलब्ध नहीं है। कृपया थोड़ी देर बाद फिर कोशिश करें, या अधिकारी से मदद लें।',
  replay: 'फिर से सुनें',
  back: 'वापस',
};

const ta: KioskStrings = {
  chooseLanguage: 'உங்கள் மொழியைத் தேர்ந்தெடுங்கள்',
  consent: 'உங்கள் புகார் நீங்கள் சொல்வது போலவே சரியாக எழுதப்படுவதற்காக, உங்கள் குரல் பதிவு செய்யப்படும்.',
  agree: 'நான் ஒப்புக்கொள்கிறேன்',
  decline: 'இல்லை',
  declined: 'உங்கள் அனுமதி இல்லாமல் எங்களால் பதிவு செய்ய முடியாது. தயவுசெய்து அதிகாரியிடம் பேசுங்கள்.',
  q_what: 'என்ன நடந்தது? உங்கள் சொந்த வார்த்தைகளில் சொல்லுங்கள்.',
  q_when: 'இது எப்போது நடந்தது?',
  q_where: 'இது எங்கே நடந்தது?',
  q_who: 'இதில் யார் சம்பந்தப்பட்டிருந்தார்கள்?',
  q_harm: 'யாருக்காவது காயம் ஏற்பட்டதா, அல்லது ஏதாவது எடுக்கப்பட்டதா?',
  q_witnesses: 'சாட்சிகள் யாராவது இருந்தார்களா?',
  q_free_story: 'நடந்த எல்லாவற்றையும் உங்கள் சொந்த வார்த்தைகளில் சொல்லுங்கள்.',
  tapMic: 'மைக்ரோஃபோனைத் தொட்டுப் பேசுங்கள். முடிந்ததும் "முடிந்தது" என்பதைத் தொடுங்கள்.',
  done: 'முடிந்தது',
  skip: 'தவிர்',
  tellFreely: 'என் கதையை முழுமையாகச் சொல்கிறேன்',
  recording: 'கேட்கிறோம்…',
  saving: 'சேமிக்கிறோம்…',
  preparing: 'தயாராகிறது… ஒரு கணம் காத்திருங்கள்.',
  processing: 'தயவுசெய்து காத்திருங்கள், உங்கள் புகாரை எழுதிக்கொண்டிருக்கிறோம்.',
  readbackIntro: 'இப்போது உங்கள் புகாரை உங்களுக்குப் படித்துக் காட்டுவோம். ஒவ்வொரு பகுதியும் சரியா என்று சொல்லுங்கள்.',
  correct: 'சரி',
  change: 'இதை மாற்று',
  correctionPrompt: 'இந்தப் பகுதிக்கான சரியான தகவலைச் சொல்லுங்கள்.',
  confirmation: 'உங்கள் வாக்குமூலம் பரிசீலனைக்காக ஒரு அதிகாரிக்கு அனுப்பப்பட்டது.',
  yourReference: 'உங்கள் குறிப்பு எண்',
  finish: 'முடி',
  micDenied: 'உங்கள் குரல் எங்களுக்குக் கேட்கவில்லை. மைக்ரோஃபோனுக்கு அனுமதி கொடுத்து மீண்டும் முயற்சிக்கவும்.',
  retry: 'மீண்டும் முயற்சி',
  networkDrop: 'இணைப்பு துண்டிக்கப்பட்டது. உங்கள் பதிவு பாதுகாப்பாக உள்ளது. மீண்டும் முயற்சிக்கவும்.',
  processingError: 'மன்னிக்கவும், ஏதோ தவறு நடந்தது. உங்கள் பதிவு பாதுகாப்பாக உள்ளது. அதிகாரியிடம் சொல்லுங்கள்.',
  busy: 'இந்த சேவை இப்போது கிடைக்கவில்லை. சிறிது நேரம் கழித்து மீண்டும் முயற்சிக்கவும், அல்லது அதிகாரியிடம் உதவி கேளுங்கள்.',
  replay: 'மீண்டும் கேள்',
  back: 'பின்செல்',
};

const or: KioskStrings = {
  chooseLanguage: 'ଆପଣଙ୍କ ଭାଷା ବାଛନ୍ତୁ',
  consent: 'ଆପଣଙ୍କ ଅଭିଯୋଗ ଆପଣ ଯେପରି କହୁଛନ୍ତି ଠିକ୍ ସେହିପରି ଲେଖାଯିବା ପାଇଁ ଆପଣଙ୍କ ସ୍ୱର ରେକର୍ଡ କରାଯିବ।',
  agree: 'ମୁଁ ସହମତ',
  decline: 'ନାହିଁ',
  declined: 'ଆପଣଙ୍କ ଅନୁମତି ବିନା ଆମେ ରେକର୍ଡ କରିପାରିବୁ ନାହିଁ। ଦୟାକରି ଅଧିକାରୀଙ୍କ ସହ କଥା ହୁଅନ୍ତୁ।',
  q_what: 'କ’ଣ ଘଟିଲା? ଦୟାକରି ନିଜ ଭାଷାରେ କୁହନ୍ତୁ।',
  q_when: 'ଏହା କେବେ ଘଟିଲା?',
  q_where: 'ଏହା କେଉଁଠି ଘଟିଲା?',
  q_who: 'ଏଥିରେ କିଏ ଜଡ଼ିତ ଥିଲେ?',
  q_harm: 'କାହାକୁ ଆଘାତ ଲାଗିଲା କି, କିମ୍ବା କିଛି ନିଆଗଲା କି?',
  q_witnesses: 'କେହି ସାକ୍ଷୀ ଥିଲେ କି?',
  q_free_story: 'ଯାହା ସବୁ ଘଟିଲା, ନିଜ ଭାଷାରେ କୁହନ୍ତୁ।',
  tapMic: 'ମାଇକ୍ରୋଫୋନ୍ ଦବାଇ କଥା କୁହନ୍ତୁ। ଶେଷ ହେଲେ "ହୋଇଗଲା" ଦବାନ୍ତୁ।',
  done: 'ହୋଇଗଲା',
  skip: 'ଛାଡ଼ନ୍ତୁ',
  tellFreely: 'ମୋ କଥା ମୁକ୍ତ ଭାବେ କହିବି',
  recording: 'ଶୁଣୁଛୁ…',
  saving: 'ସଞ୍ଚୟ କରୁଛୁ…',
  preparing: 'ପ୍ରସ୍ତୁତ ହେଉଛି… ଦୟାକରି ଟିକେ ଅପେକ୍ଷା କରନ୍ତୁ।',
  processing: 'ଦୟାକରି ଅପେକ୍ଷା କରନ୍ତୁ, ଆମେ ଆପଣଙ୍କ ଅଭିଯୋଗ ଲେଖୁଛୁ।',
  readbackIntro: 'ଏବେ ଆମେ ଆପଣଙ୍କ ଅଭିଯୋଗ ପଢ଼ି ଶୁଣାଇବୁ। ପ୍ରତ୍ୟେକ ଅଂଶ ଠିକ୍ କି ନାହିଁ କୁହନ୍ତୁ।',
  correct: 'ଠିକ୍ ଅଛି',
  change: 'ଏହା ବଦଳାନ୍ତୁ',
  correctionPrompt: 'ଦୟାକରି ଏହି ଅଂଶର ଠିକ୍ ତଥ୍ୟ କୁହନ୍ତୁ।',
  confirmation: 'ଆପଣଙ୍କ ବୟାନ ସମୀକ୍ଷା ପାଇଁ ଜଣେ ଅଧିକାରୀଙ୍କ ପାଖକୁ ପଠାଯାଇଛି।',
  yourReference: 'ଆପଣଙ୍କ ସନ୍ଦର୍ଭ ସଂଖ୍ୟା',
  finish: 'ଶେଷ',
  micDenied: 'ଆମେ ଆପଣଙ୍କ ସ୍ୱର ଶୁଣିପାରୁନାହୁଁ। ଦୟାକରି ମାଇକ୍ରୋଫୋନ୍ ଅନୁମତି ଦିଅନ୍ତୁ ଏବଂ ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।',
  retry: 'ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ',
  networkDrop: 'ସଂଯୋଗ ବିଚ୍ଛିନ୍ନ ହୋଇଗଲା। ଆପଣଙ୍କ ରେକର୍ଡିଂ ସୁରକ୍ଷିତ ଅଛି। ଦୟାକରି ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।',
  processingError: 'କ୍ଷମା କରନ୍ତୁ, କିଛି ଭୁଲ ହେଲା। ଆପଣଙ୍କ ରେକର୍ଡିଂ ସୁରକ୍ଷିତ ଅଛି। ଦୟାକରି ଅଧିକାରୀଙ୍କୁ କୁହନ୍ତୁ।',
  busy: 'ଏହି ସେବା ଏବେ ଉପଲବ୍ଧ ନାହିଁ। ଦୟାକରି କିଛି ସମୟ ପରେ ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ, କିମ୍ବା ଅଧିକାରୀଙ୍କ ସାହାଯ୍ୟ ନିଅନ୍ତୁ।',
  replay: 'ପୁଣି ଶୁଣନ୍ତୁ',
  back: 'ପଛକୁ',
};

const TABLE: Partial<Record<LanguageCode, KioskStrings>> = { en, hi, ta, or };

/** Strings for a language. `fallback` is true when English stands in (Phase 6 adds the rest). */
export function stringsFor(lang: string): { t: KioskStrings; speakLang: string; fallback: boolean } {
  const t = TABLE[lang as LanguageCode];
  return t ? { t, speakLang: lang, fallback: false } : { t: en, speakLang: 'en', fallback: true };
}
