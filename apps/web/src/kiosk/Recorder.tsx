// One answer = one segment (core technique 2). Tap the mic to start, then tap Done.
// - Upload transport: the blob stays in memory until the upload succeeds.
// - Agora transport: "Listening" shows only once the server recorder is in the channel.
// - A network drop (SRS-C-016) or denied mic (SRS-C-015) gets a calm spoken and visual
//   message with Retry. Audio already recorded is kept, and the complainant can repeat the answer.
import { useEffect, useRef, useState } from 'react';
import { speak } from '../audio/speak';
import { MicrophoneUnavailableError, type CaptureTransport, type CapturedSegment } from '../capture/CaptureTransport';
import { BigButton, MicButton } from '../components/ui';
import { IconPlay, IconRetry, IconSkip } from '../components/icons';
import type { KioskStrings } from '../i18n/strings';

type State = 'idle' | 'preparing' | 'recording' | 'saving' | 'mic_error' | 'net_error' | 'repeat';

export function Recorder({
  capture,
  t,
  speakLang,
  bcp47,
  recognise,
  questionId,
  correctionOf,
  upload,
  onDone,
  onSkip,
  seedAudio,
}: {
  capture: CaptureTransport;
  t: KioskStrings;
  speakLang: string;
  bcp47: string;
  recognise: boolean;
  questionId: string;
  correctionOf?: string;
  /** Deliver the segment: upload the blob, or complete the server recording. */
  upload: (seg: CapturedSegment) => Promise<void>;
  /** Called once the answer is safely delivered. */
  onDone: () => void;
  onSkip?: () => void;
  /** Demo Mode: use this case's sample audio instead of speaking (SRS-D-001). */
  seedAudio?: () => Promise<CapturedSegment>;
}) {
  const [state, setState] = useState<State>('idle');
  const [elapsed, setElapsed] = useState(0);
  const pending = useRef<CapturedSegment | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      window.clearInterval(timer.current);
      capture.cancel();
    },
    [capture],
  );

  function netError() {
    setState('net_error');
    void speak(t.networkDrop, speakLang);
  }

  async function send(seg: CapturedSegment) {
    pending.current = seg;
    setState('saving');
    try {
      await upload(seg);
      pending.current = null;
    } catch {
      netError();
      return;
    }
    if (seg.interrupted) {
      // What was recorded is stored, but the connection dropped mid-answer, so ask for it again.
      setState('repeat');
      void speak(t.networkDrop, speakLang);
      return;
    }
    onDone();
  }

  async function onMic() {
    if (state === 'recording') {
      window.clearInterval(timer.current);
      try {
        await send(await capture.stop());
      } catch {
        netError();
      }
      return;
    }
    setState('preparing');
    try {
      await capture.start({ lang: bcp47, recognise, questionId, correctionOf });
    } catch (e) {
      if (e instanceof MicrophoneUnavailableError) {
        setState('mic_error');
        void speak(t.micDenied, speakLang);
      } else netError();
      return;
    }
    setElapsed(0);
    const t0 = Date.now();
    timer.current = window.setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 500);
    setState('recording');
  }

  if (state === 'mic_error' || state === 'net_error' || state === 'repeat') {
    return (
      <div className="flex w-full flex-col items-center gap-6">
        <p role="alert" className="rounded-2xl bg-marigold-soft p-6 text-center text-[26px] font-medium text-ink ring-1 ring-marigold/40">
          {state === 'mic_error' ? t.micDenied : t.networkDrop}
        </p>
        <BigButton
          icon={<IconRetry />}
          onClick={() => (state === 'net_error' && pending.current ? send(pending.current) : setState('idle'))}
        >
          {t.retry}
        </BigButton>
      </div>
    );
  }

  return (
    <div className="flex w-full flex-col items-center gap-6">
      <MicButton
        recording={state === 'recording'}
        onClick={onMic}
        label={t.done}
        disabled={state === 'saving' || state === 'preparing'}
      />
      <p className="tabular h-10 text-[24px] font-medium text-ink-soft" aria-live="polite">
        {state === 'preparing' && t.preparing}
        {state === 'recording' && `${t.recording} ${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`}
        {state === 'saving' && t.saving}
      </p>
      {state === 'idle' && seedAudio && (
        <button
          onClick={async () => send(await seedAudio())}
          className="inline-flex items-center gap-2 rounded-full border-2 border-dashed border-marigold px-5 py-2 text-lg font-medium text-ink hover:bg-marigold-soft"
        >
          <IconPlay className="h-4 w-4" /> Use seed audio (demo)
        </button>
      )}
      {state === 'idle' && onSkip && (
        <BigButton tone="quiet" icon={<IconSkip />} onClick={onSkip} data-action="skip">
          {t.skip}
        </BigButton>
      )}
    </div>
  );
}
