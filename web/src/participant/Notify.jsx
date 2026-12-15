import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, storage } from '../lib/api.js';
import { Icon } from '../lib/icons.jsx';
import { Switch, useToast } from '../lib/ui.jsx';
import {
  CURRENT_TAG, canNotify, closeTag, currentFocus, getPrefs, permission, platform, probeSecure,
  registration, requestPermission, secureUrl, setPrefs, show, support,
} from '../lib/notify.js';

const KIND_TEXT = {
  schedule: { title: 'Zeitplan aktualisiert', body: 'Der Zeitplan wurde geändert – tippe zum Ansehen.', url: '/zeitplan' },
  crew: { title: 'Auf- & Abbauplan aktualisiert', body: 'Aufgaben oder Zuweisungen wurden geändert.', url: '/aufbau-abbau' },
  contacts: { title: 'Ansprechpartner aktualisiert', body: 'Die Kontaktliste wurde geändert.', url: '/kontakte' },
  event: { title: 'Veranstaltung aktualisiert', body: 'Die Veranstaltungsdaten wurden geändert.', url: '/' },
  all: { title: 'Neue Daten', body: 'Die Veranstaltungsdaten wurden aktualisiert.', url: '/' },
};

/**
 * Löst System-Benachrichtigungen aus (nur wenn erlaubt) und hält die
 * Anzeige "aktuelle Aufgabe" aktuell.
 */
export function useNotifications({ socket, state, me, go }) {
  const [prefs, setPrefsState] = useState(getPrefs);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const pending = useRef(new Map());
  const lastKey = useRef(null);
  const meRef = useRef(me);
  meRef.current = me;
  const assignedAt = useRef(0);

  const updatePrefs = useCallback((p) => { setPrefs(p); setPrefsState(p); }, []);
  const hidden = () => document.visibilityState === 'hidden';

  // Service Worker früh registrieren und Navigation beim Antippen übernehmen
  useEffect(() => {
    if (!canNotify()) return undefined;
    registration().catch(() => {});
    const onMsg = (e) => {
      if (e.data && e.data.type === 'em:navigate') {
        const path = new URL(e.data.url).pathname;
        const map = { '/': 'home', '/zeitplan': 'schedule', '/chat': 'chat', '/kontakte': 'contacts', '/aufbau-abbau': 'crew' };
        if (map[path]) go(map[path]);
      }
    };
    navigator.serviceWorker.addEventListener('message', onMsg);
    return () => navigator.serviceWorker.removeEventListener('message', onMsg);
  }, [go]);

  // Ereignisse vom Server → Benachrichtigung (nur wenn die App nicht im Vordergrund ist)
  useEffect(() => {
    if (!socket) return undefined;
    const onAnn = (a) => {
      if (!prefsRef.current.content || !hidden()) return;
      show(`Ankündigung: ${a.title}`, { body: (a.body || '').slice(0, 180), tag: `em-ann-${a.id}`, data: { url: '/' } });
    };
    const onContent = ({ kind } = {}) => {
      const txt = KIND_TEXT[kind];
      if (!txt || !prefsRef.current.content) return;
      // Mehrere Änderungen kurz hintereinander zusammenfassen
      clearTimeout(pending.current.get(kind));
      pending.current.set(kind, setTimeout(() => {
        pending.current.delete(kind);
        // Wer gerade selbst eine Aufgabe bekommen hat, erhält dafür schon eine eigene Meldung
        if (kind === 'crew' && Date.now() - assignedAt.current < 6000) return;
        if (hidden()) show(txt.title, { body: txt.body, tag: `em-${kind}`, renotify: true, data: { url: txt.url } });
      }, 3000));
    };
    const onCrew = (t) => {
      assignedAt.current = Date.now();
      if (!prefsRef.current.content || !hidden()) return;
      show(`Neue ${t.phase === 'setup' ? 'Aufbau' : 'Abbau'}aufgabe für dich`, { body: `${t.title} · ${t.date ? t.date.split('-').reverse().slice(0, 2).join('.') + '. ' : ''}${t.start} Uhr`, tag: `em-crew-${t.id}`, renotify: true, data: { url: '/aufbau-abbau' } });
    };
    const onChat = (m) => {
      const self = meRef.current;
      if (!prefsRef.current.chat || !hidden() || !m || m.deleted || (self && m.pid === self.id)) return;
      show(m.name || 'Chat', { body: String(m.body || '').slice(0, 180), tag: 'em-chat', renotify: true, data: { url: '/chat' } });
    };
    socket.on('announcement:new', onAnn);
    socket.on('content:changed', onContent);
    socket.on('crew:assigned', onCrew);
    socket.on('chat:new', onChat);
    return () => {
      socket.off('announcement:new', onAnn);
      socket.off('content:changed', onContent);
      socket.off('crew:assigned', onCrew);
      socket.off('chat:new', onChat);
      for (const t of pending.current.values()) clearTimeout(t);
      pending.current.clear();
    };
  }, [socket]);

  // Aktuelle Aufgabe als stille, dauerhafte Benachrichtigung (Sperrbildschirm)
  useEffect(() => {
    const update = () => {
      if (!canNotify()) return;
      if (!prefs.current) {
        if (lastKey.current !== null) { lastKey.current = null; closeTag(CURRENT_TAG); }
        return;
      }
      const f = currentFocus(state, me);
      if (!f) {
        if (lastKey.current !== null) { lastKey.current = null; closeTag(CURRENT_TAG); }
        return;
      }
      if (f.key === lastKey.current) return;
      lastKey.current = f.key;
      show(f.title, { body: f.body, tag: CURRENT_TAG, silent: true, renotify: false, requireInteraction: true, data: { url: f.url, current: true } });
    };
    update();
    const t = setInterval(update, 30000);
    return () => clearInterval(t);
  }, [state, me, prefs.current]);

  return { prefs, updatePrefs };
}

