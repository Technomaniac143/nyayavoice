import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { FlagType } from '@nyaya/shared';
import { IconMic, IconSpeaker } from './icons';

// ---------- Kiosk controls: large, high contrast, icon plus label (SRS-C-012, SRS-C-013)

type Tone = 'primary' | 'confirm' | 'change' | 'quiet';
const TONES: Record<Tone, string> = {
  primary: 'bg-indigo text-white shadow-[0_2px_0_var(--color-indigo-deep)] hover:bg-indigo-deep',
  confirm: 'bg-leaf text-white shadow-[0_2px_0_var(--color-leaf-deep)] hover:bg-leaf-deep',
  change: 'bg-marigold text-ink shadow-[0_2px_0_var(--color-marigold-deep)] hover:brightness-95',
  quiet: 'bg-card text-ink ring-1 ring-line-strong hover:bg-paper hover:ring-ink-soft',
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
      className={`flex min-h-[84px] w-full items-center justify-center gap-3 rounded-2xl px-6 py-4 text-[26px] font-semibold
        transition active:translate-y-px disabled:opacity-40 ${TONES[tone]} ${className}`}
    >
      {icon && <span className="h-8 w-8 shrink-0 [&>svg]:h-full [&>svg]:w-full">{icon}</span>}
      <span>{children}</span>
    </button>
  );
}

/** Microphone, 176 px (SRS-C-005: at least 120 px). While recording it becomes the Done button. */
export function MicButton({ recording, onClick, label, disabled }: { recording: boolean; onClick: () => void; label: string; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={`relative flex h-44 w-44 items-center justify-center rounded-full text-white transition disabled:opacity-50
        ${recording ? 'pulse-ring bg-marigold text-ink' : 'bg-indigo shadow-[0_10px_30px_-10px_var(--color-indigo)] hover:bg-indigo-deep'}`}
    >
      <span className="absolute inset-2 rounded-full ring-2 ring-white/25" aria-hidden />
      {recording ? (
        <span className="flex flex-col items-center gap-2">
          <span className="block h-11 w-11 rounded-xl bg-ink" aria-hidden />
          <span className="text-[24px] font-semibold">{label}</span>
        </span>
      ) : (
        <IconMic className="h-20 w-20" strokeWidth={1.8} />
      )}
    </button>
  );
}

export function SpeakerButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      className="inline-flex h-14 items-center gap-2.5 rounded-full bg-card px-5 text-[22px] font-medium text-indigo ring-1 ring-line transition hover:ring-indigo"
    >
      <IconSpeaker className="h-7 w-7" />
      <span>{label}</span>
    </button>
  );
}

// ---------- Officer flag chips (SRS-O-006): red inconsistency, amber assumption, blue missing, grey allegation

export const FLAG_STYLE: Record<FlagType, { cls: string; dot: string; label: string }> = {
  INCONSISTENCY: { cls: 'bg-red-50 text-red-800 ring-red-200', dot: 'bg-red-500', label: 'Inconsistency' },
  ASSUMPTION: { cls: 'bg-amber-50 text-amber-900 ring-amber-200', dot: 'bg-amber-500', label: 'Assumption' },
  MISSING: { cls: 'bg-sky-50 text-sky-800 ring-sky-200', dot: 'bg-sky-500', label: 'Missing' },
  ALLEGATION_VS_FACT: { cls: 'bg-stone-100 text-stone-700 ring-stone-200', dot: 'bg-stone-400', label: 'Allegation' },
};

export function FlagChip({ type, count, title }: { type: FlagType; count?: number; title?: string }) {
  const s = FLAG_STYLE[type];
  return (
    <span title={title} className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${s.cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} aria-hidden />
      {s.label}
      {count !== undefined && count > 1 && <span className="tabular opacity-70">×{count}</span>}
    </span>
  );
}

export function SourceTag({ source, edited }: { source: string; edited?: boolean }) {
  const map: Record<string, string> = {
    complainant_verbatim: 'bg-leaf-soft text-leaf-deep',
    complainant_paraphrased: 'bg-paper text-ink-soft ring-1 ring-line',
    ai_inferred: 'bg-amber-50 text-amber-900 ring-1 ring-amber-200',
  };
  return (
    <span className="inline-flex flex-wrap gap-1">
      <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${map[source] ?? ''}`}>{source.replace(/_/g, ' ')}</span>
      {edited && <span className="rounded-md bg-violet-50 px-1.5 py-0.5 text-[11px] font-semibold text-violet-800 ring-1 ring-violet-200">officer edit</span>}
    </span>
  );
}

export function Hash({ value, short = true }: { value: string | null | undefined; short?: boolean }) {
  if (!value) return <span className="text-ink-faint">—</span>;
  return (
    <code title={value} className="break-all font-mono text-[11px] text-ink-soft">
      {short ? `${value.slice(0, 10)}…${value.slice(-6)}` : value}
    </code>
  );
}
