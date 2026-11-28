import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, FIELD_KEYS, FIELD_LABELS, LIST_KEYS, type AppConfig, type FieldKey, type FieldValue, type FirFields, type Flag, type ReadbackSection } from '../api';
import { PencilIcon, PlayIcon } from '../icons';
import { FlagChip, OfficerShell, SOURCE_LABEL, STATUS_LABEL, fmtTime, langName, mmss, useClipPlayer, useOfficerGuard } from './common';

export interface Detail {
  statement: { id: string; reference: string; language: string; status: string; created_at: string; is_demo: boolean; phone: string | null; id_number: string | null };
  consent: { given: number; created_at: string } | null;
  answers: {
    recording_id: string;
    kind: 'original' | 'correction';
    question_key: string;
    sha256: string;
    duration_sec: number | null;
    created_at: string;
    transcript: string | null;
    stt_provider: string | null;
    translation: string | null;
    translation_provider: string | null;
  }[];
  fields: FirFields | null;
  version: { id: string; version: number; hash: string; prev_hash: string | null } | null;
  versions: { id: string; version: number; author: string; reason: string; hash: string; created_at: string }[];
  chain: { valid: boolean; brokenAt: number | null };
  grounding: { grounded: number; total: number } | null;
  flags: Flag[];
  suggestions: { suggestions: { section: string; title: string; reason: string }[]; provider: string } | null;
  corrections: { section: string; recording_id: string; created_at: string }[];
  edits: { field: string; item_index: number | null; old_value: string | null; new_value: string; officer_id: string; officer_name: string; created_at: string }[];
  approval: { officer_name: string; created_at: string; version_id: string } | null;
  readback: ReadbackSection[];
}

const QUESTION_LABEL: Record<string, string> = {
  what: 'What happened',
  when: 'When',
  where: 'Where',
  who: 'Who was involved',
  harm: 'Hurt or taken',
  witnesses: 'Witnesses',
  free: 'Free telling',
};

export function useDetail(id: string | undefined, token: string | null) {
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const reload = () => {
    if (!id || !token) return;
    api<Detail>(`/officer/statements/${id}`, { token }).then(setData).catch((e) => setError(e.message));
  };
  useEffect(reload, [id, token]);
  return { data, error, reload };
}