/** Beim Abmelden alle Benachrichtigungen dieser Sitzung entfernen. */
export function clearNotifications() {
  if (support() !== 'ok') return;
  registration().then((reg) => reg && reg.getNotifications()).then((list) => (list || []).forEach((n) => n.close())).catch(() => {});
}

/**
 * Auf der HTTP-Seite: Wurde die sichere Verbindung früher schon eingerichtet,
 * automatisch auf HTTPS wechseln (Sitzung wird mitgenommen).
 */
export function useSecureUpgrade(token) {
  useEffect(() => {
    if (window.isSecureContext || window.location.protocol !== 'http:' || !token) return;
    if (storage.get('em_https') !== '1') return;
    let alive = true;
    probeSecure(3000).then((ok) => { if (ok && alive) window.location.replace(secureUrl()); });
    return () => { alive = false; };
  }, [token]);
}

/** Hinweiskarte auf der Startseite, solange keine Benachrichtigungen aktiv sind. */
export function NotifyHint({ ctx }) {
  const [hiddenHint, setHiddenHint] = useState(() => storage.get('em_notify_hint') === 'off');
  if (hiddenHint || canNotify()) return null;
  return (
    <div className="card" style={{ marginBottom: 14, borderColor: 'rgba(242,145,44,0.35)' }}>
      <div className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
        <span className="icon-btn sm" style={{ flex: 'none', pointerEvents: 'none' }}><Icon name="bell" size={16} /></span>
        <div className="grow">
          <div className="h3">Benachrichtigungen aufs Handy</div>
          <div className="dim small mt-4">Bei neuen Ankündigungen, Änderungen und Aufgaben eine Meldung erhalten – und die aktuelle Aufgabe auf dem Sperrbildschirm sehen.</div>
          <div className="row wrap gap-6 mt-12">
            <button className="btn sm primary" onClick={() => ctx.go('notify')}>Einrichten</button>
            <button className="btn sm ghost" onClick={() => { storage.set('em_notify_hint', 'off'); setHiddenHint(true); }}>Später</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Step({ n, title, done, children }) {
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="row" style={{ gap: 12, alignItems: 'center', marginBottom: 10 }}>
        <span className={`chip ${done ? 'green' : 'white'}`} style={{ minWidth: 28, justifyContent: 'center' }}>{done ? <Icon name="check" size={13} /> : n}</span>
        <span className="h3">{title}</span>
      </div>
      {children}
    </div>
  );
}

const ol = { margin: '8px 0 0', paddingLeft: 20, lineHeight: 1.6 };

function CertSteps({ os }) {
  if (os === 'ios') {
    return (
      <ol className="small muted" style={ol}>
        <li>Diese Seite in <b>Safari</b> öffnen und oben „Zertifikat laden“ tippen → <b>Zulassen</b>.</li>
        <li><b>Einstellungen</b> öffnen → oben „Profil geladen“ → <b>Installieren</b> (Code eingeben) → Installieren.</li>
        <li><b>Einstellungen → Allgemein → Info → Zertifikatsvertrauenseinstellungen</b> → den Schalter bei „Event Manager lokale CA …“ einschalten.</li>
        <li>Zurück zur App und unten „Prüfen und wechseln“ tippen.</li>
      </ol>
    );
  }
  if (os === 'android') {
    return (
      <ol className="small muted" style={ol}>
        <li>Oben „Zertifikat laden“ tippen – die Datei landet in „Downloads“.</li>
        <li><b>Einstellungen</b> öffnen und in der Suche <b>„Zertifikat“</b> eingeben → <b>CA-Zertifikat</b> bzw. „Zertifikat installieren → CA-Zertifikat“ wählen.<br /><span className="dim">(z. B. Samsung: Sicherheit und Datenschutz → Weitere Sicherheitseinstellungen → Zertifikat installieren. Pixel: Sicherheit → Weitere Einstellungen → Verschlüsselung und Anmeldedaten → Zertifikat installieren.)</span></li>
        <li>Die Warnung bestätigen („Trotzdem installieren“), Displaysperre bestätigen und <b>EventManager-Zertifikat.crt</b> aus „Downloads“ auswählen.</li>
        <li>Chrome einmal ganz schließen und wieder öffnen, dann unten „Prüfen und wechseln“ tippen.</li>
      </ol>
    );
  }
  return (
    <ol className="small muted" style={ol}>
      <li>„Zertifikat laden“ und die Datei öffnen.</li>
      <li>Windows: „Zertifikat installieren“ → Aktueller Benutzer → Speicher „Vertrauenswürdige Stammzertifizierungsstellen“. macOS: in der Schlüsselbundverwaltung öffnen und auf „Immer vertrauen“ stellen.</li>
      <li>Browser neu starten und unten „Prüfen und wechseln“ wählen.</li>
    </ol>
  );
}

export default function NotifyView({ ctx, notify }) {
  const toast = useToast();
  const [tls, setTls] = useState(null);
  const [os, setOs] = useState(platform.ios ? 'ios' : (platform.android ? 'android' : 'other'));
  const [busy, setBusy] = useState(false);
  const [probeFail, setProbeFail] = useState(false);
  const [perm, setPerm] = useState(permission);
  const sup = support();
  const { prefs, updatePrefs } = notify;

  useEffect(() => { api('/api/tls').then(setTls).catch(() => setTls({ available: false })); }, []);

  const check = async () => {
    setBusy(true); setProbeFail(false);
    const ok = await probeSecure();
    setBusy(false);
    if (ok) { storage.set('em_https', '1'); window.location.href = secureUrl('/benachrichtigungen'); } else setProbeFail(true);
  };
  const allow = async () => {
    try { setPerm(await requestPermission()); } catch (e) { toast({ type: 'error', title: 'Nicht möglich', body: e.message }); }
  };
  const test = async () => {
    const ok = await show('Testbenachrichtigung', { body: 'So sehen Meldungen vom Event Manager aus.', tag: 'em-test', data: { url: '/benachrichtigungen' } });
    toast(ok ? { type: 'success', body: 'Gesendet – schau in die Benachrichtigungsleiste.' } : { type: 'error', body: 'Benachrichtigung konnte nicht angezeigt werden.' });
  };

  return (
    <div style={{ maxWidth: 680 }}>
      <div className="section-head" style={{ marginTop: 6 }}>
        <div><div className="label">Einstellungen</div><h1 className="h1 mt-4" style={{ fontSize: 34, fontWeight: 200 }}>Benachrichtigungen</h1></div>
      </div>

      {sup === 'insecure' ? (
        <>
          <p className="muted small" style={{ margin: '0 0 14px' }}>
            Handys erlauben Benachrichtigungen nur über eine verschlüsselte Verbindung. Dafür wird einmalig ein Sicherheitszertifikat des
            Event-Laptops installiert. Es gilt nur für Adressen im lokalen Netzwerk und kann nach der Veranstaltung wieder entfernt werden.
          </p>
          {tls && !tls.available ? (
            <div className="card" style={{ marginBottom: 14, borderColor: 'rgba(242,145,44,0.45)' }}>
              <div className="h3">Über diese Adresse nicht möglich</div>
              <div className="dim small mt-4">Die sichere Verbindung funktioniert nur über die WLAN-Adresse des Event-Laptops (z. B. 192.168.x.x). Bitte die Adresse vom Aushang bzw. QR-Code verwenden.</div>
            </div>
          ) : null}
          <Step n={1} title="Sicherheitszertifikat installieren (einmalig)">
            <div className="segmented" style={{ marginBottom: 4 }}>
              {[['ios', 'iPhone/iPad'], ['android', 'Android'], ['other', 'Computer']].map(([id, l]) => <button key={id} className={os === id ? 'active' : ''} onClick={() => setOs(id)}>{l}</button>)}
            </div>
            <div className="mt-8"><a className="btn primary sm" href="/zertifikat/eventmanager-ca.crt" download="EventManager-Zertifikat.crt"><Icon name="download" size={15} />Zertifikat laden</a></div>
            <CertSteps os={os} />
            {tls && tls.fingerprint ? <div className="dim tiny mt-8" style={{ wordBreak: 'break-all' }}>{tls.name} · SHA-256 {tls.fingerprint}</div> : null}
          </Step>
          <Step n={2} title="Sichere Verbindung öffnen">
            <div className="dim small">Danach wechselt die App auf die verschlüsselte Adresse – du bleibst angemeldet.</div>
            <button className="btn primary sm mt-12" onClick={check} disabled={busy}>{busy ? <span className="spinner" style={{ width: 14, height: 14 }} /> : <Icon name="shield" size={15} />}Prüfen und wechseln</button>
            {probeFail ? (
              <div className="form-error mt-8">
                Das Zertifikat wird noch nicht vertraut. {os === 'ios' ? 'Bitte prüfen, ob unter „Zertifikatsvertrauenseinstellungen“ der Schalter eingeschaltet ist.' : 'Bitte prüfen, ob es als CA-Zertifikat installiert ist, und den Browser neu starten.'}
              </div>
            ) : null}
          </Step>
        </>
      ) : null}

      {sup === 'unsupported' ? (
        <Step n={3} title={platform.ios ? 'Zum Home-Bildschirm hinzufügen' : 'Browser unterstützt keine Benachrichtigungen'}>
          {platform.ios ? (
            <ol className="small muted" style={ol}>
              <li>Auf dem iPhone sind Benachrichtigungen nur für Web-Apps auf dem Home-Bildschirm möglich (ab iOS 16.4).</li>
              <li>In Safari unten auf <b>Teilen</b> → <b>Zum Home-Bildschirm</b> tippen.</li>
              <li>Den Event Manager über das neue Symbol öffnen, neu anmelden und hier „Benachrichtigungen erlauben“ wählen.</li>
            </ol>
          ) : <div className="dim small">Bitte Chrome (Android) oder Safari (iPhone) verwenden.</div>}
        </Step>
      ) : null}

      {sup === 'ok' ? (
        <>
          <Step n={3} title="Benachrichtigungen erlauben" done={perm === 'granted'}>
            {perm === 'granted' ? <div className="dim small">Erlaubt. Du kannst unten auswählen, worüber du informiert wirst.</div> : null}
            {perm === 'default' ? <button className="btn primary sm" onClick={allow}><Icon name="bell" size={15} />Benachrichtigungen erlauben</button> : null}
            {perm === 'denied' ? <div className="form-error">Benachrichtigungen sind für diese Seite blockiert. Bitte in den Website-Einstellungen des Browsers (Schloss-Symbol neben der Adresse → Berechtigungen) erlauben und die Seite neu laden.</div> : null}
          </Step>
          {perm === 'granted' ? (
            <div className="card" style={{ marginBottom: 14 }}>
              {[
                ['content', 'Neue Inhalte', 'Ankündigungen, Änderungen am Zeitplan, Auf- & Abbau und neue Aufgaben für dich'],
                ['current', 'Aktuelle Aufgabe dauerhaft anzeigen', 'Stille Meldung mit dem, was gerade dran ist – sichtbar in der Benachrichtigungsleiste und auf dem Sperrbildschirm'],
                ['chat', 'Chat-Nachrichten', 'Jede neue Nachricht im Gruppenchat'],
              ].map(([k, t, d]) => (
                <div key={k} className="row-between" style={{ padding: '10px 0', gap: 14, borderBottom: '1px solid var(--line)' }}>
                  <div><div className="h3">{t}</div><div className="dim small mt-4">{d}</div></div>
                  <Switch checked={prefs[k]} onChange={(v) => updatePrefs({ ...prefs, [k]: v })} label={t} />
                </div>
              ))}
              <button className="btn sm mt-12" onClick={test}><Icon name="send" size={15} />Testbenachrichtigung</button>
            </div>
          ) : null}
        </>
      ) : null}

      <div className="card card-2" style={{ padding: 16 }}>
        <div className="h3">Gut zu wissen</div>
        <ul className="small muted" style={ol}>
          <li>Es gibt kein Internet – Meldungen kommen direkt vom Event-Laptop, solange die App im Hintergrund geöffnet ist. Wird der Browser vom Handy beendet oder aus der App-Liste gewischt, kommen keine Meldungen, bis du die App wieder öffnest.</li>
          <li>Android: Für zuverlässige Meldungen in den Akku-Einstellungen für Chrome „Nicht optimieren“ bzw. „Uneingeschränkt“ wählen.</li>
          <li>Damit die aktuelle Aufgabe auf dem Sperrbildschirm erscheint, müssen Benachrichtigungsinhalte auf dem Sperrbildschirm erlaubt sein (Handy-Einstellungen → Benachrichtigungen).</li>
          <li>Nach der Veranstaltung kann das Zertifikat wieder gelöscht werden (iPhone: Einstellungen → Allgemein → VPN und Geräteverwaltung; Android: Einstellungen → „Nutzerzertifikate“ suchen).</li>
        </ul>
      </div>
    </div>
  );
}
