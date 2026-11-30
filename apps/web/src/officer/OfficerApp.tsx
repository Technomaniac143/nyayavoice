// Officer dashboard (UC-2). It needs a login (SRS-O-001). The token is kept in sessionStorage
// for this tab only.
import { useState } from 'react';
import { Link, Route, Routes, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { Wordmark } from '../components/icons';
import { StatementList } from './StatementList';
import { StatementDetail } from './StatementDetail';
import { FinalFir } from './FinalFir';

const KEY = 'nyaya_officer';

export function OfficerApp() {
  const [auth, setAuth] = useState<{ token: string; name: string } | null>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    } catch {
      return null;
    }
  });
  const nav = useNavigate();
  if (!auth) return <Login onLogin={(a) => (sessionStorage.setItem(KEY, JSON.stringify(a)), setAuth(a))} />;

  return (
    <div className="min-h-full bg-paper text-[15px]">
      <header className="no-print sticky top-0 z-10 border-b border-line bg-card/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1500px] items-center justify-between px-6 py-3">
          <Link to="/officer" className="flex items-center gap-3">
            <Wordmark />
            <span className="hidden border-l border-line pl-3 text-sm font-medium text-ink-soft sm:inline">Officer review</span>
          </Link>
          <div className="flex items-center gap-3 text-sm">
            <span className="hidden items-center gap-2 text-ink-soft sm:flex">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-marigold-soft text-xs font-bold text-marigold-deep">
                {auth.name.replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase() || 'OF'}
              </span>
              {auth.name}
            </span>
            <button
              className="rounded-lg px-3 py-1.5 font-medium text-ink-soft ring-1 ring-line hover:bg-paper hover:text-ink"
              onClick={() => {
                sessionStorage.removeItem(KEY);
                setAuth(null);
                nav('/officer');
              }}
            >
              Sign out
            </button>
          </div>
        </div>
      </header>
      <Routes>
        <Route index element={<StatementList token={auth.token} />} />
        <Route path="statements/:id" element={<StatementDetail token={auth.token} />} />
        <Route path="statements/:id/final" element={<FinalFir token={auth.token} />} />
      </Routes>
    </div>
  );
}

function Login({ onLogin }: { onLogin: (a: { token: string; name: string }) => void }) {
  const [id, setId] = useState('officer1');
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const field = 'mt-1.5 w-full rounded-xl border border-line-strong bg-card px-3.5 py-2.5 text-ink outline-none transition focus:border-indigo focus:ring-4 focus:ring-indigo/10';
  return (
    <div className="flex min-h-full items-center justify-center bg-paper p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex justify-center">
          <Wordmark />
        </div>
        <form
          className="space-y-5 rounded-2xl bg-card p-8 shadow-[0_20px_50px_-30px_rgb(29_33_48/0.45)] ring-1 ring-line"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const r = await api('POST', '/api/auth/login', { json: { officer_id: id, password: pw } });
              onLogin({ token: r.token, name: r.officer.name });
            } catch {
              setErr('That officer ID and password do not match. Check both and try again.');
            }
          }}
        >
          <div>
            <h1 className="text-xl font-semibold text-ink">Officer sign-in</h1>
            <p className="mt-1 text-sm text-ink-soft">Review statements, play the recorded audio, and approve FIRs.</p>
          </div>
          <label className="block text-sm font-medium text-ink">
            Officer ID
            <input id="officer-id" className={field} value={id} onChange={(e) => setId(e.target.value)} autoComplete="username" />
          </label>
          <label className="block text-sm font-medium text-ink">
            Password
            <input id="officer-password" className={field} type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" />
          </label>
          {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{err}</p>}
          <button className="w-full rounded-xl bg-indigo py-2.5 font-semibold text-white shadow-[0_2px_0_var(--color-indigo-deep)] hover:bg-indigo-deep">Sign in</button>
        </form>
        <p className="mt-4 text-center text-xs text-ink-faint">Demo login: officer1 / demo1234 (set in .env)</p>
      </div>
    </div>
  );
}
