import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { api, type AppConfig } from './api';
import Kiosk from './kiosk/Kiosk';
import Login from './officer/Login';
import List from './officer/List';
import DetailPage from './officer/Detail';
import Final from './officer/Final';

export default function App() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<AppConfig>('/config').then(setConfig).catch(() => setError('Cannot reach the NyayaVoice server. Is it running?'));
  }, []);

  if (error) return <p className="p-8 text-xl text-red-700">{error}</p>;
  if (!config) return <p className="p-8 text-xl">Loading…</p>;

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Kiosk config={config} />} />
        <Route path="/officer/login" element={<Login config={config} />} />
        <Route path="/officer" element={<List config={config} onConfig={setConfig} />} />
        <Route path="/officer/s/:id" element={<DetailPage config={config} onConfig={setConfig} />} />
        <Route path="/officer/s/:id/final" element={<Final config={config} onConfig={setConfig} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
