import React, { lazy, Suspense } from 'react';
import { ToastProvider, ConfirmProvider, Spinner } from './lib/ui.jsx';
import ParticipantApp from './participant/ParticipantApp.jsx';

const AdminApp = lazy(() => import('./admin/AdminApp.jsx'));

export default function App() {
  const isAdmin = window.location.pathname.replace(/\/+$/, '').startsWith('/admin');
  return (
    <ToastProvider>
      <ConfirmProvider>
        {isAdmin ? (
          <Suspense fallback={<div className="center-page"><Spinner /></div>}><AdminApp /></Suspense>
        ) : <ParticipantApp />}
      </ConfirmProvider>
    </ToastProvider>
  );
}
