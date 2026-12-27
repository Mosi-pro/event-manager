import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { io } from 'socket.io-client';
import { api as rawApi, storage } from '../lib/api.js';
import { setServerTime, now } from '../lib/time.js';
import { Icon } from '../lib/icons.jsx';
import { applyBranding, BrandMark } from '../lib/brand.jsx';
import { Field, Spinner, useConfirm, useToast } from '../lib/ui.jsx';
import { AuthBackdrop } from '../participant/Login.jsx';
import Overview from './Overview.jsx';
import Codes from './Codes.jsx';
import ScheduleAdmin from './ScheduleAdmin.jsx';
import CrewAdmin from './CrewAdmin.jsx';
import ContactsAdmin from './ContactsAdmin.jsx';
import Participants from './Participants.jsx';
import Messages from './Messages.jsx';
import AnnouncementsAdmin from './AnnouncementsAdmin.jsx';
import Settings from './Settings.jsx';
import Shifts from './Shifts.jsx';
import Reports from './Reports.jsx';

const SECTIONS = [
  { id: 'overview', label: 'Übersicht', C: Overview },
  { id: 'codes', label: 'Zugangscodes', C: Codes },
  { id: 'schedule', label: 'Zeitplan', C: ScheduleAdmin },
  { id: 'crew', label: 'Auf- & Abbau', C: CrewAdmin },
  { id: 'shifts', label: 'Schichten', C: Shifts },
  { id: 'contacts', label: 'Ansprechpartner', C: ContactsAdmin },
  { id: 'participants', label: 'Teilnehmer', C: Participants },
  { id: 'messages', label: 'Nachrichten', C: Messages },
  { id: 'announcements', label: 'Ankündigungen', C: AnnouncementsAdmin },
  { id: 'reports', label: 'Berichte', C: Reports },
  { id: 'settings', label: 'Einstellungen', C: Settings },
];

function sectionFromPath() {
  const p = window.location.pathname.replace(/\/+$/, '').split('/')[2] || 'overview';
  return SECTIONS.some((s) => s.id === p) ? p : 'overview';
}

export default function AdminApp() {
  const [token, setToken] = useState(() => storage.get('em_admin_token'));
  const [notice, setNotice] = useState('');
  const logout = useCallback((msg) => { storage.del('em_admin_token'); setToken(null); setNotice(msg || ''); }, []);
  useEffect(() => { document.title = 'Event Manager – Admin'; }, []);
  if (!token) return <AdminLogin notice={notice} onToken={(t) => { storage.set('em_admin_token', t); setNotice(''); setToken(t); }} />;
  return <AdminShell key={token} token={token} onLogout={logout} />;
}

