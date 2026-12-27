import React, { useCallback, useEffect, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { BigNum, Empty, Sparkline } from '../lib/ui.jsx';
import { fmtDateTime, fmtTime } from '../lib/time.js';

export const ACTION_LABEL = {
  'participant.join': 'Teilnehmer beigetreten',
  'participant.ban': 'Teilnehmer gesperrt',
  'participant.unban': 'Sperre aufgehoben',
  'participant.logout': 'Teilnehmer abgemeldet',
  'participant.delete': 'Teilnehmer entfernt',
  'admin.login': 'Admin-Anmeldung',
  'admin.login_failed': 'Fehlgeschlagene Admin-Anmeldung',
  'admin.setup': 'Admin-Code eingerichtet',
  'admin.code': 'Admin-Code geändert',
  'code.create': 'Code erstellt',
  'code.update': 'Code geändert',
  'code.delete': 'Code gelöscht',
  'schedule.create': 'Programmpunkt erstellt',
  'schedule.update': 'Programmpunkt geändert',
  'schedule.shift': 'Programmpunkt verschoben',
  'schedule.move': 'Reihenfolge geändert',
  'schedule.delete': 'Programmpunkt gelöscht',
  'crew.create': 'Auf-/Abbau-Aufgabe erstellt',
  'crew.update': 'Auf-/Abbau-Aufgabe geändert',
  'crew.delete': 'Auf-/Abbau-Aufgabe gelöscht',
  'contact.create': 'Ansprechpartner erstellt',
  'contact.update': 'Ansprechpartner geändert',
  'contact.delete': 'Ansprechpartner gelöscht',
  'announcement.create': 'Ankündigung erstellt',
  'announcement.update': 'Ankündigung geändert',
  'announcement.publish': 'Ankündigung veröffentlicht',
  'announcement.unpublish': 'Ankündigung zurückgezogen',
  'announcement.delete': 'Ankündigung gelöscht',
  'message.delete': 'Nachricht gelöscht',
  'message.restore': 'Nachricht wiederhergestellt',
  'message.purge': 'Nachrichten entfernt',
  'message.admin': 'Admin-Nachricht gesendet',
  'settings.event': 'Veranstaltung geändert',
  'shift.checkin': 'Eingecheckt',
  'shift.checkout': 'Ausgecheckt',
  'shift.manual': 'Schicht manuell erfasst',
  'shift.edit': 'Schicht korrigiert',
  'shift.delete': 'Schicht gelöscht',
  'shift.checkout_all': 'Alle ausgecheckt',
  'shift.station_rotate': 'Check-in-QR-Code erneuert',
  'incident.create': 'Vorfall erfasst',
  'incident.update': 'Vorfall geändert',
  'incident.delete': 'Vorfall gelöscht',
  'report.pdf': 'Event-Bericht erstellt',
  'settings.branding': 'Branding geändert',
  'license.install': 'Lizenz eingetragen',
  'license.remove': 'Lizenz entfernt',
  'demo.load': 'Demo-Modus gestartet',
  'demo.end': 'Demo-Modus beendet',
  'template.save': 'Vorlage gespeichert',
  'template.upload': 'Vorlage importiert',
  'template.apply': 'Vorlage angewendet',
  'template.delete': 'Vorlage gelöscht',
  'schedule.import': 'Zeitplan importiert',
  'settings.server': 'Servereinstellungen geändert',
  'backup.create': 'Sicherung erstellt',
  'backup.delete': 'Sicherung gelöscht',
  'backup.restore': 'Datenbank wiederhergestellt',
};

export function fmtBytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0).replace('.', ',')} ${u[i]}`;
}

export default function Overview({ ctx }) {
  const { api, stats, socket, go } = ctx;
  const [data, setData] = useState(null);
  const [qr, setQr] = useState(null);
  const [logs, setLogs] = useState([]);

  const load = useCallback(() => {
    api('/api/admin/overview').then(setData).catch(() => {});
    api('/api/admin/logs').then((r) => setLogs(r.logs.slice(-80).reverse())).catch(() => {});
  }, [api]);

  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);
  useEffect(() => {
    if (!socket) return undefined;
    const onAct = (a) => setData((d) => (d ? { ...d, activity: [a, ...d.activity].slice(0, 25) } : d));
    const onNew = () => setData((d) => {
      if (!d) return d;
      const series = d.series.slice();
      if (series.length) series[series.length - 1] = { ...series[series.length - 1], n: series[series.length - 1].n + 1 };
      return { ...d, series };
    });
    socket.on('activity', onAct);
    socket.on('chat:new', onNew);
    return () => { socket.off('activity', onAct); socket.off('chat:new', onNew); };
  }, [socket]);

  const primary = stats && stats.urls ? stats.urls.primary : '';
  useEffect(() => { if (primary) api('/api/admin/qr').then(setQr).catch(() => {}); }, [primary, api]);

  const st = stats || (data && data.status);
  if (!st) return <div className="center-page"><div className="spinner" /></div>;
  const tz = st.event ? st.event.timezone : 'Europe/Berlin';
  const series = data ? data.series : [];
  const total12h = series.reduce((a, b) => a + b.n, 0);
  const labels = series.map((s, i) => (i % 6 === 0 ? fmtTime(s.t, tz) : ''));

  return (
    <div>
      <div className="section-head">
        <div>
          <div className="label">{st.event ? st.event.name : ''}</div>
          <h1 className="display mt-4" style={{ fontSize: 'clamp(32px,5vw,52px)' }}>Event Management</h1>
        </div>
        <div className="row wrap">
          <span className="chip green"><span className="dot green" style={{ width: 6, height: 6, boxShadow: 'none' }} />Server läuft</span>
          <span className={`chip ${st.database && st.database.ok ? '' : 'red'}`}><Icon name="database" size={13} />DB {st.database && st.database.ok ? 'OK' : 'Fehler'}</span>
        </div>
      </div>

      <div className="grid-4" style={{ marginBottom: 14 }}>
        <StatCard icon={<span className="status-ico green"><Icon name="check" size={13} stroke={2.4} /></span>} label="Online" value={st.online} sub="verbundene Teilnehmer" onClick={() => go('participants')} />
        <StatCard icon={<Icon name="users" size={16} />} label="Angemeldet" value={st.counts.participants} sub="aktive Sitzungen" onClick={() => go('participants')} />
        <StatCard icon={<Icon name="key" size={16} />} label="Aktive Codes" value={st.counts.codesActive} sub={`von ${st.counts.codesTotal} Codes`} onClick={() => go('codes')} />
        <StatCard icon={<Icon name="chat" size={16} />} label="Nachrichten" value={st.counts.messages} sub="im Chat gespeichert" onClick={() => go('messages')} />
      </div>

      <div className="home-grid">
        <div className="col" style={{ gap: 14 }}>
          <div className="card pad-lg">
            <div className="row-between">
              <span className="h2">Chat-Aktivität</span>
              <span className="dim small">letzte 12 Stunden · 30-min-Intervalle</span>
            </div>
            <div className="row mt-12" style={{ alignItems: 'baseline', gap: 10 }}>
              <BigNum value={total12h} />
              <span className="muted small">Nachrichten</span>
            </div>
            <div className="mt-12"><Sparkline data={series.map((s) => s.n)} labels={labels} /></div>
            <div className="row gap-18 mt-8 dim tiny">
              <span className="row gap-6"><span className="dot orange" style={{ width: 6, height: 6, boxShadow: 'none' }} />aktuelles Intervall</span>
              <span className="row gap-6"><span className="dot" style={{ width: 6, height: 6, background: '#fff' }} />Spitze</span>
              <span>– – Durchschnitt</span>
            </div>
          </div>

          <div className="card pad-lg">
            <div className="row-between" style={{ marginBottom: 6 }}><span className="h2">Letzte Aktivitäten</span></div>
            {!data ? <div className="spinner" /> : !data.activity.length ? <Empty icon="clock" title="Noch keine Aktivitäten" /> : (
              <div className="list">
                {data.activity.slice(0, 12).map((a, i) => (
                  <div className="list-item" key={i}>
                    <span className={`dot ${a.action.includes('failed') || a.action.includes('ban') ? 'red' : a.action.includes('delete') ? 'orange' : 'gray'}`} style={{ boxShadow: 'none' }} />
                    <div className="grow">
                      <div className="small">{ACTION_LABEL[a.action] || a.action}</div>
                      <div className="dim tiny ellipsis">{a.detail}</div>
                    </div>
                    <span className="dim tiny mono">{fmtDateTime(a.ts, tz)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card pad-lg">
            <div className="row-between" style={{ marginBottom: 10 }}><span className="h2">Serverprotokoll</span><button className="btn xs" onClick={load}><Icon name="refresh" size={13} />Aktualisieren</button></div>
            <div className="log-box">
              {logs.map((l, i) => <div key={i} className={l.level}>{fmtDateTime(l.ts, tz)} {l.msg}</div>)}
            </div>
          </div>
        </div>

        <aside className="col" style={{ gap: 14 }}>
          <div className="card pad-lg">
            <div className="h2">Zugang für Teilnehmer</div>
            <div className="row" style={{ justifyContent: 'center', margin: '16px 0' }}>
              <div className="qr-box">{qr ? <img src={qr.dataUrl} alt={`QR-Code für ${qr.url}`} /> : null}</div>
            </div>
            <div className="num-sm" style={{ fontSize: 22, textAlign: 'center', wordBreak: 'break-all' }}>{primary}</div>
            {st.urls && st.urls.hostname ? <div className="dim small mt-8" style={{ textAlign: 'center' }}>alternativ: {st.urls.hostname} {st.mdnsActive ? '' : '(mDNS inaktiv)'}</div> : null}
          </div>
          <div className="card pad-lg">
            <div className="h2" style={{ marginBottom: 12 }}>Server</div>
            <dl className="kv">
              <dt>Status</dt><dd>{st.state === 'running' ? 'läuft' : st.state}</dd>
              <dt>Seit</dt><dd>{st.startedAt ? fmtDateTime(st.startedAt, tz) : '–'}</dd>
              <dt>Port</dt><dd>{st.port}</dd>
              <dt>IPv4</dt><dd>{st.urls ? st.urls.all.map((a) => a.address).join(', ') || '–' : '–'}</dd>
              <dt>Datenbank</dt><dd>{st.database ? fmtBytes(st.database.size) : '–'}</dd>
              <dt>Gespeichert</dt><dd>{st.database && st.database.lastSavedAt ? fmtDateTime(st.database.lastSavedAt, tz) : '–'}</dd>
              <dt>Sicherungen</dt><dd>{st.database ? `${st.database.backupCount} (letzte ${st.database.lastBackupAt ? fmtTime(st.database.lastBackupAt, tz) : '–'})` : '–'}</dd>
              <dt>Ankündigungen</dt><dd>{st.counts.announcements} veröffentlicht</dd>
              <dt>Programmpunkte</dt><dd>{st.counts.schedule}</dd>
            </dl>
          </div>
        </aside>
      </div>
    </div>
  );
}

function StatCard({ icon, label, value, sub, onClick }) {
  return (
    <div className="card interactive" onClick={onClick} style={{ minHeight: 140, display: 'flex', flexDirection: 'column' }}>
      <span className="corner-arrow"><Icon name="arrowUpRight" size={15} /></span>
      <div className="row gap-6">{icon}<span className="label">{label}</span></div>
      <div style={{ marginTop: 'auto' }}><BigNum value={value} /></div>
      <div className="dim tiny mt-4">{sub}</div>
    </div>
  );
}
