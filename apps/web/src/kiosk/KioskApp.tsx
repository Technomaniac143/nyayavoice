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
import { api, wsUrl } from '../api';
import { playClip, speak, stopSpeaking } from '../audio/speak';
import { AgoraCapture } from '../capture/AgoraCapture';
import type { CaptureTransport, CapturedSegment } from '../capture/CaptureTransport';
import { MediaRecorderCapture } from '../capture/MediaRecorderCapture';
import { BigButton, SpeakerButton } from '../components/ui';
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
  | { name: 'error' };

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
    setStep({ name: 'language' });
  }

  // ---- speak each screen's instruction when it appears (SRS-C-011)
  useEffect(() => {
    if (step.name === 'consent') void say(t.consent);
    if (step.name === 'declined') void say(t.declined);
    if (step.name === 'question') {
      const q = step.free ? 'free_story' : QUESTIONS[step.index].id;
      void say(`${t[QUESTION_KEY[q]]} ${t.tapMic}`);
    }
    if (step.name === 'processing') void say(t.processing);
    if (step.name === 'correction') void say(t.correctionPrompt);
    if (step.name === 'error') void say(t.processingError);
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
        if (step.afterVersion === 0) await say(t.readbackIntro);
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
    const poll = window.setInterval(check, 4000);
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
  useEffect(() => {
    if (section) void playClip(section.tts);
  }, [section?.section, readback?.version_number]); // eslint-disable-line react-hooks/exhaustive-deps

  async function chooseLanguage(code: string) {
    setLang(code);
    const info = languageInfo(code)!;
    await speak(info.greeting, info.bcp47);
    setStep({ name: 'consent' });
  }

  async function agree() {
    stopSpeaking();
    const s = await api('POST', '/api/sessions', { json: { language_code: lang, demo_case_id: caseId } });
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
        <h1 className="text-center text-[28px] font-semibold leading-snug text-navy-900">
          {['ta', 'hi', 'or', 'en'].map((c) => (
            <span key={c} className="block">
              {stringsFor(c).t.chooseLanguage}
            </span>
          ))}
        </h1>
        <div className="grid w-full grid-cols-3 gap-4">
          {LANGUAGES.map((l) => (
            <button
              key={l.code}
              onClick={() => chooseLanguage(l.code)}
              onFocus={() => speak(l.greeting, l.bcp47)}
              className={`flex aspect-square flex-col items-center justify-center gap-2 rounded-3xl bg-white p-3 shadow-sm ring-2 transition
                hover:ring-navy-700 focus:outline-none focus-visible:ring-4 focus-visible:ring-saffron-500
                ${demoCase?.language === l.code ? 'ring-saffron-500' : 'ring-navy-100'}`}
            >
              <span className="text-[34px] font-semibold leading-tight text-navy-900">{l.native}</span>
              <span className="text-[18px] text-navy-700">{l.english}</span>
            </button>
          ))}
        </div>
      </>
    );
  } else if (step.name === 'consent') {
    body = (
      <>
        <Icon>🎙️</Icon>
        <Prompt text={t.consent} />
        <SpeakerButton label={t.replay} onClick={() => say(t.consent)} />
        <div className="mt-auto flex w-full flex-col gap-4">
          <BigButton tone="confirm" icon="✓" onClick={agree}>
            {t.agree}
          </BigButton>
          <BigButton tone="quiet" icon="✕" onClick={() => setStep({ name: 'declined' })}>
            {t.decline}
          </BigButton>
        </div>
      </>
    );
  } else if (step.name === 'declined') {
    body = (
      <>
        <Icon>🙏</Icon>
        <Prompt text={t.declined} />
        <BigButton tone="quiet" icon="←" onClick={() => setStep({ name: 'consent' })} className="mt-auto">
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
        <Prompt text={prompt} />
        <SpeakerButton label={t.replay} onClick={() => say(`${prompt} ${t.tapMic}`)} />
        {demoCase && !seedHas && (
          <p className="rounded-lg bg-saffron-100 px-4 py-2 text-base text-navy-900">
            Demo: this seed case has no answer here. Tap Skip.
          </p>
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
          {step.index === 0 && !step.free && (
            <button
              onClick={() => setStep({ name: 'question', index: 0, free: true })}
              className="mt-4 w-full rounded-2xl py-3 text-[24px] text-navy-700 underline decoration-saffron-500 decoration-2 underline-offset-4"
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
        <div className="relative my-10 flex h-56 w-56 items-center justify-center">
          <span className="breathe absolute inset-0 rounded-full bg-saffron-500" />
          <span className="breathe absolute inset-8 rounded-full bg-navy-700" style={{ animationDelay: '0.8s' }} />
          <span className="relative text-6xl" aria-hidden>✍️</span>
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
        <h2 className="text-[28px] font-semibold text-navy-700">{label}</h2>
        <p className="w-full rounded-3xl bg-white p-6 text-[28px] leading-relaxed text-navy-950 shadow-sm">{text}</p>
        <SpeakerButton label={t.replay} onClick={() => playClip(section.tts)} />
        <div className="mt-auto grid w-full grid-cols-2 gap-4">
          <BigButton tone="confirm" icon="✓" onClick={confirmSection}>
            {t.correct}
          </BigButton>
          <BigButton tone="change" icon="✎" onClick={() => setStep({ name: 'correction', index: step.index })}>
            {t.change}
          </BigButton>
        </div>
      </>
    );
  } else if (step.name === 'correction' && readback) {
    const s = readback.sections[step.index];
    const hasScript = !!demoCase && s.section === 'incident_date_time' && caseId === '2-tamil-chain';
    body = (
      <>
        <h2 className="text-[28px] font-semibold text-navy-700">{sectionLabel(speakLang, s.section)}</h2>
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
          <BigButton tone="quiet" icon="←" className="mt-4" onClick={() => setStep({ name: 'readback', index: step.index })}>
            {t.back}
          </BigButton>
        </div>
      </>
    );
  } else if (step.name === 'confirmation') {
    body = (
      <>
        <Icon>✅</Icon>
        <Prompt text={t.confirmation} />
        <div className="w-full rounded-3xl bg-white p-6 text-center shadow-sm">
          <p className="text-[24px] text-navy-700">{t.yourReference}</p>
          <p className="mt-2 font-mono text-[40px] font-bold tracking-wider text-navy-950">{step.reference}</p>
        </div>
        <SpeakerButton
          label={t.replay}
          onClick={() => say(`${t.confirmation} ${t.yourReference} ${step.reference.split('').join(' ')}`)}
        />
        <BigButton icon="🏠" onClick={reset} className="mt-auto">
          {t.finish}
        </BigButton>
      </>
    );
  } else if (step.name === 'error') {
    body = (
      <>
        <Icon>🙏</Icon>
        <Prompt text={t.processingError} />
        <BigButton icon="🏠" onClick={reset} className="mt-auto">
          {t.finish}
        </BigButton>
      </>
    );
  }

  return (
    <div className="flex min-h-full flex-col">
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
      <header className="flex items-center justify-between px-6 pt-5">
        <span className="text-[22px] font-bold tracking-tight text-navy-900">
          Nyaya<span className="text-saffron-600">Voice</span>
        </span>
        {step.name !== 'language' && (
          <span className="flex items-center gap-2 text-[20px] text-navy-700">
            {languageInfo(lang)?.native}
            {fallback && (
              <span className="rounded bg-saffron-100 px-2 py-0.5 text-sm" title="Prompts in this language arrive in Phase 6">
                English prompts
              </span>
            )}
          </span>
        )}
      </header>
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center gap-6 px-6 py-6">{body}</main>
    </div>
  );
}

function Prompt({ text }: { text: string }) {
  return <p className="text-center text-[30px] font-medium leading-snug text-navy-950">{text}</p>;
}
function Icon({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-6 text-[72px]" aria-hidden>
      {children}
    </div>
  );
}
function Progress({ current, total }: { current: number; total: number }) {
  return (
    <div className="flex gap-2" aria-label={`${current} / ${total}`}>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={`h-3 w-10 rounded-full ${i < current ? 'bg-saffron-500' : 'bg-navy-100'}`} />
      ))}
    </div>
  );
}
