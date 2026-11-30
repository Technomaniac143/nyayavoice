import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { FlagType } from '@nyaya/shared';

// ---------- Kiosk controls: large, high contrast, icon plus label (SRS-C-012, SRS-C-013)

type Tone = 'primary' | 'confirm' | 'change' | 'quiet';
const TONES: Record<Tone, string> = {
  primary: 'bg-navy-800 text-white hover:bg-navy-700 focus-visible:ring-saffron-500',
  confirm: 'bg-emerald-700 text-white hover:bg-emerald-600 focus-visible:ring-emerald-300',
  change: 'bg-saffron-500 text-navy-950 hover:bg-saffron-600 focus-visible:ring-navy-700',
  quiet: 'bg-white text-navy-900 border-2 border-navy-100 hover:border-navy-700 focus-visible:ring-saffron-500',
};

export function BigButton({
  tone = 'primary',
  icon,
  children,
  className = '',
  ...rest
}: { tone?: Tone; icon?: ReactNode; children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...rest}
      className={`flex min-h-20 w-full items-center justify-center gap-4 rounded-3xl px-6 py-4 text-[26px] font-semibold
        shadow-sm transition focus:outline-none focus-visible:ring-4 disabled:opacity-40 ${TONES[tone]} ${className}`}
    >
      {icon && <span className="text-[34px] leading-none" aria-hidden>{icon}</span>}
      <span>{children}</span>
    </button>
  );
}

/** Microphone button, at least 120 px (SRS-C-005). It turns into a Done button while recording. */
export function MicButton({ recording, onClick, label, disabled }: { recording: boolean; onClick: () => void; label: string; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={`relative flex h-44 w-44 items-center justify-center rounded-full text-white shadow-lg transition
        focus:outline-none focus-visible:ring-8 focus-visible:ring-saffron-500/50 disabled:opacity-40
        ${recording ? 'pulse-ring bg-saffron-600' : 'bg-navy-800 hover:bg-navy-700'}`}
    >
      {recording ? (
        <span className="flex flex-col items-center gap-1">
          <span className="block h-12 w-12 rounded-lg bg-white" aria-hidden />
          <span className="text-[24px] font-semibold">{label}</span>
        </span>
      ) : (
        <svg viewBox="0 0 24 24" className="h-20 w-20" fill="currentColor" aria-hidden>
          <path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z" />
        </svg>
      )}
    </button>
  );
}

export function SpeakerButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      className="flex h-16 items-center gap-3 rounded-full bg-white px-5 text-[24px] text-navy-800 shadow-sm ring-1 ring-navy-100 hover:ring-navy-700 focus:outline-none focus-visible:ring-4 focus-visible:ring-saffron-500"
    >
      <svg viewBox="0 0 24 24" className="h-8 w-8" fill="currentColor" aria-hidden>
        <path d="M3 10v4h4l5 5V5L7 10H3Zm13.5 2A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4Zm-2.5-9v2.06a7 7 0 0 1 0 13.88V21a9 9 0 0 0 0-18Z" />
      </svg>
      <span>{label}</span>
    </button>
  );
}

// ---------- Officer flag chips (SRS-O-006): red inconsistency, amber assumption, blue missing, grey allegation

export const FLAG_STYLE: Record<FlagType, { cls: string; label: string }> = {
  INCONSISTENCY: { cls: 'bg-red-100 text-red-800 ring-red-300', label: 'Inconsistency' },
  ASSUMPTION: { cls: 'bg-amber-100 text-amber-900 ring-amber-300', label: 'Assumption' },
  MISSING: { cls: 'bg-sky-100 text-sky-800 ring-sky-300', label: 'Missing' },
  ALLEGATION_VS_FACT: { cls: 'bg-slate-200 text-slate-700 ring-slate-300', label: 'Allegation' },
};

export function FlagChip({ type, count, title }: { type: FlagType; count?: number; title?: string }) {
  const s = FLAG_STYLE[type];
  return (
    <span title={title} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${s.cls}`}>
      {s.label}
      {count !== undefined && count > 1 && <span>×{count}</span>}
    </span>
  );
}

export function SourceTag({ source, edited }: { source: string; edited?: boolean }) {
  const map: Record<string, string> = {
    complainant_verbatim: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
    complainant_paraphrased: 'bg-navy-100 text-navy-800 ring-navy-100',
    ai_inferred: 'bg-amber-50 text-amber-900 ring-amber-300',
  };
  return (
    <span className="inline-flex flex-wrap gap-1">
      <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ring-1 ${map[source] ?? ''}`}>{source.replace(/_/g, ' ')}</span>
      {edited && <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[11px] font-semibold text-purple-800 ring-1 ring-purple-300">officer edit</span>}
    </span>
  );
}

export function Hash({ value, short = true }: { value: string | null | undefined; short?: boolean }) {
  if (!value) return <span className="text-slate-400">—</span>;
  return (
    <code title={value} className="break-all font-mono text-[11px] text-slate-600">
      {short ? `${value.slice(0, 12)}…${value.slice(-6)}` : value}
    </code>
  );
}
