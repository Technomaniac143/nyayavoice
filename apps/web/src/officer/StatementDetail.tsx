// Statement review (SRS-O-004 to SRS-O-010). There are three columns: the original-language
// transcript, the English translation and the structured draft. Each draft field plays the
// audio it came from. Flags are coloured chips. Edits are logged. Approve produces the final FIR.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { languageInfo, sectionLabel, SECTION_ORDER, type FieldName, type FlagType } from '@nyaya/shared';
import { api } from '../api';
import { FLAG_STYLE, FlagChip, Hash, SourceTag } from '../components/ui';

interface Segment {
  id: string;
  question_id: string;
  kind: string;
  is_correction_of: string | null;
  sha256: string | null;
  original_text: string | null;
  english_text: string | null;
  stt_engine: string | null;
  translate_engine: string | null;
  created_at: string;
}
interface Field {
  id: string;
  field_name: FieldName;
  item_index: number;
  verbatim_text: string;
  english_text: string;
  source_tag: string;
  segment_id: string | null;
  audio_timestamp: string;
  edited_by_officer: boolean;
}
interface FlagRow {
  type: FlagType;
  field: FieldName | null;
  explanation: string;
  quote: string | null;
  origin: string;
}
interface Detail {
  session: any;
  version_number: number;
  segments: Segment[];
  fields: Field[];
  flags: FlagRow[];
  versions: { version_number: number; reason: string; created_by: string; created_at: string; version_hash: string; previous_version_hash: string | null }[];
  edits: { field_name: string; old_val: string; new_val: string; officer_id: string; timestamp: string }[];
  corrections: { section: string; correction_segment_id: string; created_at: string }[];
}

const QUESTION_LABEL: Record<string, string> = {
  what: 'What happened',
  when: 'When',
  where: 'Where',
  who: 'Who was involved',
  harm: 'Hurt or taken',
  witnesses: 'Witnesses',
  free_story: 'Free story',
  correction: 'Correction',
};

function useSegmentAudio(token: string) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const cache = useRef(new Map<string, string>());
  const [playing, setPlaying] = useState<string | null>(null);
  const play = useCallback(
    async (segmentId: string, ts = '00:00', key = segmentId) => {
      let url = cache.current.get(segmentId);
      if (!url) {
        const r = await fetch(`/api/officer/segments/${segmentId}/audio`, { headers: { Authorization: `Bearer ${token}` } });
        if (!r.ok) return;
        url = URL.createObjectURL(await r.blob());
        cache.current.set(segmentId, url);
      }
      audio.current?.pause();
      const a = new Audio(url);
      const [m, s] = ts.split(':').map(Number);
      a.onloadedmetadata = () => (a.currentTime = m * 60 + s);
      a.onended = () => setPlaying(null);
      audio.current = a;
      setPlaying(key);
      await a.play().catch(() => setPlaying(null));
    },
    [token],
  );
  useEffect(() => () => audio.current?.pause(), []);
  return { play, playing };
}

