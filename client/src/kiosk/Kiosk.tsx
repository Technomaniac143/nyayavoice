import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type AppConfig, type Language, type ReadbackSection } from '../api';
import { QUESTIONS, t, type StrKey } from '../i18n';
import { Recorder, browserRecognitionAvailable, speak, spellReference, stopSpeaking, type CapturedAudio } from '../audio';
import { CheckIcon, MicIcon, PencilIcon, SpeakerIcon, StopIcon, SkipIcon, StoryIcon } from '../icons';

type Screen =
  | { name: 'welcome' }
  | { name: 'consent' }
  | { name: 'noConsent' }
  | { name: 'question'; index: number }
  | { name: 'free' }
  | { name: 'processing' }
  | { name: 'readback'; index: number; intro: boolean }
  | { name: 'correcting'; index: number }
  | { name: 'done'; reference: string }
  | { name: 'error'; retry: () => void; key: StrKey };

interface Session {
  id: string;
  token: string;
  reference: string;
}

export default function Kiosk({ config }: { config: AppConfig }) {
  const [screen, setScreen] = useState<Screen>({ name: 'welcome' });
  const [lang, setLang] = useState<Language | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [sections, setSections] = useState<ReadbackSection[]>([]);
  const [recorded, setRecorded] = useState(0);
  const recordedRef = useRef(0); // read inside async flows, where state would be stale
  const [busy, setBusy] = useState(false);
  const code = lang?.code ?? 'en-IN';
  const tr = (k: StrKey) => t(code, k);

  // ---- what each screen says aloud (SRS-C-011)
  const spokenFor = useCallback(
    (s: Screen): string[] => {
      switch (s.name) {
        case 'consent':
          return [tr('consent')];
        case 'noConsent':
          return [tr('noConsent')];
        case 'question':
          return [tr(`q_${QUESTIONS[s.index]}` as StrKey), tr('tapToSpeak')];
        case 'free':
          return [tr('q_free'), tr('tapToSpeak')];
        case 'processing':
          return [tr('processing')];
        case 'readback': {
          const sec = sections[s.index];
          if (!sec) return [];
          return [...(s.intro ? [tr('readbackIntro')] : []), tr(`sec_${sec.key}` as StrKey), sec.text];
        }
        case 'correcting':
          return [tr('changePrompt'), tr('tapToSpeak')];
        case 'done':
          return [tr('confirmation'), tr('refLabel'), spellReference(s.reference)];
        case 'error':
          return [tr(s.key)];
        default:
          return [];
      }
    },
    [code, sections],
  );

  const [replay, setReplay] = useState(0);
  useEffect(() => {
    if (!lang) return;
    const texts = spokenFor(screen);
    let cancelled = false;
    (async () => {
      for (const text of texts) {
        if (cancelled) return;
        await speak(text, lang.code, lang.browserCode);
      }
    })();
    return () => {
      cancelled = true;
      stopSpeaking();
    };
  }, [screen, lang, replay]);

  // ---- flow actions
  async function chooseLanguage(l: Language) {
    setLang(l);
    setBusy(true);
    try {
      const s = await api<Session>('/kiosk/statements', { json: { language: l.code } });
      setSession(s);
      setRecorded(0);
      recordedRef.current = 0;
      await speak(t(l.code, 'greeting'), l.code, l.browserCode);
      setScreen({ name: 'consent' });
    } catch {
      setScreen({ name: 'error', key: 'error', retry: () => setScreen({ name: 'welcome' }) });
    } finally {
      setBusy(false);
    }
  }

  async function consent(given: boolean) {
    if (!session) return;
    await api(`/kiosk/statements/${session.id}/consent`, { token: session.token, json: { given, text: tr('consent') } }).catch(() => undefined);
    setScreen(given ? { name: 'question', index: 0 } : { name: 'noConsent' });
  }

  function upload(path: string, audio: CapturedAudio, questionKey: string) {
    const form = new FormData();
    const ext = audio.original.type.includes('ogg') ? 'ogg' : audio.original.type.includes('mp4') ? 'm4a' : 'webm';
    form.append('original', audio.original, `recording.${ext}`);
    if (audio.working) form.append('working', audio.working, 'working.wav');
    form.append('question_key', questionKey);
    form.append('duration_sec', String(audio.durationSec));
    if (audio.clientTranscript != null) form.append('client_transcript', audio.clientTranscript);
    return api<any>(path, { token: session!.token, form });
  }

  async function onAnswer(audio: CapturedAudio, key: string) {
    setBusy(true);
    try {
      await upload(`/kiosk/statements/${session!.id}/recordings`, audio, key);
      recordedRef.current += 1;
      setRecorded(recordedRef.current);
      await speak(tr('thanks'), code, lang!.browserCode);
      if (key === 'free') return process();
      nextQuestion(QUESTIONS.indexOf(key as any));
    } catch {
      setScreen({ name: 'error', key: 'error', retry: () => setScreen(key === 'free' ? { name: 'free' } : { name: 'question', index: QUESTIONS.indexOf(key as any) }) });
    } finally {
      setBusy(false);
    }
  }

  function nextQuestion(index: number) {
    if (index + 1 < QUESTIONS.length) setScreen({ name: 'question', index: index + 1 });
    else process();
  }

  async function process() {
    if (recordedRef.current === 0) {
      setScreen({ name: 'error', key: 'nothingRecorded', retry: () => setScreen({ name: 'question', index: 0 }) });
      return;
    }
    setScreen({ name: 'processing' });
    try {
      const res = await api<{ sections: ReadbackSection[] }>(`/kiosk/statements/${session!.id}/process`, { token: session!.token, method: 'POST' });
      setSections(res.sections);
      if (res.sections.length) setScreen({ name: 'readback', index: 0, intro: true });
      else submit();
    } catch {
      setScreen({ name: 'error', key: 'error', retry: () => process() });
    }
  }

  async function confirmSection(index: number) {
    if (index + 1 < sections.length) setScreen({ name: 'readback', index: index + 1, intro: false });
    else submit();
  }

  async function onCorrection(audio: CapturedAudio, index: number) {
    setBusy(true);
    const sec = sections[index];
    try {
      const res = await upload(`/kiosk/statements/${session!.id}/sections/${sec.key}/correction`, audio, sec.key);
      setSections((all) => {
        const next = [...all];
        if (res.section) next[index] = res.section;
        return next;
      });
      setScreen({ name: 'readback', index, intro: false });
    } catch {
      setScreen({ name: 'error', key: 'error', retry: () => setScreen({ name: 'readback', index, intro: false }) });
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    try {
      const res = await api<{ reference: string }>(`/kiosk/statements/${session!.id}/submit`, { token: session!.token, method: 'POST' });
      setScreen({ name: 'done', reference: res.reference });
    } catch {
      setScreen({ name: 'error', key: 'error', retry: submit });
    }
  }

  function reset() {
    stopSpeaking();
    setLang(null);
    setSession(null);
    setSections([]);
    setScreen({ name: 'welcome' });
  }

  const recognitionLang = config.speechProvider === 'browser' && browserRecognitionAvailable ? lang?.browserCode ?? null : null;

  // ---- rendering
  return (
    <div className="kiosk min-h-dvh bg-[var(--nv-bg)] text-[var(--nv-ink)] flex flex-col">
      <header className="flex items-center justify-between px-6 py-4 bg-[var(--nv-navy)] text-white">
        <button onClick={reset} className="text-2xl font-semibold tracking-wide" aria-label="Start again">
          NyayaVoice
        </button>
        <div className="flex items-center gap-3">
          {config.demoMode && <span className="rounded-full bg-[var(--nv-saffron)] text-[var(--nv-navy)] px-3 py-1 text-2xl font-bold">DEMO</span>}
          {lang && screen.name !== 'welcome' && (
            <button onClick={() => setReplay((n) => n + 1)} className="rounded-full bg-white/15 p-3" aria-label={tr('listenAgain')}>
              <SpeakerIcon className="size-8" />
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center justify-center px-6 py-8 w-full max-w-3xl mx-auto text-center">
        {screen.name === 'welcome' && <Welcome languages={config.languages} onPick={chooseLanguage} busy={busy} />}

        {screen.name === 'consent' && (
          <Stack>
            <Big>{tr('consent')}</Big>
            <div className="grid grid-cols-2 gap-5 w-full">
              <ActionButton tone="primary" onClick={() => consent(true)} icon={<CheckIcon className="size-10" />}>
                {tr('consentYes')}
              </ActionButton>
              <ActionButton tone="quiet" onClick={() => consent(false)}>
                {tr('consentNo')}
              </ActionButton>
            </div>
          </Stack>
        )}

        {screen.name === 'noConsent' && (
          <Stack>
            <Big>{tr('noConsent')}</Big>
            <ActionButton tone="primary" onClick={reset}>
              {tr('finish')}
            </ActionButton>
          </Stack>
        )}

        {screen.name === 'question' && (
          <Stack>
            <Progress index={screen.index} total={QUESTIONS.length} />
            <Big>{tr(`q_${QUESTIONS[screen.index]}` as StrKey)}</Big>
            <MicButton key={`q${screen.index}`} lang={code} recognitionLang={recognitionLang} disabled={busy} onDone={(a) => onAnswer(a, QUESTIONS[screen.index])} onError={() => setScreen({ name: 'error', key: 'micError', retry: () => setScreen({ ...screen }) })} />
            <div className="flex flex-wrap justify-center gap-4">
              <ActionButton tone="quiet" small onClick={() => nextQuestion(screen.index)} disabled={busy} icon={<SkipIcon className="size-7" />}>
                {tr('skip')}
              </ActionButton>
              {screen.index === 0 && recorded === 0 && (
                <ActionButton tone="quiet" small onClick={() => setScreen({ name: 'free' })} disabled={busy} icon={<StoryIcon className="size-7" />}>
                  {tr('tellFreely')}
                </ActionButton>
              )}
            </div>
          </Stack>
        )}

        {screen.name === 'free' && (
          <Stack>
            <Big>{tr('q_free')}</Big>
            <MicButton lang={code} recognitionLang={recognitionLang} disabled={busy} onDone={(a) => onAnswer(a, 'free')} onError={() => setScreen({ name: 'error', key: 'micError', retry: () => setScreen({ name: 'free' }) })} />
          </Stack>
        )}

        {screen.name === 'processing' && (
          <Stack>
            <div className="nv-breathe size-40 rounded-full bg-[var(--nv-saffron)]/30 grid place-items-center" aria-hidden>
              <div className="size-24 rounded-full bg-[var(--nv-saffron)]" />
            </div>
            <Big>{tr('processing')}</Big>
          </Stack>
        )}

        {screen.name === 'readback' && sections[screen.index] && (
          <Stack>
            <Progress index={screen.index} total={sections.length} />
            <p className="text-3xl font-semibold text-[var(--nv-navy-soft)]">{tr(`sec_${sections[screen.index].key}` as StrKey)}</p>
            <p className="text-[32px] leading-relaxed bg-white rounded-3xl p-6 shadow-sm border border-[var(--nv-line)] w-full">{sections[screen.index].text}</p>
            <div className="grid grid-cols-2 gap-5 w-full">
              <ActionButton tone="primary" onClick={() => confirmSection(screen.index)} icon={<CheckIcon className="size-10" />}>
                {tr('correct')}
              </ActionButton>
              <ActionButton tone="secondary" onClick={() => setScreen({ name: 'correcting', index: screen.index })} icon={<PencilIcon className="size-9" />}>
                {tr('change')}
              </ActionButton>
            </div>
          </Stack>
        )}

        {screen.name === 'correcting' && (
          <Stack>
            <p className="text-3xl font-semibold text-[var(--nv-navy-soft)]">{tr(`sec_${sections[screen.index].key}` as StrKey)}</p>
            <Big>{tr('changePrompt')}</Big>
            <MicButton lang={code} recognitionLang={recognitionLang} disabled={busy} onDone={(a) => onCorrection(a, screen.index)} onError={() => setScreen({ name: 'error', key: 'micError', retry: () => setScreen({ ...screen }) })} />
            {busy && <p className="text-2xl">{tr('processing')}</p>}
          </Stack>
        )}

        {screen.name === 'done' && (
          <Stack>
            <div className="size-28 rounded-full bg-[var(--nv-green)] text-white grid place-items-center">
              <CheckIcon className="size-16" />
            </div>
            <Big>{tr('confirmation')}</Big>
            <p className="text-2xl">{tr('refLabel')}</p>
            <p className="text-6xl font-bold tracking-wider text-[var(--nv-navy)] tabular-nums">{screen.reference}</p>
            <ActionButton tone="primary" onClick={reset}>
              {tr('finish')}
            </ActionButton>
          </Stack>
        )}

        {screen.name === 'error' && (
          <Stack>
            <Big>{tr(screen.key)}</Big>
            <ActionButton tone="primary" onClick={screen.retry}>
              {tr('retry')}
            </ActionButton>
          </Stack>
        )}
      </main>
    </div>
  );
}

// ------------------------------------------------------------------ pieces

function Welcome({ languages, onPick, busy }: { languages: Language[]; onPick: (l: Language) => void; busy: boolean }) {
  return (
    <div className="w-full">
      <h1 className="sr-only">Choose your language</h1>
      <div className="grid grid-cols-3 gap-4">
        {languages.map((l) => (
          <button
            key={l.code}
            lang={l.browserCode}
            disabled={busy}
            onClick={() => onPick(l)}
            className="aspect-square rounded-3xl bg-white border-2 border-[var(--nv-line)] shadow-sm flex flex-col items-center justify-center gap-2 text-[34px] font-semibold text-[var(--nv-navy)] active:scale-95 transition focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--nv-saffron)] disabled:opacity-60"
          >
            <SpeakerIcon className="size-8 text-[var(--nv-saffron-deep)]" />
            {l.native}
          </button>
        ))}
      </div>
    </div>
  );
}

function Stack({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col items-center gap-8 w-full">{children}</div>;
}

function Big({ children }: { children: React.ReactNode }) {
  return <h1 className="text-[40px] leading-snug font-semibold text-[var(--nv-navy)]">{children}</h1>;
}

function Progress({ index, total }: { index: number; total: number }) {
  return (
    <div className="flex gap-2" aria-label={`${index + 1} / ${total}`}>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={`h-3 w-10 rounded-full ${i <= index ? 'bg-[var(--nv-saffron)]' : 'bg-[var(--nv-line)]'}`} />
      ))}
    </div>
  );
}

function ActionButton({
  children,
  onClick,
  tone,
  icon,
  small,
  disabled,
}: {
  children: React.ReactNode;
  onClick: () => void;
  tone: 'primary' | 'secondary' | 'quiet';
  icon?: React.ReactNode;
  small?: boolean;
  disabled?: boolean;
}) {
  const tones = {
    primary: 'bg-[var(--nv-navy)] text-white',
    secondary: 'bg-[var(--nv-saffron)] text-[var(--nv-navy)]',
    quiet: 'bg-white text-[var(--nv-navy)] border-2 border-[var(--nv-line)]',
  };
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`${tones[tone]} ${small ? 'min-h-20 px-6 text-2xl' : 'min-h-28 px-8 text-3xl'} rounded-3xl font-semibold flex items-center justify-center gap-3 shadow-sm active:scale-95 transition disabled:opacity-50 focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--nv-saffron)]`}
    >
      {icon}
      {children}
    </button>
  );
}

