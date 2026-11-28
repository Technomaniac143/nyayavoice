import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, officerSession, type AppConfig, type Flag } from '../api';

export const FLAG_STYLE: Record<Flag['type'], { label: string; cls: string }> = {
  INCONSISTENCY: { label: 'Inconsistency', cls: 'bg-red-100 text-red-800 border-red-300' },
  ASSUMPTION: { label: 'Assumption', cls: 'bg-amber-100 text-amber-900 border-amber-300' },
  MISSING: { label: 'Missing info', cls: 'bg-sky-100 text-sky-900 border-sky-300' },
  ALLEGATION_VS_FACT: { label: 'Allegation vs fact', cls: 'bg-slate-200 text-slate-800 border-slate-300' },
};

export function FlagChip({ type }: { type: Flag['type'] }) {
  const s = FLAG_STYLE[type];
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${s.cls}`}>{s.label}</span>;
}

export const SOURCE_LABEL: Record<string, { label: string; cls: string }> = {
  complainant_verbatim: { label: 'Verbatim', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  complainant_paraphrased: { label: 'Paraphrased', cls: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  ai_inferred: { label: 'AI inferred – not grounded', cls: 'bg-red-50 text-red-800 border-red-200' },
  officer_entered: { label: 'Officer entered', cls: 'bg-violet-50 text-violet-800 border-violet-200' },
};

export function langName(config: AppConfig, code: string) {
  const l = config.languages.find((x) => x.code === code);
  return l ? `${l.english} (${l.native})` : code;
}

export const STATUS_LABEL: Record<string, string> = {
  processing: 'Processing',
  readback: 'Complainant reviewing',
  pending_review: 'Pending review',
  approved: 'Approved',
  error: 'Processing error',
};

export function useOfficerGuard() {
  const nav = useNavigate();
  const token = officerSession.token;
  useEffect(() => {
    if (!token) nav('/officer/login', { replace: true });
  }, [token]);
  return token;
}

export function OfficerShell({
  config,
  onConfig,
  children,
}: {
  config: AppConfig;
  onConfig: (c: AppConfig) => void;
  children: React.ReactNode;
}) {
  const nav = useNavigate();
  async function toggleDemo() {
    const res = await api<Partial<AppConfig>>('/officer/demo', { token: officerSession.token, json: { enabled: !config.demoMode } });
    onConfig({ ...config, ...res });
  }
  return (
    <div className="min-h-dvh bg-[var(--nv-bg)] text-[var(--nv-ink)]">
      <header className="bg-[var(--nv-navy)] text-white print:hidden">
        <div className="mx-auto max-w-[1500px] px-4 py-3 flex flex-wrap items-center gap-4">
          <Link to="/officer" className="text-lg font-semibold">
            NyayaVoice <span className="font-normal text-white/70">· Officer review</span>
          </Link>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <span className="text-white/70">
              Speech: {config.speechProvider} · LLM: {config.llmProvider}
            </span>
            <button
              onClick={toggleDemo}
              className={`rounded-full px-3 py-1 font-semibold ${config.demoMode ? 'bg-[var(--nv-saffron)] text-[var(--nv-navy)]' : 'bg-white/15'}`}
              title="Demo Mode uses seeded data and mocked services (no API keys)"
            >
              Demo Mode: {config.demoMode ? 'ON' : 'off'}
            </button>
            <span>{officerSession.name}</span>
            <button
              onClick={() => {
                officerSession.clear();
                nav('/officer/login');
              }}
              className="underline underline-offset-2"
            >
              Log out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-[1500px] px-4 py-6">{children}</main>
    </div>
  );
}

/** One shared <audio> element that plays a clip [start, end] from a recording. */
export function useClipPlayer(token: string | null) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<{ recordingId: string; start: number; end: number | null } | null>(null);

  useEffect(() => {
    const a = new Audio();
    audio.current = a;
    return () => {
      a.pause();
      a.src = '';
    };
  }, []);

  const stop = useCallback(() => {
    audio.current?.pause();
    setPlaying(null);
  }, []);

  const loaded = useRef<string | null>(null);
  const play = useCallback(
    (recordingId: string, start = 0, end: number | null = null) => {
      const a = audio.current;
      if (!a || !token) return;
      const begin = () => {
        a.currentTime = Math.max(0, start - 0.2);
        a.play().catch(() => setPlaying(null));
      };
      a.ontimeupdate = () => {
        if (end != null && a.currentTime >= end + 0.3) stop();
      };
      a.onended = () => setPlaying(null);
      if (loaded.current !== recordingId) {
        loaded.current = recordingId;
        a.onloadedmetadata = begin;
        a.src = `/api/officer/recordings/${recordingId}/audio?token=${encodeURIComponent(token)}`;
      } else begin();
      setPlaying({ recordingId, start, end });
    },
    [token, stop],
  );

  return { play, stop, playing };
}

export const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export const mmss = (s: number | null | undefined) => {
  if (s == null) return '--:--';
  const t = Math.max(0, Math.floor(s));
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};
