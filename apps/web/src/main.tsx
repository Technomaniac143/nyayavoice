import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import './index.css';
import { KioskApp } from './kiosk/KioskApp';
import { OfficerApp } from './officer/OfficerApp';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        {/* The kiosk never links to the officer area. The officer area needs a login (SRS-O-001). */}
        <Route path="/" element={<KioskApp />} />
        <Route path="/officer/*" element={<OfficerApp />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>,
);