function MicButton({
  lang,
  recognitionLang,
  onDone,
  onError,
  disabled,
}: {
  lang: string;
  recognitionLang: string | null;
  onDone: (a: CapturedAudio) => void;
  onError: () => void;
  disabled?: boolean;
}) {
  const [recording, setRecording] = useState(false);
  const [level, setLevel] = useState(0);
  const rec = useRef<Recorder | null>(null);
  const raf = useRef(0);

  useEffect(() => () => {
    cancelAnimationFrame(raf.current);
    rec.current?.cancel();
  }, []);

  async function toggle() {
    if (disabled) return;
    if (!recording) {
      stopSpeaking();
      try {
        const r = new Recorder();
        await r.start({ recognitionLang });
        rec.current = r;
        setRecording(true);
        const tick = () => {
          setLevel(r.level());
          raf.current = requestAnimationFrame(tick);
        };
        tick();
      } catch {
        onError();
      }
    } else {
      cancelAnimationFrame(raf.current);
      setRecording(false);
      const r = rec.current!;
      rec.current = null;
      try {
        onDone(await r.stop());
      } catch {
        onError();
      }
    }
  }

  return (
    <div className="flex flex-col items-center gap-4">
      <button
        onClick={toggle}
        disabled={disabled}
        aria-label={recording ? t(lang, 'tapToStop') : t(lang, 'tapToSpeak')}
        className={`relative size-44 rounded-full grid place-items-center text-white shadow-lg transition active:scale-95 disabled:opacity-50 focus:outline-none focus-visible:ring-8 focus-visible:ring-[var(--nv-saffron)]/50 ${recording ? 'bg-[var(--nv-red)]' : 'bg-[var(--nv-navy)]'}`}
      >
        {recording && (
          <span
            className="absolute inset-0 rounded-full bg-[var(--nv-red)]/30 -z-10"
            style={{ transform: `scale(${1.1 + level * 0.6})`, transition: 'transform 80ms linear' }}
            aria-hidden
          />
        )}
        {recording ? <StopIcon className="size-20" /> : <MicIcon className="size-20" />}
      </button>
      <p className="text-2xl text-[var(--nv-navy-soft)]">{recording ? t(lang, 'tapToStop') : t(lang, 'tapToSpeak')}</p>
    </div>
  );
}