function AdminLogin({ onToken, notice }) {
  const [status, setStatus] = useState(null);
  const [code, setCode] = useState('');
  const [code2, setCode2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);

  useEffect(() => { rawApi('/api/admin/status').then(setStatus).catch((e) => setError(e.message)); }, []);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (status && !status.configured) {
        if (code.length < 6) throw new Error('Der Admin-Code muss mindestens 6 Zeichen lang sein.');
        if (code !== code2) throw new Error('Die beiden Eingaben stimmen nicht überein.');
        const r = await rawApi('/api/admin/setup', { method: 'POST', body: { code } });
        onToken(r.token);
      } else {
        const r = await rawApi('/api/admin/login', { method: 'POST', body: { code } });
        onToken(r.token);
      }
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  const setupMode = status && !status.configured;
  return (
    <div className="auth-page">
      <AuthBackdrop />
      <div className="auth-card glass fade-in">
        <div className="row" style={{ gap: 12, marginBottom: 26 }}>
          <span className="logo"><BrandMark size={32} /></span>
          <span className="label">Event Manager · Administration</span>
        </div>
        <h1 className="display">{setupMode ? 'Ersteinrichtung' : 'Admin'}</h1>
        {!status && !error ? <div className="mt-16"><Spinner /></div> : null}
        {setupMode && !status.localSetupAllowed ? (
          <p className="muted mt-16">
            Es wurde noch kein Admin-Code festgelegt. Aus Sicherheitsgründen ist die Ersteinrichtung nur direkt am Server-Laptop
            möglich: Öffne <b>EventManager.exe</b> und lege dort den Admin-Code fest.
          </p>
        ) : null}
        {notice ? <div className="form-error mt-16">{notice}</div> : null}
        {status && (!setupMode || status.localSetupAllowed) ? (
          <form className="col gap-14" style={{ marginTop: 22 }} onSubmit={submit}>
            {setupMode ? <p className="muted" style={{ margin: 0, fontSize: 14 }}>Lege den Admin-Code fest (mind. 6 Zeichen). Er wird nur als sicherer Hash gespeichert.</p> : null}
            <Field label={setupMode ? 'Neuer Admin-Code' : 'Admin-Code'}>
              <div style={{ position: 'relative' }}>
                <input className="input" type={show ? 'text' : 'password'} value={code} onChange={(e) => setCode(e.target.value)} autoFocus autoComplete={setupMode ? 'new-password' : 'current-password'} style={{ paddingRight: 52 }} />
                <button type="button" className="icon-btn sm" style={{ position: 'absolute', right: 7, top: 7 }} onClick={() => setShow((s) => !s)} aria-label="Code anzeigen"><Icon name={show ? 'eyeOff' : 'eye'} size={15} /></button>
              </div>
            </Field>
            {setupMode ? (
              <Field label="Admin-Code wiederholen">
                <input className="input" type={show ? 'text' : 'password'} value={code2} onChange={(e) => setCode2(e.target.value)} autoComplete="new-password" />
              </Field>
            ) : null}
            {error ? <div className="form-error">{error}</div> : null}
            <button className="btn primary block" style={{ height: 50 }} disabled={busy || !code}>{busy ? <span className="spinner" /> : (setupMode ? 'Admin-Code speichern' : 'Anmelden')}</button>
          </form>
        ) : (error ? <div className="form-error mt-16">{error}</div> : null)}
        <a className="btn ghost sm mt-16" href="/"><Icon name="chevronLeft" size={15} />Zur Teilnehmer-Ansicht</a>
      </div>
    </div>
  );
}

