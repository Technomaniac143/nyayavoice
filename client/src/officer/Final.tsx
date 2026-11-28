import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { FIELD_KEYS, FIELD_LABELS, LIST_KEYS, type AppConfig, type FieldValue } from '../api';
import { speak, stopSpeaking } from '../audio';
import { t, type StrKey } from '../i18n';
import { OfficerShell, fmtTime, langName, useOfficerGuard } from './common';
import { useDetail } from './Detail';

export default function Final({ config, onConfig }: { config: AppConfig; onConfig: (c: AppConfig) => void }) {
  const token = useOfficerGuard();
  const { id } = useParams();
  const { data, error } = useDetail(id, token);
  const [reading, setReading] = useState(false);
  const cancelRead = useRef(false);

  if (error) return <OfficerShell config={config} onConfig={onConfig}><p className="text-red-700">{error}</p></OfficerShell>;
  if (!data || !data.fields) return <OfficerShell config={config} onConfig={onConfig}><p>Loading…</p></OfficerShell>;
  const st = data.statement;
  const lang = config.languages.find((l) => l.code === st.language)!;

  async function readBack() {
    if (reading) {
      cancelRead.current = true;
      stopSpeaking();
      setReading(false);
      return;
    }
    cancelRead.current = false;
    setReading(true);
    for (const sec of data!.readback) {
      if (cancelRead.current) break;
      await speak(t(st.language, `sec_${sec.key}` as StrKey), lang.code, lang.browserCode);
      if (cancelRead.current) break;
      await speak(sec.text, lang.code, lang.browserCode);
    }
    setReading(false);
  }

  const originals = data.answers.filter((a) => a.kind === 'original');
  const corrections = data.answers.filter((a) => a.kind === 'correction');

  return (
    <OfficerShell config={config} onConfig={onConfig}>
      <div className="flex flex-wrap gap-3 mb-4 print:hidden">
        <Link to={`/officer/s/${st.id}`} className="text-sm text-slate-500 hover:underline self-center">
          ← Back to review
        </Link>
        <button onClick={readBack} className="ml-auto rounded-lg bg-[var(--nv-saffron)] text-[var(--nv-navy)] px-4 py-2 text-sm font-semibold">
          {reading ? 'Stop read-back' : `Read back to complainant (${lang.english})`}
        </button>
        <button onClick={() => window.print()} className="rounded-lg bg-[var(--nv-navy)] text-white px-4 py-2 text-sm font-semibold">
          Print
        </button>
      </div>

      <article className="mx-auto max-w-3xl bg-white border border-[var(--nv-line)] rounded-xl p-8 print:border-0 print:p-0">
        <header className="border-b border-slate-300 pb-4 mb-4">
          <p className="text-xs uppercase tracking-widest text-slate-500">First Information Report — prototype record</p>
          <h1 className="text-2xl font-semibold font-mono">{st.reference}</h1>
          <p className="text-sm text-slate-600">
            Statement language: {langName(config, st.language)} · received {fmtTime(st.created_at)}
          </p>
          {data.approval ? (
            <p className="text-sm text-emerald-800 font-medium mt-1">
              Approved by {data.approval.officer_name} on {fmtTime(data.approval.created_at)}
            </p>
          ) : (
            <p className="text-sm text-amber-800 font-medium mt-1">Not yet approved</p>
          )}
          {st.is_demo && <p className="text-xs font-bold text-amber-700 mt-1">DEMO DATA — NOT A REAL COMPLAINT</p>}
        </header>

        <dl className="flex flex-col gap-4">
          {FIELD_KEYS.map((key) => {
            const raw = data.fields![key];
            const values: FieldValue[] = LIST_KEYS.includes(key) ? (raw as FieldValue[]) : raw ? [raw as FieldValue] : [];
            return (
              <div key={key}>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">{FIELD_LABELS[key]}</dt>
                <dd className="text-[15px]">
                  {values.length === 0 ? (
                    <span className="text-slate-400">Not stated</span>
                  ) : (
                    values.map((v, i) => (
                      <p key={i}>
                        {v.value}
                        {v.officer_edited && <span className="ml-2 text-[10px] font-semibold text-violet-700">[officer edit]</span>}
                        {v.audio_timestamp && <span className="ml-2 text-[10px] text-slate-400">audio {v.audio_timestamp}</span>}
                      </p>
                    ))
                  )}
                </dd>
              </div>
            );
          })}
        </dl>

        <section className="mt-6 border-t border-slate-300 pt-4">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">Integrity</h2>
          <p className="text-xs text-slate-600 mb-2">
            SHA-256 of each original audio recording, computed on the server over the stored bytes. Recompute with <code>sha256sum</code> to verify.
          </p>
          <ul className="font-mono text-[11px] break-all flex flex-col gap-1">
            {[...originals, ...corrections].map((a) => (
              <li key={a.recording_id}>
                <span className="text-slate-500">{a.kind === 'correction' ? `correction:${a.question_key}` : a.question_key}</span> {a.sha256}
              </li>
            ))}
          </ul>
          <p className="font-mono text-[11px] break-all mt-3">
            <span className="text-slate-500">FIR version v{data.version?.version} hash</span> {data.version?.hash}
          </p>
          <p className={`text-xs mt-1 font-medium ${data.chain.valid ? 'text-emerald-800' : 'text-red-700'}`}>
            {data.chain.valid ? `Version history intact (${data.versions.length} versions, hash-chained).` : `Version history broken at v${data.chain.brokenAt}.`}
          </p>
        </section>
      </article>
    </OfficerShell>
  );
}
