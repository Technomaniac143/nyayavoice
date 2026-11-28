import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type AppConfig } from '../api';
import { OfficerShell, STATUS_LABEL, fmtTime, langName, useOfficerGuard } from './common';

interface Row {
  id: string;
  reference: string;
  language: string;
  status: string;
  created_at: string;
  is_demo: boolean;
  phone: string | null;
  id_number: string | null;
  flag_count: number;
}

export default function List({ config, onConfig }: { config: AppConfig; onConfig: (c: AppConfig) => void }) {
  const token = useOfficerGuard();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!token) return;
    const load = () => api<Row[]>('/officer/statements', { token }).then(setRows).catch((e) => setError(e.message));
    load();
    const id = setInterval(load, 10000);
    return () => clearInterval(id);
  }, [token]);

  return (
    <OfficerShell config={config} onConfig={onConfig}>
      <h1 className="text-2xl font-semibold text-[var(--nv-navy)] mb-4">Statements</h1>
      {error && <p className="text-red-700">{error}</p>}
      <div className="overflow-x-auto bg-white rounded-xl border border-[var(--nv-line)]">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-slate-600">
            <tr>
              <th className="px-4 py-3">Reference</th>
              <th className="px-4 py-3">Language</th>
              <th className="px-4 py-3">Received</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Flags</th>
              <th className="px-4 py-3">Phone</th>
              <th className="px-4 py-3">ID number</th>
            </tr>
          </thead>
          <tbody>
            {rows?.map((r) => (
              <tr key={r.id} className="border-t border-[var(--nv-line)] hover:bg-amber-50/40">
                <td className="px-4 py-3 font-mono">
                  <Link to={`/officer/s/${r.id}`} className="text-[var(--nv-navy)] font-semibold underline-offset-2 hover:underline">
                    {r.reference}
                  </Link>
                  {r.is_demo && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">DEMO</span>}
                </td>
                <td className="px-4 py-3">{langName(config, r.language)}</td>
                <td className="px-4 py-3 tabular-nums">{fmtTime(r.created_at)}</td>
                <td className="px-4 py-3">
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${r.status === 'approved' ? 'bg-emerald-100 text-emerald-800' : r.status === 'error' ? 'bg-red-100 text-red-800' : 'bg-slate-100 text-slate-700'}`}>
                    {STATUS_LABEL[r.status] ?? r.status}
                  </span>
                </td>
                <td className="px-4 py-3 tabular-nums">{r.flag_count ? <span className="font-semibold text-amber-800">{r.flag_count}</span> : '0'}</td>
                <td className="px-4 py-3 font-mono text-slate-600">{r.phone ?? '—'}</td>
                <td className="px-4 py-3 font-mono text-slate-600">{r.id_number ?? '—'}</td>
              </tr>
            ))}
            {rows?.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                  No statements yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-slate-500">Phone and ID numbers are masked by the server. Every view is logged.</p>
    </OfficerShell>
  );
}
