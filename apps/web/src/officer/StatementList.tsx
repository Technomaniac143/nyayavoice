// Pending statements with language, time received and flag counts (SRS-O-002). Phone and ID
// numbers are masked server-side (SRS-O-003).
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { languageInfo, type FlagType, type WsMessage } from '@nyaya/shared';
import { api, wsUrl } from '../api';
import { FlagChip } from '../components/ui';

interface Row {
  id: string;
  reference_number: string;
  language_code: string;
  status: string;
  submitted_at: string;
  demo_case_id: string | null;
  flag_count: number;
  flag_types: Partial<Record<FlagType, number>> | null;
  summary: string | null;
}

export function StatementList({ token }: { token: string }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const load = () => api<Row[]>('GET', '/api/officer/statements', { token }).then(setRows);
  useEffect(() => {
    void load();
    const ws = new WebSocket(wsUrl(token));
    ws.onmessage = (e) => (JSON.parse(e.data) as WsMessage).type === 'statement_submitted' && void load();
    return () => ws.close();
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <main className="mx-auto max-w-6xl p-6">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Station queue</p>
          <h1 className="text-2xl font-semibold text-ink">Statements</h1>
        </div>
        {rows && <p className="tabular text-sm text-ink-soft">{rows.filter((x) => x.status === 'submitted').length} awaiting review · {rows.filter((x) => x.status === 'approved').length} approved</p>}
      </div>
      {!rows ? (
        <p>Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-ink-soft">No statements yet. Run <code>npm run seed</code> or complete one on the kiosk.</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-card shadow-[0_12px_40px_-30px_rgb(29_33_48/0.5)] ring-1 ring-line">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line bg-paper/70 text-[11px] uppercase tracking-[0.08em] text-ink-soft">
              <tr>
                <th className="px-4 py-3">Reference</th>
                <th className="px-4 py-3">Language</th>
                <th className="px-4 py-3">Received</th>
                <th className="px-4 py-3">Flags</th>
                <th className="px-4 py-3">Summary (masked)</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-line hover:bg-paper">
                  <td className="px-4 py-3">
                    <Link className="whitespace-nowrap font-mono text-[13px] font-medium text-indigo underline decoration-line-strong underline-offset-4 hover:decoration-indigo" to={`/officer/statements/${r.id}`}>
                      {r.reference_number}
                    </Link>
                    {r.demo_case_id && <div className="text-[11px] text-ink-soft">demo: {r.demo_case_id}</div>}
                  </td>
                  <td className="px-4 py-3">
                    {languageInfo(r.language_code)?.native} <span className="text-ink-soft">({languageInfo(r.language_code)?.english})</span>
                  </td>
                  <td className="tabular whitespace-nowrap px-4 py-3 text-ink-soft">{r.submitted_at ? new Date(r.submitted_at).toLocaleString() : '—'}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {Object.entries(r.flag_types ?? {}).map(([t, n]) => (
                        <FlagChip key={t} type={t as FlagType} count={n} />
                      ))}
                      {!r.flag_count && <span className="text-ink-faint">none</span>}
                    </div>
                  </td>
                  <td className="max-w-md px-4 py-3 text-ink-soft">{r.summary ?? '—'}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${
                        r.status === 'approved' ? 'bg-leaf-soft text-leaf-deep' : 'bg-marigold-soft text-marigold-deep'
                      }`}
                    >
                      {r.status === 'submitted' ? 'awaiting review' : r.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
