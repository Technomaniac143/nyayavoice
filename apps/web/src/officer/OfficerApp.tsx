// Officer dashboard (UC-2). It needs a login (SRS-O-001). The token is kept in sessionStorage
// for this tab only.
import { useState } from 'react';
import { Link, Route, Routes, useNavigate } from 'react-router-dom';
import { api } from '../api';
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
    <div className="min-h-full bg-slate-50 text-[15px]">
      <header className="no-print flex items-center justify-between bg-navy-900 px-6 py-3 text-white">
        <Link to="/officer" className="text-lg font-bold">
          Nyaya<span className="text-saffron-500">Voice</span> <span className="font-normal text-navy-100">· Officer review</span>
        </Link>
        <div className="flex items-center gap-4 text-sm">
          <span>{auth.name}</span>
          <button
            className="rounded bg-navy-700 px-3 py-1 hover:bg-navy-800"
            onClick={() => {
              sessionStorage.removeItem(KEY);
              setAuth(null);
              nav('/officer');
            }}
          >
            Sign out
          </button>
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
  return (
    <div className="flex min-h-full items-center justify-center bg-navy-900 p-4">
      <form
        className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-8 shadow-xl"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const r = await api('POST', '/api/auth/login', { json: { officer_id: id, password: pw } });
            onLogin({ token: r.token, name: r.officer.name });
          } catch {
            setErr('Invalid officer ID or password.');
          }
        }}
      >
        <h1 className="text-xl font-bold text-navy-900">
          Nyaya<span className="text-saffron-600">Voice</span> officer sign-in
        </h1>
        <label className="block text-sm">
          Officer ID
          <input className="mt-1 w-full rounded border px-3 py-2" value={id} onChange={(e) => setId(e.target.value)} autoComplete="username" />
        </label>
        <label className="block text-sm">
          Password
          <input
            className="mt-1 w-full rounded border px-3 py-2"
            type="password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            autoComplete="current-password"
          />
        </label>
        {err && <p className="text-sm text-red-700">{err}</p>}
        <button className="w-full rounded bg-navy-800 py-2 font-semibold text-white hover:bg-navy-700">Sign in</button>
        <p className="text-xs text-slate-500">Demo login: officer1 / demo1234 (set in .env)</p>
      </form>
    </div>
  );
}
