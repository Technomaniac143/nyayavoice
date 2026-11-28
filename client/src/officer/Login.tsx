import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, officerSession, type AppConfig } from '../api';

export default function Login({ config }: { config: AppConfig }) {
  const nav = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const res = await api<{ token: string; name: string }>('/auth/login', { json: { username, password } });
      officerSession.set(res.token, res.name);
      nav('/officer');
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="min-h-dvh grid place-items-center bg-[var(--nv-bg)] px-4">
      <form onSubmit={submit} className="w-full max-w-sm bg-white rounded-2xl shadow-sm border border-[var(--nv-line)] p-8 flex flex-col gap-4">
        <h1 className="text-2xl font-semibold text-[var(--nv-navy)]">Officer login</h1>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Username
          <input className="nv-input" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Password
          <input className="nv-input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {error && <p className="text-sm text-red-700">{error}</p>}
        <button className="rounded-lg bg-[var(--nv-navy)] text-white py-2.5 font-semibold">Log in</button>
        {config.demoMode && <p className="text-xs text-slate-500">Demo login: officer1 / demo1234</p>}
      </form>
    </div>
  );
}
