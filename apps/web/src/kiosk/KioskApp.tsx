// Complainant kiosk: five stages, one primary action per screen, every instruction spoken
// (SRS-C-001 to SRS-C-014). Portrait tablet layout, text 24 px or larger (SRS-C-012). The
// complainant never sees flags, legal sections or officer content (SRS-C-014).
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  LANGUAGES,
  QUESTIONS,
  languageInfo,
  sectionLabel,
  type DemoCaseSummary,
  type QuestionId,
  type ReadbackPayload,
  type WsMessage,
} from '@nyaya/shared';
import { api, ApiError, wsUrl } from '../api';
import { playClip, speak, stopSpeaking } from '../audio/speak';
import { AgoraCapture } from '../capture/AgoraCapture';
import type { CaptureTransport, CapturedSegment } from '../capture/CaptureTransport';
import { MediaRecorderCapture } from '../capture/MediaRecorderCapture';
import { BigButton, SpeakerButton } from '../components/ui';
import { IconBack, IconCheck, IconClose, IconHeart, IconHome, IconMic, IconPencil, IconQuill, IconSpeaker, Wordmark } from '../components/icons';
import { stringsFor, type KioskStrings } from '../i18n/strings';
import { DemoBanner } from './DemoBanner';
import { Recorder } from './Recorder';

type Step =
  | { name: 'language' }
  | { name: 'consent' }
  | { name: 'declined' }
  | { name: 'question'; index: number; free?: boolean }
  | { name: 'processing'; returnTo: number; afterVersion: number }
  | { name: 'readback'; index: number }
  | { name: 'correction'; index: number }
  | { name: 'confirmation'; reference: string }
  | { name: 'error' }
  | { name: 'busy' };

interface Session {
  id: string;
  token: string;
  reference: string;
}

const QUESTION_KEY: Record<string, keyof KioskStrings> = {
  what: 'q_what',
  when: 'q_when',
  where: 'q_where',
  who: 'q_who',
  harm: 'q_harm',
  witnesses: 'q_witnesses',
  free_story: 'q_free_story',
};

