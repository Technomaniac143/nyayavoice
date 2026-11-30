// Shows clearly that Demo Mode is on (SRS-D-004), and lets the presenter pick a seed case.
// Kept quiet and slim, so the kiosk below still reads as the real product.
import type { DemoCaseSummary } from '@nyaya/shared';

export function DemoBanner({
  cases,
  caseId,
  onCase,
  recognise,
  onRecognise,
}: {
  cases: DemoCaseSummary[];
  caseId: string | null;
  onCase: (id: string | null) => void;
  recognise: boolean;
  onRecognise: (v: boolean) => void;
}) {
  return (
    <div className="border-b border-ink/10 bg-ink text-[13px] text-white/80">
      <div className="mx-auto flex max-w-2xl flex-wrap items-center gap-x-4 gap-y-2 px-6 py-2">
        <span className="rounded-full bg-marigold px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.12em] text-ink">Demo mode</span>
        <span className="hidden sm:inline">Mocked speech and LLM. No keys, no Agora.</span>
        <label className="ml-auto flex items-center gap-2">
          <span className="text-white/60">Case</span>
          <select
            value={caseId ?? ''}
            onChange={(e) => onCase(e.target.value || null)}
            className="max-w-[15rem] rounded-md border border-white/15 bg-white/10 px-2 py-1 text-white [&>option]:text-ink"
          >
            <option value="">Live microphone (no script)</option>
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                {c.id}
              </option>
            ))}
          </select>
        </label>
        {!caseId && (
          <label className="flex items-center gap-2" title="Chrome's speech recognition sends audio to the browser vendor's servers. Off by default.">
            <input type="checkbox" checked={recognise} onChange={(e) => onRecognise(e.target.checked)} className="accent-marigold" />
            Browser speech recognition (sends audio to the browser vendor)
          </label>
        )}
      </div>
    </div>
  );
}
