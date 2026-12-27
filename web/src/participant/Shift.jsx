import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { Icon } from '../lib/icons.jsx';
import { useTick } from '../lib/ui.jsx';
import { fmtTime, now } from '../lib/time.js';

export const fmtDuration = (min) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')} h`;

/** Schichtstatus des angemeldeten Teilnehmers (live über Socket aktualisiert). */
export function useShift({ token, socket, me }) {
  const [data, setData] = useState(null);
  const enabled = !!(me && me.canCheckin);
  const load = useCallback(() => {
    if (!enabled) return Promise.resolve();
    return api('/api/shift', { token }).then(setData).catch(() => {});
  }, [token, enabled]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!socket) return undefined;
    socket.on('shift:changed', load);
    socket.on('connect', load);
    return () => { socket.off('shift:changed', load); socket.off('connect', load); };
  }, [socket, load]);
  return { data, reload: load, setData, enabled };
}

function liveMinutes(open) { return open ? Math.max(0, Math.round((now() - open.checkIn) / 60000)) : 0; }

/** Karte auf der Startseite: eingecheckt seit … / Hinweis zum Einchecken. */
export function ShiftCard({ ctx }) {
  useTick(30000);
  const { shift, token, state } = ctx;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!shift || !shift.enabled || !shift.data) return null;
  const tz = state.event.timezone;
  const { open, totalMinutes } = shift.data;
  const checkout = async () => {
    setBusy(true); setError('');
    try { shift.setData(await api('/api/shift/checkout', { method: 'POST', token })); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  if (!open) {
    return (
      <section className="card shift-card" aria-label="Schicht">
        <div className="row" style={{ gap: 14, alignItems: 'flex-start' }}>
          <span className="shift-ico"><Icon name="qr" size={20} /></span>
          <div className="grow">
            <div className="label">Schicht</div>
            <div className="h3 mt-4" style={{ fontWeight: 400 }}>Nicht eingecheckt</div>
            <div className="muted small mt-4">Zum Schichtbeginn den QR-Code an der Check-in-Station mit der Handykamera scannen.</div>
            {totalMinutes ? <div className="dim tiny mt-8">Bisher erfasst: {fmtDuration(totalMinutes)}</div> : null}
          </div>
        </div>
      </section>
    );
  }
  const min = liveMinutes(open);
  return (
    <section className="card highlight shift-card" aria-label="Schicht">
      <div className="row-between" style={{ alignItems: 'flex-start', gap: 12 }}>
        <div>
          <div className="row gap-6"><span className="status-ico green"><Icon name="check" size={13} stroke={2.4} /></span><span className="label">Eingecheckt</span></div>
          <div className="num-sm mt-8" style={{ fontSize: 34, fontWeight: 200 }}>{fmtDuration(min)}</div>
          <div className="muted small mt-4">seit {fmtTime(open.checkIn, tz)} Uhr</div>
        </div>
        <button className="btn sm" onClick={checkout} disabled={busy}>{busy ? <span className="spinner" /> : <><Icon name="logout" size={15} />Auschecken</>}</button>
      </div>
      {error ? <div className="form-error mt-12">{error}</div> : null}
    </section>
  );
}

/** Seite /checkin?k=… – wird beim Scannen des Stations-QR-Codes geöffnet. */
export function CheckinView({ ctx }) {
  const { token, state, go, shift } = ctx;
  const tz = state.event.timezone;
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const key = new URLSearchParams(window.location.search).get('k');
    // Schlüssel sofort aus der Adresszeile entfernen (kein erneutes Buchen beim Neuladen)
    window.history.replaceState({}, '', '/checkin');
    if (!key) { setError('Kein Check-in-Code gefunden. Bitte den QR-Code an der Station erneut scannen.'); return; }
    api('/api/shift/checkin', { method: 'POST', token, body: { key } })
      .then((r) => { setResult(r); if (shift) shift.setData(r); })
      .catch((e) => setError(e.message));
  }, [token, shift]);

  let body;
  if (error) {
    body = (
      <>
        <span className="checkin-ico err"><Icon name="x" size={34} stroke={2} /></span>
        <h1 className="h1 mt-16" style={{ fontWeight: 300 }}>Check-in nicht möglich</h1>
        <p className="muted mt-8" style={{ maxWidth: 340 }}>{error}</p>
      </>
    );
  } else if (!result) {
    body = <div className="spinner" />;
  } else if (result.action === 'checkout') {
    const last = result.recent && result.recent[0];
    body = (
      <>
        <span className="checkin-ico"><Icon name="logout" size={32} stroke={2} /></span>
        <h1 className="h1 mt-16" style={{ fontWeight: 300 }}>Ausgecheckt</h1>
        <p className="muted mt-8">{last ? `Schicht ${fmtTime(last.checkIn, tz)} – ${fmtTime(last.checkOut, tz)} Uhr · ${fmtDuration(last.minutes)}` : 'Deine Schicht ist beendet.'}</p>
        <p className="dim small">Danke für deinen Einsatz!</p>
      </>
    );
  } else {
    const open = result.open;
    body = (
      <>
        <span className="checkin-ico ok"><Icon name="check" size={36} stroke={2.2} /></span>
        <h1 className="h1 mt-16" style={{ fontWeight: 300 }}>{result.action === 'none' ? 'Bereits eingecheckt' : 'Eingecheckt'}</h1>
        <p className="muted mt-8">{open ? `Schichtbeginn ${fmtTime(open.checkIn, tz)} Uhr` : ''}</p>
        <p className="dim small" style={{ maxWidth: 320 }}>Zum Schichtende denselben QR-Code erneut scannen oder in der App auf „Auschecken“ tippen.</p>
      </>
    );
  }
  return (
    <div className="center-page fade-in" style={{ minHeight: '60dvh', textAlign: 'center' }}>
      <div className="col" style={{ alignItems: 'center' }}>
        {body}
        <button className="btn mt-24" onClick={() => go('home')}><Icon name="chevronLeft" size={15} />Zur Übersicht</button>
      </div>
    </div>
  );
}