export function StatementDetail({ token }: { token: string }) {
  const { id } = useParams();
  const nav = useNavigate();
  const [d, setD] = useState<Detail | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draftText, setDraftText] = useState('');
  const [busy, setBusy] = useState(false);
  const { play, playing } = useSegmentAudio(token);
  const load = useCallback(() => api<Detail>('GET', `/api/officer/statements/${id}`, { token }).then(setD), [id, token]);
  useEffect(() => void load(), [load]);

  if (!d) return <main className="p-6">Loading…</main>;
  const lang = languageInfo(d.session.language_code);
  const editable = d.session.status === 'submitted';
  const flagsFor = (f: FieldName) => d.flags.filter((x) => x.field === f);

  async function saveEdit(f: Field) {
    setBusy(true);
    try {
      await api('POST', `/api/officer/statements/${id}/fields/${f.id}`, { token, json: { value: draftText } });
      setEditing(null);
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    if (!confirm('Approve this FIR? The approved version and its audio hashes become the final record.')) return;
    await api('POST', `/api/officer/statements/${id}/approve`, { token });
    nav(`/officer/statements/${id}/final`);
  }

  return (
    <main className="mx-auto max-w-[1500px] space-y-5 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link to="/officer" className="text-sm text-navy-700 underline">
            ← All statements
          </Link>
          <h1 className="mt-1 font-mono text-2xl font-bold text-navy-900">{d.session.reference_number}</h1>
          <p className="text-sm text-slate-600">
            {lang?.native} ({lang?.english}) · received {d.session.submitted_at ? new Date(d.session.submitted_at).toLocaleString() : '—'} ·
            consent {d.session.consent ? 'given' : 'not recorded'} · draft v{d.version_number} · status <b>{d.session.status}</b>
          </p>
          <p className="text-xs text-slate-500">
            Master audio hash: <Hash value={d.session.master_audio_sha256} short={false} />
          </p>
        </div>
        <div className="flex gap-2">
          {d.session.status === 'approved' ? (
            <Link to={`/officer/statements/${id}/final`} className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white">
              View final FIR
            </Link>
          ) : (
            <button onClick={approve} className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-600">
              Approve FIR
            </button>
          )}
        </div>
      </div>

      {/* Flags advise the officer only; they never change the statement (SRS-F-007) */}
      {d.flags.length > 0 && (
        <section className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-600">Verification flags (advice to the officer)</h2>
          <ul className="space-y-2">
            {d.flags.map((f, i) => (
              <li key={i} className="flex flex-wrap items-start gap-2 text-sm">
                <FlagChip type={f.type} />
                <span className="text-slate-500">{f.field ? sectionLabel('en', f.field) : 'statement'}</span>
                <span className="flex-1 text-slate-800">
                  {f.explanation}
                  {f.quote && <span className="ml-1 italic text-slate-600">“{f.quote}”</span>}
                </span>
                <span className="text-[11px] text-slate-400">{f.origin.replace('_', ' ')}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Column title={`Original transcript (${lang?.english})`} note="Verbatim and never edited">
          {d.segments.map((s) => (
            <SegmentCard key={s.id} s={s} playing={playing === s.id} onPlay={() => play(s.id)}>
              <p className="text-[17px] leading-relaxed">{s.original_text || <i className="text-slate-400">(no speech recognised)</i>}</p>
            </SegmentCard>
          ))}
        </Column>
        <Column title="English translation" note="A separate step; the original is kept alongside">
          {d.segments.map((s) => (
            <SegmentCard key={s.id} s={s} playing={playing === s.id} onPlay={() => play(s.id)}>
              <p className="leading-relaxed">{s.english_text || <i className="text-slate-400">—</i>}</p>
            </SegmentCard>
          ))}
        </Column>
        <Column title="Structured FIR draft" note="Click a field to hear its audio">
          {SECTION_ORDER.map((name) => {
            const entries = d.fields.filter((f) => f.field_name === name);
            const flags = flagsFor(name);
            if (!entries.length && !flags.length) return null;
            return (
              <div key={name} className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-navy-900">{sectionLabel('en', name)}</h3>
                  {flags.map((f, i) => (
                    <FlagChip key={i} type={f.type} title={f.explanation} />
                  ))}
                </div>
                {!entries.length && <p className="text-sm italic text-sky-800">Not given by the complainant.</p>}
                {entries.map((f) => (
                  <div
                    key={f.id}
                    className={`mb-2 rounded-md p-2 last:mb-0 ${playing === f.id ? 'bg-saffron-100' : 'hover:bg-navy-50'}`}
                  >
                    {editing === f.id ? (
                      <div className="space-y-2">
                        <textarea
                          className="w-full rounded border p-2 text-sm"
                          rows={4}
                          value={draftText}
                          onChange={(e) => setDraftText(e.target.value)}
                        />
                        <div className="flex gap-2">
                          <button disabled={busy} onClick={() => saveEdit(f)} className="rounded bg-navy-800 px-3 py-1 text-sm text-white">
                            Save (logged)
                          </button>
                          <button onClick={() => setEditing(null)} className="rounded px-3 py-1 text-sm text-slate-600">
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <button
                          className="block w-full text-left"
                          onClick={() => f.segment_id && play(f.segment_id, f.audio_timestamp, f.id)}
                          title="Play the audio this field came from"
                        >
                          <p className="text-[15px] text-slate-900">{f.english_text}</p>
                          <p className="mt-1 text-sm text-slate-600">“{f.verbatim_text}”</p>
                        </button>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                          <SourceTag source={f.source_tag} edited={f.edited_by_officer} />
                          <span>▶ {f.audio_timestamp}</span>
                          {editable && (
                            <button
                              className="ml-auto text-navy-700 underline"
                              onClick={() => {
                                setEditing(f.id);
                                setDraftText(f.english_text);
                              }}
                            >
                              Edit
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            );
          })}
        </Column>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-600">Version history (append-only)</h2>
          <table className="w-full text-left text-xs">
            <thead className="text-slate-500">
              <tr>
                <th>v</th>
                <th>Reason</th>
                <th>By</th>
                <th>When</th>
                <th>Hash</th>
                <th>Prev</th>
              </tr>
            </thead>
            <tbody>
              {d.versions.map((v) => (
                <tr key={v.version_number} className="border-t border-slate-100">
                  <td className="py-1">{v.version_number}</td>
                  <td>{v.reason.replace('_', ' ')}</td>
                  <td>{v.created_by}</td>
                  <td>{new Date(v.created_at).toLocaleTimeString()}</td>
                  <td>
                    <Hash value={v.version_hash} />
                  </td>
                  <td>
                    <Hash value={v.previous_version_hash} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-600">Officer edit log</h2>
          {d.edits.length === 0 ? (
            <p className="text-sm text-slate-500">No edits.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {d.edits.map((e, i) => (
                <li key={i} className="rounded border border-purple-200 bg-purple-50 p-2">
                  <div className="text-xs text-slate-600">
                    {sectionLabel('en', e.field_name as FieldName)} · {e.officer_id} · {new Date(e.timestamp).toLocaleString()}
                  </div>
                  <div className="text-red-800 line-through">{e.old_val}</div>
                  <div className="text-emerald-800">{e.new_val}</div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <p className="text-xs text-slate-400">
        Flag colours: {Object.entries(FLAG_STYLE).map(([k, v]) => `${v.label} (${k})`).join(' · ')}
      </p>
    </main>
  );
}

function Column({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl bg-slate-100 p-3">
      <div>
        <h2 className="font-semibold text-navy-900">{title}</h2>
        <p className="text-xs text-slate-500">{note}</p>
      </div>
      {children}
    </section>
  );
}

function SegmentCard({ s, playing, onPlay, children }: { s: Segment; playing: boolean; onPlay: () => void; children: React.ReactNode }) {
  return (
    <div className={`rounded-lg border bg-white p-3 ${s.kind === 'correction' ? 'border-saffron-500' : 'border-slate-200'}`}>
      <div className="mb-1 flex items-center gap-2 text-xs text-slate-500">
        <button onClick={onPlay} className={`rounded px-2 py-0.5 ${playing ? 'bg-saffron-500 text-navy-950' : 'bg-navy-100 text-navy-800'}`}>
          {playing ? '■ playing' : '▶ play'}
        </button>
        <span className="font-semibold text-slate-700">
          {s.kind === 'correction' ? `Correction of ${sectionLabel('en', s.is_correction_of as FieldName)}` : QUESTION_LABEL[s.question_id] ?? s.question_id}
        </span>
        <span className="ml-auto">
          <Hash value={s.sha256} />
        </span>
      </div>
      {children}
    </div>
  );
}
