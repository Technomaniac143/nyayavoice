// Speaks prompts and read-back aloud on the tablet (SRS-C-011, SRS-T-010).
// Plays the server's TTS audio when it provides some. Otherwise it uses the browser's
// speechSynthesis (SRS-P-007). If the device has no voice for the language, it plays a soft
// chime so the complainant knows to look, and the text stays on screen.
import type { TtsClip } from '@nyaya/shared';
import { toSpokenSentences } from './speechText';

let current: HTMLAudioElement | null = null;

export function stopSpeaking() {
  window.speechSynthesis?.cancel();
  current?.pause();
  current = null;
}

function voiceFor(lang: string): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis?.getVoices() ?? [];
  const base = lang.split('-')[0];
  return voices.find((v) => v.lang === lang) ?? voices.find((v) => v.lang.split(/[-_]/)[0] === base);
}

export function hasVoice(lang: string) {
  return !!voiceFor(lang);
}

export function chime(): Promise<void> {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(660, ctx.currentTime);
    o.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.25);
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.6);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.65);
    return new Promise((r) => setTimeout(() => (ctx.close(), r()), 700));
  } catch {
    return Promise.resolve();
  }
}

export function speak(text: string, lang: string): Promise<void> {
  stopSpeaking();
  const synth = window.speechSynthesis;
  const voice = voiceFor(lang);
  if (!synth || !voice) return chime();
  // One utterance per sentence, with the punctuation some voices read aloud ("question mark")
  // removed. The breaks between utterances keep the natural pauses.
  const sentences = toSpokenSentences(text);
  if (!sentences.length) return Promise.resolve();
  return new Promise((resolve) => {
    sentences.forEach((s, i) => {
      const u = new SpeechSynthesisUtterance(s);
      u.lang = voice.lang;
      u.voice = voice;
      u.rate = 0.9; // a little slower: calm, for elderly listeners
      if (i === sentences.length - 1) {
        u.onend = () => resolve();
        u.onerror = () => resolve();
      }
      synth.speak(u); // the engine queues these in order; stopSpeaking() cancels the rest
    });
  });
}

export function playClip(clip: TtsClip): Promise<void> {
  if (clip.mode === 'browser') return speak(clip.text, clip.lang);
  stopSpeaking();
  return new Promise((resolve) => {
    current = new Audio(clip.url);
    current.onended = () => resolve();
    current.onerror = () => resolve();
    void current.play().catch(() => resolve());
  });
}

// Voices load asynchronously in Chrome.
if (typeof window !== 'undefined' && window.speechSynthesis) {
  window.speechSynthesis.onvoiceschanged = () => {};
  window.speechSynthesis.getVoices();
}