export default function DetailPage({ config, onConfig }: { config: AppConfig; onConfig: (c: AppConfig) => void }) {
  const token = useOfficerGuard();
  const { id } = useParams();
  const nav = useNavigate();
  const { data, error, reload } = useDetail(id, token);
  const player = useClipPlayer(token);
  const [approving, setApproving] = useState(false);

  if (error) return <OfficerShell config={config} onConfig={onConfig}><p className="text-red-700">{error}</p></OfficerShell>;
  if (!data) return <OfficerShell config={config} onConfig={onConfig}><p>Loading…</p></OfficerShell>;

  const { statement: st } = data;
  const canEdit = st.status !== 'approved';
  const flagsFor = (field: string) => data.flags.filter((f) => f.field === field);

  async function approve() {
    if (!confirm('Approve this FIR? It can no longer be edited after approval.')) return;
    setApproving(true);
    try {
      await api(`/officer/statements/${st.id}/approve`, { token, method: 'POST' });
      nav(`/officer/s/${st.id}/final`);
    } catch (e) {
      alert((e as Error).message);
      setApproving(false);
    }
  }

  return (
    <OfficerShell config={config} onConfig={onConfig}>
      <div className="flex flex-wrap items-start gap-4 mb-5">
        <div>
          <Link to="/officer" className="text-sm text-slate-500 hover:underline">
            ← All statements
          </Link>
          <h1 className="text-2xl font-semibold text-[var(--nv-navy)] font-mono">{st.reference}</h1>
          <p className="text-sm text-slate-600">
            {langName(config, st.language)} · received {fmtTime(st.created_at)} · {STATUS_LABEL[st.status] ?? st.status}
            {st.is_demo && ' · demo case'} · phone {st.phone ?? '—'} · ID {st.id_number ?? '—'} · consent{' '}
            {data.consent ? (data.consent.given ? 'given' : 'refused') : 'not recorded'}
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2 text-xs">
          <Badge ok={data.chain.valid}>{data.chain.valid ? 'History intact (hash chain valid)' : `History tampered at v${data.chain.brokenAt}`}</Badge>
          {data.grounding && (
            <Badge ok={data.grounding.grounded === data.grounding.total}>
              Grounded {data.grounding.grounded}/{data.grounding.total}
            </Badge>
          )}
          <span className="rounded-full bg-slate-100 px-2 py-1">Version {data.version?.version ?? '—'}</span>
          {st.status === 'approved' ? (
            <Link to={`/officer/s/${st.id}/final`} className="rounded-lg bg-emerald-700 text-white px-4 py-2 text-sm font-semibold">
              View final FIR
            </Link>
          ) : (
            <button
              onClick={approve}
              disabled={approving || st.status !== 'pending_review'}
              title={st.status !== 'pending_review' ? 'The complainant has not finished the read-back yet' : ''}
              className="rounded-lg bg-[var(--nv-navy)] text-white px-4 py-2 text-sm font-semibold disabled:opacity-50"
            >
              Approve FIR
            </button>
          )}
        </div>
      </div>

      {player.playing && (
        <div className="sticky top-2 z-10 mb-3 flex items-center gap-3 rounded-lg bg-[var(--nv-navy)] text-white px-4 py-2 text-sm shadow">
          <span className="nv-pulse size-2.5 rounded-full bg-[var(--nv-saffron)]" /> Playing original audio {mmss(player.playing.start)}
          {player.playing.end != null && `–${mmss(player.playing.end)}`}
          <button onClick={player.stop} className="ml-auto underline">
            Stop
          </button>
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-[1fr_1fr_1.35fr]">
        <Column title="Original language (verbatim)">
          {data.answers.map((a) => (
            <AnswerCard key={a.recording_id} a={a} lang={st.language} onPlay={() => player.play(a.recording_id, 0, null)} text={a.transcript} provider={a.stt_provider} />
          ))}
        </Column>
        <Column title="English translation">
          {data.answers.map((a) => (
            <AnswerCard key={a.recording_id} a={a} lang="en" onPlay={() => player.play(a.recording_id, 0, null)} text={a.translation} provider={a.translation_provider} />
          ))}
        </Column>
        <Column title="Structured FIR draft">
          {data.flags.length > 0 && (
            <div className="rounded-lg border border-[var(--nv-line)] bg-white p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">Verification flags (advice only)</p>
              <ul className="flex flex-col gap-2">
                {data.flags.map((f, i) => (
                  <li key={i} className="text-sm">
                    <FlagChip type={f.type} /> <span className="text-slate-500">{FIELD_LABELS[f.field as FieldKey] ?? f.field}:</span> {f.explanation}
                    {f.quote && <span className="block text-xs text-slate-500 mt-0.5">“{f.quote}”</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {data.fields &&
            FIELD_KEYS.map((key) => (
              <FieldBlock
                key={key}
                field={key}
                fields={data.fields!}
                flags={flagsFor(key)}
                canEdit={canEdit}
                token={token}
                statementId={st.id}
                onSaved={reload}
                onPlay={(v) => v.recording_id && player.play(v.recording_id, v.start_sec ?? 0, v.end_sec)}
              />
            ))}
        </Column>
      </div>

      <div className="grid gap-4 mt-6 lg:grid-cols-2">
        <section className="rounded-xl border-2 border-dashed border-violet-300 bg-violet-50/60 p-4">
          <h2 className="font-semibold text-violet-900">AI suggestions — for the officer's consideration only</h2>
          <p className="text-xs text-violet-800/80 mb-3">
            Not part of the complainant's statement. Never shown to the complainant. Check every suggestion yourself.
          </p>
          {data.suggestions?.suggestions.length ? (
            <ul className="flex flex-col gap-2 text-sm">
              {data.suggestions.suggestions.map((s, i) => (
                <li key={i}>
                  <span className="font-semibold">{s.section}</span> {s.title && `– ${s.title}`}
                  <span className="block text-slate-600">{s.reason}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">No suggestions.</p>
          )}
          {data.suggestions && <p className="text-[11px] text-slate-400 mt-2">Source: {data.suggestions.provider}</p>}
        </section>

        <section className="rounded-xl border border-[var(--nv-line)] bg-white p-4">
          <h2 className="font-semibold text-[var(--nv-navy)] mb-2">Audit trail</h2>
          <ol className="text-sm flex flex-col gap-1.5">
            {data.versions.map((v) => (
              <li key={v.id} className="flex gap-2">
                <span className="font-mono text-xs text-slate-500 w-8">v{v.version}</span>
                <span className="flex-1">
                  {v.reason} <span className="text-slate-500">· {fmtTime(v.created_at)}</span>
                  <span className="block font-mono text-[10px] text-slate-400 break-all">{v.hash}</span>
                </span>
              </li>
            ))}
          </ol>
          {data.edits.length > 0 && (
            <>
              <h3 className="font-semibold text-sm mt-4 mb-1">Officer edits</h3>
              <ul className="text-sm flex flex-col gap-2">
                {data.edits.map((e, i) => (
                  <li key={i} className="rounded border border-slate-200 p-2">
                    <span className="font-medium">{FIELD_LABELS[e.field as FieldKey] ?? e.field}</span> by {e.officer_name} ({e.officer_id.slice(0, 8)}) · {fmtTime(e.created_at)}
                    <span className="block text-red-700 line-through">{e.old_value ?? '(empty)'}</span>
                    <span className="block text-emerald-800">{e.new_value}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {data.corrections.length > 0 && (
            <p className="text-sm mt-3 text-slate-600">
              Spoken corrections by the complainant: {data.corrections.map((c) => FIELD_LABELS[c.section as FieldKey] ?? c.section).join(', ')}
            </p>
          )}
        </section>
      </div>
    </OfficerShell>
  );
}

function Badge({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return <span className={`rounded-full px-2 py-1 font-semibold ${ok ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>{children}</span>;
}

function Column({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 min-w-0">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">{title}</h2>
      {children}
    </section>
  );
}

function AnswerCard({ a, text, provider, onPlay, lang }: { a: Detail['answers'][number]; text: string | null; provider: string | null; onPlay: () => void; lang: string }) {
  return (
    <div className={`rounded-lg border bg-white p-3 ${a.kind === 'correction' ? 'border-amber-300' : 'border-[var(--nv-line)]'}`}>
      <div className="flex items-center gap-2 text-xs text-slate-500 mb-1">
        <span className="font-semibold text-slate-700">
          {a.kind === 'correction' ? `Correction · ${FIELD_LABELS[a.question_key as FieldKey] ?? a.question_key}` : QUESTION_LABEL[a.question_key] ?? a.question_key}
        </span>
        <span>{mmss(a.duration_sec)}</span>
        <button onClick={onPlay} className="ml-auto inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 hover:bg-slate-200" aria-label="Play recording">
          <PlayIcon className="size-3" /> Play
        </button>
      </div>
      <p className="text-[15px] leading-relaxed" lang={lang === 'en' ? 'en' : undefined}>
        {text ?? <span className="text-slate-400">(not transcribed)</span>}
      </p>
      {provider && <p className="text-[10px] text-slate-400 mt-1">{provider}</p>}
    </div>
  );
}

function FieldBlock({
  field,
  fields,
  flags,
  canEdit,
  token,
  statementId,
  onSaved,
  onPlay,
}: {
  field: FieldKey;
  fields: FirFields;
  flags: Flag[];
  canEdit: boolean;
  token: string | null;
  statementId: string;
  onSaved: () => void;
  onPlay: (v: FieldValue) => void;
}) {
  const isList = LIST_KEYS.includes(field);
  const values: FieldValue[] = isList ? (fields[field] as FieldValue[]) : fields[field] ? [fields[field] as FieldValue] : [];
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [draft, setDraft] = useState('');

  async function save(index: number | null) {
    try {
      await api(`/officer/statements/${statementId}/edits`, { token, json: { field, index, value: draft } });
      setEditing(null);
      onSaved();
    } catch (e) {
      alert((e as Error).message);
    }
  }

  const editor = (index: number | null) => (
    <div className="flex flex-col gap-2 mt-2">
      <textarea className="nv-input min-h-20" value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
      <div className="flex gap-2">
        <button onClick={() => save(index)} disabled={!draft.trim()} className="rounded bg-[var(--nv-navy)] text-white px-3 py-1 text-sm disabled:opacity-50">
          Save edit (logged)
        </button>
        <button onClick={() => setEditing(null)} className="rounded border px-3 py-1 text-sm">
          Cancel
        </button>
      </div>
    </div>
  );

  return (
    <div className="rounded-lg border border-[var(--nv-line)] bg-white p-3">
      <div className="flex flex-wrap items-center gap-2 mb-1">
        <h3 className="text-sm font-semibold text-[var(--nv-navy)]">{FIELD_LABELS[field]}</h3>
        {flags.map((f, i) => (
          <FlagChip key={i} type={f.type} />
        ))}
        {canEdit && (isList || values.length === 0) && editing === null && (
          <button
            onClick={() => {
              setDraft('');
              setEditing('new');
            }}
            className="ml-auto text-xs text-[var(--nv-navy)] underline"
          >
            + Add
          </button>
        )}
      </div>
      {values.length === 0 && editing === null && <p className="text-sm text-slate-400">Not stated by the complainant.</p>}
      {values.map((v, i) => (
        <div key={i} className={`group mt-1 rounded-md p-2 -mx-2 ${v.recording_id ? 'hover:bg-amber-50 cursor-pointer' : ''}`} onClick={() => editing === null && onPlay(v)} title={v.recording_id ? 'Click to hear the exact words' : ''}>
          {editing === i ? (
            <div onClick={(e) => e.stopPropagation()}>{editor(i)}</div>
          ) : (
            <>
              <p className="text-[15px]">{v.value}</p>
              {v.original_language_quote && <p className="text-xs text-slate-500 mt-0.5">“{v.original_language_quote}”</p>}
              <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px]">
                <span className={`rounded border px-1.5 py-0.5 font-medium ${SOURCE_LABEL[v.source]?.cls}`}>{SOURCE_LABEL[v.source]?.label ?? v.source}</span>
                {v.officer_edited && <span className="rounded border border-violet-300 bg-violet-100 px-1.5 py-0.5 font-semibold text-violet-800">Officer edit</span>}
                {v.audio_timestamp && (
                  <span className="inline-flex items-center gap-1 text-slate-500">
                    <PlayIcon className="size-2.5" /> {v.audio_timestamp}
                  </span>
                )}
                {canEdit && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setDraft(v.value);
                      setEditing(i);
                    }}
                    className="ml-auto inline-flex items-center gap-1 text-slate-500 hover:text-[var(--nv-navy)]"
                  >
                    <PencilIcon className="size-3" /> Edit
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      ))}
      {editing === 'new' && editor(null)}
    </div>
  );
}
