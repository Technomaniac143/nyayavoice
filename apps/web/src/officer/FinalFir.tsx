// Final FIR view (SRS-O-010). It shows the master hash and the per-segment SHA-256 of the
// original audio, so the written record can be traced back to what was said. It is printable.
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { languageInfo, sectionLabel, SECTION_ORDER, type FieldName } from '@nyaya/shared';
import { api } from '../api';
import { SourceTag } from '../components/ui';

export function FinalFir({ token }: { token: string }) {
  const { id } = useParams();
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    api('GET', `/api/officer/statements/${id}/final`, { token })
      .then(setD)
      .catch(() => setErr('This statement has not been approved yet.'));
  }, [id, token]);
  if (err) return <main className="p-6">{err}</main>;
  if (!d) return <main className="p-6">Loading…</main>;
  const lang = languageInfo(d.session.language_code);

  return (
    <main className="mx-auto max-w-3xl space-y-6 bg-white p-8 shadow-sm print:shadow-none">
      <div className="no-print flex justify-between text-sm">
        <Link to={`/officer/statements/${id}`} className="text-navy-700 underline">
          ← Back to review
        </Link>
        <button onClick={() => window.print()} className="rounded bg-navy-800 px-3 py-1 text-white">
          Print
        </button>
      </div>
      <header className="border-b-4 border-saffron-500 pb-4">
        <p className="text-xs uppercase tracking-widest text-slate-500">First Information Report: statement record (prototype)</p>
        <h1 className="font-mono text-2xl font-bold text-navy-900">{d.session.reference_number}</h1>
        <p className="text-sm text-slate-600">
          Station {d.session.station_id} · statement language {lang?.english} ({lang?.native}) · approved by{' '}
          {d.session.approved_by_name} on {new Date(d.session.approved_at).toLocaleString()} · version {d.version_number}
        </p>
      </header>

      {SECTION_ORDER.map((name) => {
        const entries = d.fields.filter((f: any) => f.field_name === name);
        if (!entries.length) return null;
        return (
          <section key={name}>
            <h2 className="text-sm font-semibold uppercase tracking-wide text-navy-700">{sectionLabel('en', name as FieldName)}</h2>
            {entries.map((f: any) => (
              <div key={f.id} className="mt-1">
                <p className="text-[15px] text-slate-900">{f.english_text}</p>
                <p className="text-sm text-slate-600">
                  {lang?.english} (verbatim): “{f.verbatim_text}”
                </p>
                <SourceTag source={f.source_tag} edited={f.edited_by_officer} />
              </div>
            ))}
          </section>
        );
      })}

      <section className="rounded-lg bg-navy-50 p-4">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-navy-900">Audio evidence (SHA-256, computed before any AI processing)</h2>
        <p className="mt-2 text-xs text-slate-600">Master hash (over the ordered segment hashes)</p>
        <code className="block break-all font-mono text-sm text-navy-950">{d.session.master_audio_sha256}</code>
        <table className="mt-3 w-full text-left text-xs">
          <thead className="text-slate-500">
            <tr>
              <th className="py-1 pr-2">#</th>
              <th className="pr-3">Segment</th>
              <th>SHA-256</th>
              <th>Hashed at</th>
            </tr>
          </thead>
          <tbody>
            {d.segments.map((s: any, i: number) => (
              <tr key={s.id} className="border-t border-navy-100 align-top">
                <td className="py-1">{i + 1}</td>
                <td className="pr-3">{s.kind === 'correction' ? 'correction' : s.question_id}</td>
                <td>
                  <code className="break-all font-mono">{s.sha256}</code>
                </td>
                <td className="whitespace-nowrap">{new Date(s.hashed_at).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </main>
  );
}
