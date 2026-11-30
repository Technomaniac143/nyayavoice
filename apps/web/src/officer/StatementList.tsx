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
      <h1 className="mb-4 text-2xl font-bold text-navy-900">Statements</h1>
      {!rows ? (
        <p>Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-slate-600">No statements yet. Run <code>npm run seed</code> or complete one on the kiosk.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-100 text-xs uppercase tracking-wide text-slate-600">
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
                <tr key={r.id} className="border-t border-slate-100 hover:bg-navy-50">
                  <td className="px-4 py-3">
                    <Link className="font-mono font-semibold text-navy-800 underline" to={`/officer/statements/${r.id}`}>
                      {r.reference_number}
                    </Link>
                    {r.demo_case_id && <div className="text-[11px] text-slate-500">demo: {r.demo_case_id}</div>}
                  </td>
                  <td className="px-4 py-3">
                    {languageInfo(r.language_code)?.native} <span className="text-slate-500">({languageInfo(r.language_code)?.english})</span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">{r.submitted_at ? new Date(r.submitted_at).toLocaleString() : '—'}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {Object.entries(r.flag_types ?? {}).map(([t, n]) => (
                        <FlagChip key={t} type={t as FlagType} count={n} />
                      ))}
                      {!r.flag_count && <span className="text-slate-400">none</span>}
                    </div>
                  </td>
                  <td className="max-w-md px-4 py-3 text-slate-700">{r.summary ?? '—'}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                        r.status === 'approved' ? 'bg-emerald-100 text-emerald-800' : 'bg-saffron-100 text-navy-900'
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
