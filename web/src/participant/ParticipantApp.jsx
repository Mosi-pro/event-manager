import React, { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { api, storage } from '../lib/api.js';
import { setServerTime } from '../lib/time.js';
import { Icon } from '../lib/icons.jsx';
import { applyBranding, BrandMark } from '../lib/brand.jsx';
import { useShift, CheckinView } from './Shift.jsx';
import { Spinner, useToast } from '../lib/ui.jsx';
import Login from './Login.jsx';
import Home from './Home.jsx';
import ScheduleView from './Schedule.jsx';
import ContactsView from './Contacts.jsx';
import ChatView, { useChat } from './Chat.jsx';
import CrewView from './Crew.jsx';
import NotifyView, { useNotifications, useSecureUpgrade, clearNotifications } from './Notify.jsx';
import { adoptHandover } from '../lib/notify.js';

// Beim Wechsel auf HTTPS mitgebrachte Sitzung übernehmen (vor dem ersten Rendern)
adoptHandover();

const VIEWS = [
  { id: 'home', path: '/', label: 'Übersicht', icon: 'grid' },
  { id: 'schedule', path: '/zeitplan', label: 'Zeitplan', icon: 'calendar' },
  { id: 'chat', path: '/chat', label: 'Chat', icon: 'chat' },
  { id: 'contacts', path: '/kontakte', label: 'Ansprechpartner', icon: 'users' },
  { id: 'crew', path: '/aufbau-abbau', label: 'Auf- & Abbau', icon: 'wrench' },
];
// Seiten ohne eigenen Navigationseintrag
const EXTRA_VIEWS = [{ id: 'notify', path: '/benachrichtigungen', label: 'Benachrichtigungen' }, { id: 'checkin', path: '/checkin', label: 'Check-in' }];
const ALL_VIEWS = [...VIEWS, ...EXTRA_VIEWS];

function viewFromPath() {
  const p = window.location.pathname.replace(/\/+$/, '') || '/';
  return (ALL_VIEWS.find((v) => v.path === p) || VIEWS[0]).id;
}

const REVOKE_TEXT = {
  banned: 'Du wurdest vom Administrator gesperrt.',
  revoked: 'Du wurdest abgemeldet. Bitte melde dich erneut an.',
  code_inactive: 'Dein Veranstaltungscode wurde deaktiviert.',
  code_deleted: 'Dein Veranstaltungscode existiert nicht mehr.',
  unknown: 'Deine Sitzung ist nicht mehr gültig. Bitte melde dich erneut an.',
  logout: '',
};

export default function ParticipantApp() {
  const [token, setToken] = useState(() => storage.get('em_token'));
  const [loginNotice, setLoginNotice] = useState('');

  const logout = useCallback((reason, message) => {
    clearNotifications();
    storage.del('em_token');
    setToken(null);
    setLoginNotice(message || REVOKE_TEXT[reason] || '');
  }, []);

  if (!token) {
    return <Login notice={loginNotice} onJoined={(t) => { storage.set('em_token', t); setLoginNotice(''); setToken(t); }} />;
  }
  return <Session key={token} token={token} onLogout={logout} />;
}

function Session({ token, onLogout }) {
  const toast = useToast();
  const [view, setView] = useState(viewFromPath);
  const [state, setState] = useState(null);
  const [me, setMe] = useState(null);
  const [conn, setConn] = useState('connecting'); // connecting | online | offline
  const [online, setOnline] = useState(0);
  const [socket, setSocket] = useState(null);
  const [error, setError] = useState('');
  const refetchTimer = useRef(null);
  useSecureUpgrade(token);

  const handleApiError = useCallback((e) => {
    if (e.status === 401 || e.status === 403) {
      if (['banned', 'revoked', 'code_inactive', 'code_deleted', 'unknown', 'unauthenticated'].includes(e.reason)) {
        onLogout(e.reason, e.message);
        return true;
      }
    }
    return false;
  }, [onLogout]);

  const loadState = useCallback(async () => {
    try {
      const s = await api('/api/state', { token });
      setServerTime(s.serverTime);
      setState(s);
      setMe(s.me);
      setOnline(s.online);
      setError('');
    } catch (e) {
      if (!handleApiError(e)) setError(e.message);
    }
  }, [token, handleApiError]);

  const scheduleRefetch = useCallback(() => {
    clearTimeout(refetchTimer.current);
    refetchTimer.current = setTimeout(loadState, 250);
  }, [loadState]);

  useEffect(() => { loadState(); }, [loadState]);

  // Socket-Verbindung mit automatischer Wiederverbindung
  useEffect(() => {
    const s = io({
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 800,
      reconnectionDelayMax: 5000,
      timeout: 10000,
    });
    s.on('connect', () => { setConn('online'); scheduleRefetch(); });
    s.on('disconnect', (reason) => {
      setConn('offline');
      if (reason === 'io server disconnect') {
        // Server hat getrennt (z. B. gesperrt) – Status prüfen
        api('/api/me', { token }).catch(handleApiError);
        setTimeout(() => s.connect(), 2000);
      }
    });
    s.on('connect_error', (err) => {
      setConn('offline');
      const reason = err && err.data && err.data.reason;
      if (reason && reason !== 'unauthenticated' && REVOKE_TEXT[reason] !== undefined) {
        s.disconnect();
        onLogout(reason, err.message);
      } else if (reason === 'unauthenticated') {
        s.disconnect();
        onLogout('unknown');
      }
    });
    s.io.on('reconnect_attempt', () => setConn('connecting'));
    s.on('presence', (p) => setOnline(p.online));
    s.on('content:changed', scheduleRefetch);
    s.on('me:changed', (d) => { if (d && d.me) setMe(d.me); });
    s.on('session:revoked', (d) => { s.disconnect(); onLogout(d && d.reason, d && d.message); });
    s.on('announcement:new', (a) => toast({ title: 'Neue Ankündigung', body: a.title, duration: 7000 }));
    s.on('crew:assigned', (t) => toast({ title: `Neue ${t.phase === 'setup' ? 'Aufbau' : 'Abbau'}aufgabe für dich`, body: `${t.title} · ${t.start} Uhr`, duration: 8000 }));
    setSocket(s);
    const onVisible = () => { if (document.visibilityState === 'visible' && !s.connected) s.connect(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
      s.removeAllListeners();
      s.disconnect();
    };
  }, [token, onLogout, scheduleRefetch, handleApiError, toast]);

  const chat = useChat({ socket, token, me, active: view === 'chat', onAuthError: handleApiError });

  useEffect(() => {
    const onPop = () => setView(viewFromPath());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const go = useCallback((id) => {
    const v = ALL_VIEWS.find((x) => x.id === id);
    if (!v) return;
    if (window.location.pathname !== v.path) window.history.pushState({}, '', v.path);
    setView(id);
    if (id !== 'chat') window.scrollTo({ top: 0 });
  }, []);

  const notify = useNotifications({ socket, state, me: me || (state && state.me), go });
  const shift = useShift({ token, socket, me: me || (state && state.me) });
  const branding = state && state.branding;
  useEffect(() => { applyBranding(branding); }, [branding]);

  const doLogout = async () => {
    try { await api('/api/logout', { method: 'POST', token }); } catch (_) { /* offline: lokal abmelden */ }
    onLogout('logout');
  };

  if (!state) {
    return (
      <div className="center-page" style={{ minHeight: '100dvh' }}>
        <div className="col" style={{ alignItems: 'center', gap: 14 }}>
          {error ? (
            <>
              <div className="muted" style={{ maxWidth: 320, textAlign: 'center' }}>{error}</div>
              <button className="btn" onClick={loadState}><Icon name="refresh" size={16} />Erneut versuchen</button>
              <button className="btn ghost sm" onClick={() => onLogout('logout')}>Neu anmelden</button>
            </>
          ) : <Spinner />}
        </div>
      </div>
    );
  }

  const ctx = { state, me: me || state.me, online, go, chat, token, conn, socket, shift };

  return (
    <div className={`app-shell ${view !== 'chat' ? 'has-tabbar' : ''}`}>
      {conn !== 'online' ? (
        <div className="conn-banner">
          <div className="spinner" style={{ width: 14, height: 14 }} />
          {conn === 'connecting' ? 'Verbinde mit dem Event-Server …' : 'Keine Verbindung – Nachrichten werden nachgeladen, sobald du wieder im WLAN bist.'}
        </div>
      ) : null}
      <header className="topbar">
        <div className="container">
          <a className="brand" href="/" onClick={(e) => { e.preventDefault(); go('home'); }}>
            <span className={`logo ${state.branding && state.branding.logo ? 'custom' : ''}`}><BrandMark branding={state.branding} /></span>
            <span className="brand-name ellipsis hide-sm" style={{ maxWidth: 220 }}>{state.event.name}</span>
          </a>
          <nav className="pillnav main-nav" aria-label="Hauptnavigation">
            {VIEWS.map((v) => (
              <button key={v.id} className={view === v.id ? 'active' : ''} onClick={() => go(v.id)}>
                {v.label}{v.id === 'chat' && chat.unread > 0 ? <span className="badge-dot" /> : null}
              </button>
            ))}
          </nav>
          <div className="grow" />
          {view !== 'home' ? <span className="show-sm brand-name ellipsis" style={{ maxWidth: '46vw' }}>{state.event.name}</span> : null}
          <div className="row" style={{ gap: 8 }}>
            <span className="chip hide-sm" title="Verbundene Teilnehmer">
              <span className={`dot ${conn === 'online' ? 'green' : 'orange'}`} style={{ width: 6, height: 6, boxShadow: 'none' }} />
              {online} online
            </span>
            <ProfileMenu me={ctx.me} onLogout={doLogout} onNotify={() => go('notify')} />
          </div>
        </div>
      </header>

      <main className="container fade-in" style={{ flex: 1 }}>
        {view === 'home' && <Home ctx={ctx} />}
        {view === 'schedule' && <ScheduleView ctx={ctx} full />}
        {view === 'chat' && <ChatView ctx={ctx} />}
        {view === 'contacts' && <ContactsView ctx={ctx} full />}
        {view === 'crew' && <CrewView ctx={ctx} />}
        {view === 'notify' && <NotifyView ctx={ctx} notify={notify} />}
        {view === 'checkin' && <CheckinView ctx={ctx} />}
      </main>

      <nav className="tabbar" aria-label="Navigation">
        {VIEWS.map((v) => (
          <button key={v.id} className={view === v.id ? 'active' : ''} onClick={() => go(v.id)} aria-label={v.label} title={v.label}>
            <Icon name={v.icon} size={21} />
            {v.id === 'chat' && chat.unread > 0 && view !== 'chat' ? <span className="tab-badge" /> : null}
          </button>
        ))}
      </nav>
    </div>
  );
}

function ProfileMenu({ me, onLogout, onNotify }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  if (!me) return null;
  return (
    <div style={{ position: 'relative' }} ref={ref}>
      <button className="icon-btn" onClick={() => setOpen((o) => !o)} aria-label="Profil" aria-expanded={open}>
        <Icon name="user" size={18} />
      </button>
      {open ? (
        <div className="glass fade-in" style={{ position: 'absolute', right: 0, top: 48, width: 260, padding: 16, zIndex: 60 }}>
          <div className="label">Angemeldet als</div>
          <div className="h2 ellipsis mt-4">{me.name}</div>
          <div className="row mt-8 wrap gap-6">
            <span className="chip">{me.group}</span>
            <span className={`chip ${me.canWrite ? 'green' : ''}`}>{me.canWrite ? 'Chat: schreiben' : (me.canRead ? 'Chat: nur lesen' : 'Kein Chat-Zugriff')}</span>
          </div>
          <button className="btn block sm mt-16" onClick={() => { setOpen(false); onNotify(); }}><Icon name="bell" size={16} />Benachrichtigungen</button>
          <button className="btn block sm mt-8" onClick={onLogout}><Icon name="logout" size={16} />Abmelden / neu anmelden</button>
        </div>
      ) : null}
    </div>
  );
}
