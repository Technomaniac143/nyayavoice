// Clearly shows that Demo Mode is active (SRS-D-004), and lets the presenter pick a seed case.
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
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 bg-saffron-500 px-4 py-2 text-sm text-navy-950">
      <span className="rounded bg-navy-950 px-2 py-0.5 text-xs font-bold tracking-widest text-saffron-500">DEMO MODE</span>
      <span className="hidden sm:inline">Mocked speech and LLM. No keys, no Agora.</span>
      <label className="flex items-center gap-2">
        <span className="font-semibold">Case</span>
        <select
          value={caseId ?? ''}
          onChange={(e) => onCase(e.target.value || null)}
          className="max-w-[16rem] rounded border border-navy-900/30 bg-white px-2 py-1"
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
          <input type="checkbox" checked={recognise} onChange={(e) => onRecognise(e.target.checked)} />
          Browser speech recognition (sends audio to browser vendor)
        </label>
      )}
    </div>
  );
}