function AdminShell({ token, onLogout }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [section, setSection] = useState(sectionFromPath);
  const [stats, setStats] = useState(null);
  const [conn, setConn] = useState(false);
  const [socket, setSocket] = useState(null);
  const [branding, setBranding] = useState(null);
  const loadBranding = useCallback(() => rawApi('/api/branding').then((b) => { setBranding(b); applyBranding(b); }).catch(() => {}), []);
  useEffect(() => { loadBranding(); }, [loadBranding]);

  const api = useCallback(async (path, opts = {}) => {
    try {
      return await rawApi(path, { ...opts, token });
    } catch (e) {
      if (e.status === 401 && e.reason === 'admin_unauthenticated') onLogout('Die Admin-Sitzung ist abgelaufen. Bitte erneut anmelden.');
      throw e;
    }
  }, [token, onLogout]);

  /** Führt eine Aktion aus und meldet Erfolg/Fehler als Toast. */
  const run = useCallback(async (fn, success) => {
    try {
      const r = await fn();
      if (success) toast({ type: 'success', body: success });
      return r;
    } catch (e) {
      toast({ type: 'error', title: 'Fehler', body: e.message });
      return undefined;
    }
  }, [toast]);

  useEffect(() => {
    const s = io('/admin', { auth: { token }, transports: ['websocket', 'polling'], reconnectionDelayMax: 5000 });
    s.on('connect', () => setConn(true));
    s.on('disconnect', () => setConn(false));
    s.on('connect_error', (err) => {
      setConn(false);
      if (err && err.data && err.data.reason === 'admin_unauthenticated') { s.disconnect(); onLogout('Die Admin-Sitzung ist abgelaufen. Bitte erneut anmelden.'); }
    });
    s.on('stats', (st) => { setServerTime(st.serverTime); setStats(st); });
    s.on('content:changed', (d) => { if (d && (d.kind === 'branding' || d.kind === 'all')) loadBranding(); });
    setSocket(s);
    return () => { s.removeAllListeners(); s.disconnect(); };
  }, [token, onLogout, loadBranding]);

  useEffect(() => {
    const onPop = () => setSection(sectionFromPath());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const go = (id) => {
    const path = id === 'overview' ? '/admin' : `/admin/${id}`;
    if (window.location.pathname !== path) window.history.pushState({}, '', path);
    setSection(id);
    window.scrollTo({ top: 0 });
  };

  const doLogout = async () => {
    try { await api('/api/admin/logout', { method: 'POST' }); } catch (_) { /* ignore */ }
    onLogout('');
  };

  const ctx = useMemo(() => ({ api, run, toast, confirm, stats, socket, go, token }), [api, run, toast, confirm, stats, socket, token]); // eslint-disable-line react-hooks/exhaustive-deps
  const Current = (SECTIONS.find((s) => s.id === section) || SECTIONS[0]).C;
  const tz = stats && stats.event ? stats.event.timezone : 'Europe/Berlin';

  return (
    <div className="app-shell">
      {stats && stats.demo && stats.demo.active ? (
        <div className="demo-banner"><Icon name="sparkle" size={14} />Demo-Modus aktiv{stats.demo.simulating ? ' · Live-Simulation läuft' : ''}
          <button className="btn xs" onClick={() => go('settings')}>Verwalten</button></div>
      ) : null}
      {!conn ? <div className="conn-banner"><div className="spinner" style={{ width: 14, height: 14 }} />Live-Verbindung zum Server wird hergestellt …</div> : null}
      <header className="topbar">
        <div className="container" style={{ flexWrap: 'wrap', rowGap: 10 }}>
          <a className="brand" href="/admin" onClick={(e) => { e.preventDefault(); go('overview'); }}>
            <span className={`logo ${branding && branding.logo ? 'custom' : ''}`}><BrandMark branding={branding} /></span>
            <span className="brand-name">Admin</span>
          </a>
          <nav className="pillnav" aria-label="Admin-Navigation" style={{ order: 3, flexBasis: '100%', maxWidth: '100%' }}>
            {SECTIONS.map((s) => <button key={s.id} className={section === s.id ? 'active' : ''} onClick={() => go(s.id)}>{s.label}</button>)}
          </nav>
          <div className="grow" />
          <div className="row" style={{ gap: 8 }}>
            {stats && stats.license && stats.license.trial ? <button className="chip orange hide-sm" style={{ cursor: 'pointer' }} onClick={() => go('settings')} title="Lizenz eintragen">Testversion</button> : null}
            {stats ? <span className="chip hide-sm"><span className="dot green" style={{ width: 6, height: 6, boxShadow: 'none' }} />{stats.online} online</span> : null}
            <AdminClock tz={tz} />
            <a className="btn sm ghost hide-sm" href="/" target="_blank" rel="noreferrer">Teilnehmer-Ansicht <Icon name="arrowUpRight" size={14} /></a>
            <button className="icon-btn" onClick={doLogout} title="Abmelden" aria-label="Abmelden"><Icon name="logout" size={17} /></button>
          </div>
        </div>
      </header>
      <main className="container admin-main fade-in" key={section}>
        <Current ctx={ctx} />
      </main>
    </div>
  );
}

function AdminClock({ tz }) {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  let s = '';
  try { s = new Intl.DateTimeFormat('de-DE', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(now())); } catch (_) { s = ''; }
  return <span className="chip mono" title={`Uhrzeit (${tz})`}><Icon name="clock" size={13} />{s}</span>;
}