export function KioskApp() {
  const [demoMode, setDemoMode] = useState(false);
  const [cases, setCases] = useState<DemoCaseSummary[]>([]);
  const [caseId, setCaseId] = useState<string | null>(null);
  const [recognise, setRecognise] = useState(false);
  const [lang, setLang] = useState<string>('en');
  const [step, setStep] = useState<Step>({ name: 'language' });
  const [session, setSession] = useState<Session | null>(null);
  const [readback, setReadback] = useState<ReadbackPayload | null>(null);
  const [capture, setCapture] = useState<CaptureTransport>(() => new MediaRecorderCapture());
  const startedAt = useRef(0);
  // Spoken lead-ins (the language greeting, the read-back intro) play on the next screen
  // instead of holding the screen until they finish.
  const greetPending = useRef(false);
  const introPending = useRef(false);
  const [quickRun, setQuickRun] = useState(false);

  const { t, speakLang, fallback } = stringsFor(lang);
  const bcp47 = languageInfo(lang)?.bcp47 ?? 'en-IN';
  const speakBcp = languageInfo(speakLang)?.bcp47 ?? 'en-IN';
  const say = useCallback((text: string) => speak(text, speakBcp), [speakBcp]);
  const demoCase = cases.find((c) => c.id === caseId);

  useEffect(() => {
    api('GET', '/api/config').then((c) => {
      setDemoMode(c.demo_mode);
      if (c.demo_mode) api<DemoCaseSummary[]>('GET', '/api/demo/cases').then(setCases);
    });
  }, []);

  function reset() {
    stopSpeaking();
    if (capture instanceof AgoraCapture) void capture.leave('reset');
    else capture.cancel();
    setCapture(new MediaRecorderCapture());
    setSession(null);
    setReadback(null);
    greetPending.current = false;
    introPending.current = false;
    setQuickRun(false);
    setStep({ name: 'language' });
  }

  // ---- speak each screen's instruction when it appears (SRS-C-011)
  useEffect(() => {
    let cancelled = false;
    if (step.name === 'consent') {
      const info = languageInfo(lang);
      void (async () => {
        if (greetPending.current && info) {
          await speak(info.greeting, info.bcp47);
          if (cancelled) return;
          greetPending.current = false;
        }
        await say(t.consent);
      })();
    }
    if (step.name === 'declined') void say(t.declined);
    if (step.name === 'question') {
      const q = step.free ? 'free_story' : QUESTIONS[step.index].id;
      void say(`${t[QUESTION_KEY[q]]} ${t.tapMic}`);
    }
    if (step.name === 'processing') void say(t.processing);
    if (step.name === 'correction') void say(t.correctionPrompt);
    if (step.name === 'error') void say(t.processingError);
    if (step.name === 'busy') void say(t.busy);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.name, (step as any).index, (step as any).free]);

  // ---- wait for read-back over WebSocket (SRS-P-009), with a polling fallback
  useEffect(() => {
    if (step.name !== 'processing' || !session) return;
    let done = false;
    const check = async () => {
      if (done) return;
      const r = await api<ReadbackPayload & { status: string }>('GET', `/api/sessions/${session.id}/readback`, { token: session.token }).catch(() => null);
      // The server answers 202 (no sections) while processing. A correction with no recognised
      // speech returns to read-back with the same version, so don't require a newer one.
      if (r && 'sections' in r && !done) {
        done = true;
        setReadback(r);
        if (r.sections.length === 0 && session) {
          // Nothing could be structured (e.g. no recognisable speech). There is nothing to read back,
          // so send it to the officer, who has the audio and the MISSING flags.
          const sub = await api('POST', `/api/sessions/${session.id}/submit`, { token: session.token });
          setStep({ name: 'confirmation', reference: sub.reference_number });
          return;
        }
        introPending.current = step.afterVersion === 0;
        setStep({ name: 'readback', index: Math.min(step.returnTo, r.sections.length - 1) });
      }
    };
    const ws = new WebSocket(wsUrl(session.token));
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data) as WsMessage;
      if (m.type === 'readback_ready') void check();
      if (m.type === 'processing_error') {
        done = true;
        setStep({ name: 'error' });
      }
    };
    const poll = window.setInterval(check, 1500); // fallback only: the WebSocket usually answers first
    void check();
    return () => {
      done = true;
      ws.close();
      window.clearInterval(poll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.name, session?.id]);

  // ---- read each section aloud (SRS-C-008)
  const section = step.name === 'readback' ? readback?.sections[step.index] : undefined;
  const readbackIndex = step.name === 'readback' ? step.index : -1;
  useEffect(() => {
    if (!section) return;
    let cancelled = false;
    if (readbackIndex !== 0) introPending.current = false; // moved on before the intro finished
    void (async () => {
      if (introPending.current) {
        await say(t.readbackIntro);
        if (cancelled) return;
        introPending.current = false;
      }
      if (!cancelled) await playClip(section.tts);
    })();
    return () => {
      cancelled = true;
    };
  }, [section?.section, readback?.version_number]); // eslint-disable-line react-hooks/exhaustive-deps

  function chooseLanguage(code: string) {
    setLang(code);
    greetPending.current = true; // spoken on the consent screen, before the consent text
    setStep({ name: 'consent' });
  }

  async function agree() {
    stopSpeaking();
    let s: any;
    try {
      s = await api('POST', '/api/sessions', { json: { language_code: lang, demo_case_id: caseId } });
    } catch (e) {
      // A usage limit on a public deployment: say so calmly rather than fail silently.
      setStep(e instanceof ApiError && e.status === 429 ? { name: 'busy' } : { name: 'error' });
      return;
    }
    await api('POST', `/api/sessions/${s.session_id}/consent`, { token: s.token, json: { consent: true } });
    const auth = { token: s.token };
    const report = (event: string, detail?: Record<string, unknown>) =>
      void api('POST', `/api/sessions/${s.session_id}/transport-events`, { ...auth, json: { event, detail } }).catch(() => {});
    if (s.transport?.mode === 'agora') {
      // SRS-T-001: join this session's own encrypted channel. If Agora is unreachable even through
      // the TLS 443 proxy, fall back to MediaRecorder upload. Downstream processing is identical (SRS-T-011).
      const agora = new AgoraCapture(s.transport, {
        startRecording: (questionId, correctionOf) =>
          api('POST', `/api/sessions/${s.session_id}/recordings`, { ...auth, json: { question_id: questionId, correction_of: correctionOf } }),
        renewToken: () => api('POST', `/api/sessions/${s.session_id}/agora/token`, auth),
        report,
      });
      try {
        await agora.connect();
        setCapture(agora);
      } catch {
        report('fallback_to_upload', { reason: 'agora join failed (direct and proxy)' });
        setCapture(new MediaRecorderCapture());
      }
    } else {
      setCapture(new MediaRecorderCapture());
    }
    setSession({ id: s.session_id, token: s.token, reference: s.reference_number });
    startedAt.current = Date.now();
    setStep({ name: 'question', index: 0 });
  }

  async function uploadSegment(seg: CapturedSegment, questionId: QuestionId | 'correction', correctionOf?: string) {
    if (!session) throw new Error('no session');
    const end = Date.now() - startedAt.current;
    const times = { start_ms: Math.max(0, end - seg.durationMs), end_ms: end };
    if (seg.remote) {
      // Agora: the audio is already recorded server-side. Stopping it is all that's left (SRS-T-008).
      await api('POST', `/api/sessions/${session.id}/recordings/${seg.remote.recordingId}/complete`, {
        token: session.token,
        json: times,
      });
      return;
    }
    if (!seg.blob) throw new Error('nothing to upload');
    const form = new FormData();
    const ext = seg.mimeType.includes('wav') ? 'wav' : seg.mimeType.includes('ogg') ? 'ogg' : seg.mimeType.includes('mp4') ? 'm4a' : 'webm';
    form.append('audio', seg.blob, `answer.${ext}`);
    form.append('question_id', questionId);
    if (correctionOf) form.append('correction_of', correctionOf);
    form.append('start_ms', String(times.start_ms));
    form.append('end_ms', String(times.end_ms));
    if (seg.clientText) form.append('client_text', seg.clientText);
    await api('POST', `/api/sessions/${session.id}/segments`, { token: session.token, form });
  }

  async function finishAnswers() {
    if (!session) return;
    // Leave the channel as soon as the answers are in. Read-back plays locally (SRS-T-008, SRS-T-010).
    if (capture instanceof AgoraCapture) await capture.leave('answers_done');
    await api('POST', `/api/sessions/${session.id}/finish`, { token: session.token }).catch(() => null);
    setStep({ name: 'processing', returnTo: 0, afterVersion: 0 });
  }

  function nextQuestion(index: number) {
    if (index + 1 < QUESTIONS.length) setStep({ name: 'question', index: index + 1 });
    else void finishAnswers();
  }

  async function seedAudioFor(key: string): Promise<CapturedSegment> {
    const r = await fetch(`/api/demo/cases/${caseId}/audio/${key}`);
    const blob = await r.blob();
    return { blob, mimeType: 'audio/wav', durationMs: 4000 };
  }

  // Demo Mode only (SRS-D-001): send every seed answer for this case in one tap, then go
  // straight to processing. Each answer is still its own segment, hashed and processed as usual.
  async function answerAllWithSeed() {
    if (!demoCase || quickRun) return;
    stopSpeaking();
    setQuickRun(true);
    try {
      for (const q of QUESTIONS) {
        if (demoCase.questions.includes(q.id)) await uploadSegment(await seedAudioFor(q.id), q.id);
      }
      await finishAnswers();
    } catch {
      setStep({ name: 'error' });
    } finally {
      setQuickRun(false);
    }
  }

  // Demo Mode only: verify the remaining sections and submit in one tap. Each section still
  // gets its own verification record.
  async function confirmAllAndSubmit() {
    if (!session || !readback || step.name !== 'readback' || quickRun) return;
    stopSpeaking();
    setQuickRun(true);
    try {
      for (const s of readback.sections.slice(step.index)) {
        await api('POST', `/api/sessions/${session.id}/sections/${s.section}/verify`, { token: session.token });
      }
      const sub = await api('POST', `/api/sessions/${session.id}/submit`, { token: session.token });
      setStep({ name: 'confirmation', reference: sub.reference_number });
    } catch {
      setStep({ name: 'error' });
    } finally {
      setQuickRun(false);
    }
  }

  async function confirmSection() {
    if (!session || !readback || step.name !== 'readback') return;
    const s = readback.sections[step.index];
    await api('POST', `/api/sessions/${session.id}/sections/${s.section}/verify`, { token: session.token });
    if (step.index + 1 < readback.sections.length) {
      setStep({ name: 'readback', index: step.index + 1 });
      return;
    }
    const sub = await api('POST', `/api/sessions/${session.id}/submit`, { token: session.token });
    setStep({ name: 'confirmation', reference: sub.reference_number });
  }

  useEffect(() => {
    if (step.name === 'confirmation') {
      const spelled = step.reference.split('').join(' ');
      void say(`${t.confirmation} ${t.yourReference} ${spelled}`);
    }
  }, [step.name]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------- render
  let body: React.ReactNode = null;
  if (step.name === 'language') {
    body = (
      <>
        <div className="flex w-full flex-col items-center gap-1 pt-2 text-center">
          <h1 className="text-[30px] font-semibold leading-tight text-ink">{stringsFor('ta').t.chooseLanguage}</h1>
          <p className="text-[22px] leading-snug text-ink-soft">
            {['hi', 'or', 'en'].map((c) => stringsFor(c).t.chooseLanguage).join('  ·  ')}
          </p>
        </div>
        <div className="grid w-full grid-cols-3 gap-3">
          {LANGUAGES.map((l) => {
            const suggested = demoCase?.language === l.code;
            return (
              <button
                key={l.code}
                onClick={() => chooseLanguage(l.code)}
                onFocus={() => speak(l.greeting, l.bcp47)}
                className={`group relative flex aspect-square flex-col items-center justify-center gap-1.5 rounded-2xl bg-card p-3 ring-1 transition
                  hover:-translate-y-0.5 hover:shadow-[0_8px_24px_-12px_rgb(29_33_48/0.35)]
                  ${suggested ? 'ring-2 ring-marigold' : 'ring-line hover:ring-line-strong'}`}
              >
                <span className="text-[34px] font-semibold leading-tight text-ink">{l.native}</span>
                <span className="eyebrow">{l.english}</span>
                <IconSpeaker className="absolute right-3 top-3 h-5 w-5 text-ink-faint transition group-hover:text-indigo" />
              </button>
            );
          })}
        </div>
      </>
    );
  } else if (step.name === 'consent') {
    body = (
      <>
        <Emblem tone="indigo">
          <IconMic className="h-12 w-12" />
        </Emblem>
        <Prompt text={t.consent} />
        <SpeakerButton label={t.replay} onClick={() => say(t.consent)} />
        <div className="mt-auto flex w-full flex-col gap-3">
          <BigButton tone="confirm" icon={<IconCheck />} onClick={agree} data-action="agree">
            {t.agree}
          </BigButton>
          <BigButton tone="quiet" icon={<IconClose />} onClick={() => setStep({ name: 'declined' })}>
            {t.decline}
          </BigButton>
        </div>
      </>
    );
  } else if (step.name === 'declined') {
    body = (
      <>
        <Emblem tone="marigold">
          <IconHeart className="h-12 w-12" />
        </Emblem>
        <Prompt text={t.declined} />
        <BigButton tone="quiet" icon={<IconBack />} onClick={() => setStep({ name: 'consent' })} className="mt-auto">
          {t.back}
        </BigButton>
      </>
    );
  } else if (step.name === 'question') {
    const q = step.free ? 'free_story' : QUESTIONS[step.index].id;
    const prompt = t[QUESTION_KEY[q]];
    const seedHas = demoCase?.questions.includes(q as QuestionId);
    body = (
      <>
        <Progress current={step.free ? QUESTIONS.length : step.index + 1} total={QUESTIONS.length} />
        <div key={q} className="rise flex flex-col items-center gap-5">
          <Prompt text={prompt} />
          <SpeakerButton label={t.replay} onClick={() => say(`${prompt} ${t.tapMic}`)} />
        </div>
        {demoCase && !seedHas && (
          <p className="rounded-xl bg-marigold-soft px-4 py-2 text-base text-ink">Demo: this seed case has no answer here. Tap Skip.</p>
        )}
        <div className="mt-auto w-full">
          <Recorder
            key={`${q}-${step.index}`}
            capture={capture}
            t={t}
            speakLang={speakBcp}
            bcp47={bcp47}
            recognise={recognise && !caseId}
            questionId={q}
            upload={(seg) => uploadSegment(seg, q as QuestionId)}
            onDone={() => (step.free ? void finishAnswers() : nextQuestion(step.index))}
            onSkip={step.free ? undefined : () => nextQuestion(step.index)}
            seedAudio={seedHas ? () => seedAudioFor(q) : undefined}
          />
          {step.index === 0 && !step.free && demoCase && (
            <DemoAction onClick={answerAllWithSeed} busy={quickRun} data-action="answer-all">
              Demo: answer all {demoCase.questions.length} questions with seed audio
            </DemoAction>
          )}
          {step.index === 0 && !step.free && (
            <button
              onClick={() => setStep({ name: 'question', index: 0, free: true })}
              className="mt-3 w-full rounded-2xl py-3 text-[22px] font-medium text-indigo underline decoration-marigold decoration-2 underline-offset-[6px]"
            >
              {t.tellFreely}
            </button>
          )}
        </div>
      </>
    );
  } else if (step.name === 'processing') {
    body = (
      <>
        <div className="relative mt-16 mb-6 flex h-52 w-52 items-center justify-center">
          <span className="breathe absolute inset-0 rounded-full bg-marigold" />
          <span className="breathe absolute inset-7 rounded-full bg-marigold/60" style={{ animationDelay: '0.9s' }} />
          <span className="relative flex h-28 w-28 items-center justify-center rounded-full bg-indigo text-white shadow-lg">
            <IconQuill className="h-14 w-14" strokeWidth={1.8} />
          </span>
        </div>
        <Prompt text={t.processing} />
      </>
    );
  } else if (step.name === 'readback' && readback && section) {
    const label = sectionLabel(speakLang, section.section);
    const text = section.spoken_text.startsWith(sectionLabel(lang, section.section))
      ? section.spoken_text.slice(sectionLabel(lang, section.section).length + 1).trim()
      : section.spoken_text;
    body = (
      <>
        <Progress current={step.index + 1} total={readback.sections.length} />
        <article key={section.section} className="rise w-full overflow-hidden rounded-3xl bg-card ring-1 ring-line">
          <header className="flex items-center justify-between gap-3 border-b border-line bg-paper/60 px-6 py-3">
            <h2 className="text-[24px] font-semibold text-indigo">{label}</h2>
            <span className="tabular text-[18px] font-medium text-ink-faint">
              {step.index + 1} / {readback.sections.length}
            </span>
          </header>
          <p className="px-6 py-6 text-[28px] leading-relaxed text-ink">{text}</p>
        </article>
        <SpeakerButton label={t.replay} onClick={() => playClip(section.tts)} />
        <div className="mt-auto grid w-full grid-cols-2 gap-3">
          <BigButton tone="confirm" icon={<IconCheck />} onClick={confirmSection} data-action="correct">
            {t.correct}
          </BigButton>
          <BigButton tone="change" icon={<IconPencil />} onClick={() => setStep({ name: 'correction', index: step.index })} data-action="change">
            {t.change}
          </BigButton>
        </div>
        {demoMode && (
          <DemoAction onClick={confirmAllAndSubmit} busy={quickRun} data-action="confirm-all">
            Demo: confirm all remaining sections and submit
          </DemoAction>
        )}
      </>
    );
  } else if (step.name === 'correction' && readback) {
    const s = readback.sections[step.index];
    const hasScript = !!demoCase && s.section === 'incident_date_time' && caseId === '2-tamil-chain';
    body = (
      <>
        <span className="rounded-full bg-marigold-soft px-4 py-1.5 text-[20px] font-semibold text-marigold-deep">
          {sectionLabel(speakLang, s.section)}
        </span>
        <Prompt text={t.correctionPrompt} />
        <SpeakerButton label={t.replay} onClick={() => say(t.correctionPrompt)} />
        <div className="mt-auto w-full">
          <Recorder
            capture={capture}
            t={t}
            speakLang={speakBcp}
            bcp47={bcp47}
            recognise={recognise && !caseId}
            questionId="correction"
            correctionOf={s.section}
            upload={(seg) => uploadSegment(seg, 'correction', s.section)}
            onDone={() => setStep({ name: 'processing', returnTo: step.index, afterVersion: readback.version_number })}
            seedAudio={hasScript ? () => seedAudioFor(`correction__${s.section}`) : undefined}
          />
          <BigButton tone="quiet" icon={<IconBack />} className="mt-3" onClick={() => setStep({ name: 'readback', index: step.index })}>
            {t.back}
          </BigButton>
        </div>
      </>
    );
  } else if (step.name === 'confirmation') {
    body = (
      <>
        <Emblem tone="leaf">
          <IconCheck className="h-14 w-14" strokeWidth={2.4} />
        </Emblem>
        <Prompt text={t.confirmation} />
        <div className="w-full rounded-3xl bg-card px-6 py-7 text-center ring-1 ring-line">
          <p className="text-[22px] text-ink-soft">{t.yourReference}</p>
          <p className="tabular mt-2 font-mono text-[38px] font-medium tracking-wide text-ink">{step.reference}</p>
        </div>
        <SpeakerButton
          label={t.replay}
          onClick={() => say(`${t.confirmation} ${t.yourReference} ${step.reference.split('').join(' ')}`)}
        />
        <BigButton icon={<IconHome />} onClick={reset} className="mt-auto">
          {t.finish}
        </BigButton>
      </>
    );
  } else if (step.name === 'error' || step.name === 'busy') {
    body = (
      <>
        <Emblem tone="marigold">
          <IconHeart className="h-12 w-12" />
        </Emblem>
        <Prompt text={step.name === 'busy' ? t.busy : t.processingError} />
        <BigButton icon={<IconHome />} onClick={reset} className="mt-auto">
          {t.finish}
        </BigButton>
      </>
    );
  }

  return (
    <div className="flex min-h-full flex-col bg-paper">
      {demoMode && (
        <DemoBanner
          cases={cases}
          caseId={caseId}
          onCase={(id) => {
            setCaseId(id);
            const c = cases.find((x) => x.id === id);
            if (c && step.name === 'language') setLang(c.language);
          }}
          recognise={recognise}
          onRecognise={setRecognise}
        />
      )}
      <header className="mx-auto flex w-full max-w-2xl items-center justify-between px-6 pt-5">
        <Wordmark />
        {step.name !== 'language' && (
          <span className="flex items-center gap-2 rounded-full bg-card px-4 py-1.5 text-[19px] font-medium text-ink ring-1 ring-line">
            {languageInfo(lang)?.native}
            {fallback && (
              <span className="rounded-full bg-marigold-soft px-2 py-0.5 text-xs font-semibold text-marigold-deep" title="Prompts in this language arrive in Phase 6">
                English prompts
              </span>
            )}
          </span>
        )}
      </header>
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center gap-6 px-6 pb-8 pt-6">{body}</main>
    </div>
  );
}

/** A presenter shortcut, styled like the other Demo Mode controls so it never reads as part of the product. */
function DemoAction({ onClick, busy, children, ...rest }: { onClick: () => void; busy: boolean; children: React.ReactNode; 'data-action'?: string }) {
  return (
    <button
      {...rest}
      onClick={onClick}
      disabled={busy}
      className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-full border-2 border-dashed border-marigold px-5 py-2 text-lg font-medium text-ink hover:bg-marigold-soft disabled:opacity-50"
    >
      {busy ? 'Working…' : children}
    </button>
  );
}

function Prompt({ text }: { text: string }) {
  return <p className="max-w-[30ch] text-center text-[31px] font-semibold leading-snug text-ink [text-wrap:balance]">{text}</p>;
}

/** A large, calm symbol at the top of a message screen. */
function Emblem({ tone, children }: { tone: 'indigo' | 'leaf' | 'marigold'; children: React.ReactNode }) {
  const cls = {
    indigo: 'bg-indigo text-white',
    leaf: 'bg-leaf text-white',
    marigold: 'bg-marigold-soft text-marigold-deep',
  }[tone];
  return (
    <div className="relative mt-8 flex h-28 w-28 items-center justify-center" aria-hidden>
      <span className={`absolute inset-0 rounded-full opacity-15 ${tone === 'marigold' ? 'bg-marigold' : cls}`} style={{ transform: 'scale(1.3)' }} />
      <span className={`relative flex h-28 w-28 items-center justify-center rounded-full ${cls}`}>{children}</span>
    </div>
  );
}

function Progress({ current, total }: { current: number; total: number }) {
  return (
    <div className="flex w-full max-w-sm gap-1.5" aria-label={`${current} / ${total}`}>
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={`h-2 flex-1 rounded-full transition-colors ${i < current - 1 ? 'bg-leaf' : i === current - 1 ? 'bg-marigold' : 'bg-line'}`}
        />
      ))}
    </div>
  );
}
