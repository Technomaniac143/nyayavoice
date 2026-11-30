// One answer = one segment (core technique 2). Tap the mic to start, then tap Done.
// The captured blob is kept in memory until the upload succeeds, so a network drop never
// loses it and the complainant can retry (SRS-C-016). A denied mic gets a spoken and visual
// message with Retry (SRS-C-015).
import { useEffect, useRef, useState } from 'react';
import { speak } from '../audio/speak';
import { MicrophoneUnavailableError, type CaptureTransport, type CapturedSegment } from '../capture/CaptureTransport';
import { BigButton, MicButton } from '../components/ui';
import type { KioskStrings } from '../i18n/strings';

type State = 'idle' | 'recording' | 'saving' | 'mic_error' | 'net_error';

export function Recorder({
  capture,
  t,
  speakLang,
  bcp47,
  recognise,
  upload,
  onSkip,
  seedAudio,
}: {
  capture: CaptureTransport;
  t: KioskStrings;
  speakLang: string;
  bcp47: string;
  recognise: boolean;
  upload: (seg: CapturedSegment) => Promise<void>;
  onSkip?: () => void;
  /** Demo Mode: load this case's sample audio instead of speaking (SRS-D-001). */
  seedAudio?: () => Promise<CapturedSegment>;
}) {
  const [state, setState] = useState<State>('idle');
  const [elapsed, setElapsed] = useState(0);
  const pending = useRef<CapturedSegment | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => {
    window.clearInterval(timer.current);
    capture.cancel();
  }, [capture]);

  async function send(seg: CapturedSegment) {
    pending.current = seg;
    setState('saving');
    try {
      await upload(seg);
      pending.current = null;
    } catch {
      setState('net_error');
      void speak(t.networkDrop, speakLang);
    }
  }

  async function onMic() {
    if (state === 'recording') {
      window.clearInterval(timer.current);
      const seg = await capture.stop();
      await send(seg);
      return;
    }
    try {
      await capture.start({ lang: bcp47, recognise });
      setElapsed(0);
      const t0 = Date.now();
      timer.current = window.setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 500);
      setState('recording');
    } catch (e) {
      if (e instanceof MicrophoneUnavailableError) {
        setState('mic_error');
        void speak(t.micDenied, speakLang);
      } else throw e;
    }
  }

  if (state === 'mic_error' || state === 'net_error') {
    return (
      <div className="flex w-full flex-col items-center gap-6">
        <p role="alert" className="rounded-2xl bg-saffron-100 p-6 text-center text-[26px] text-navy-900">
          {state === 'mic_error' ? t.micDenied : t.networkDrop}
        </p>
        <BigButton
          icon="↻"
          onClick={() => (state === 'net_error' && pending.current ? send(pending.current) : setState('idle'))}
        >
          {t.retry}
        </BigButton>
      </div>
    );
  }

  return (
    <div className="flex w-full flex-col items-center gap-6">
      <MicButton recording={state === 'recording'} onClick={onMic} label={t.done} disabled={state === 'saving'} />
      <p className="h-10 text-[24px] text-navy-700" aria-live="polite">
        {state === 'recording' && `${t.recording} ${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`}
        {state === 'saving' && t.saving}
      </p>
      {state === 'idle' && seedAudio && (
        <button
          onClick={async () => send(await seedAudio())}
          className="rounded-full border-2 border-dashed border-saffron-500 px-5 py-2 text-lg text-navy-800 hover:bg-saffron-100"
        >
          ▶ Use seed audio (demo)
        </button>
      )}
      {state === 'idle' && onSkip && (
        <BigButton tone="quiet" icon="⏭" onClick={onSkip}>
          {t.skip}
        </BigButton>
      )}
    </div>
  );
}
