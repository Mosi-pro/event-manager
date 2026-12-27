import React, { useCallback, useEffect, useRef, useState } from 'react';
import { download } from '../lib/api.js';
import { Icon } from '../lib/icons.jsx';
import { Empty, Field, Switch } from '../lib/ui.jsx';
import { fmtDateTime, fmtDateLabel } from '../lib/time.js';
import { fmtBytes } from './Overview.jsx';
import { BrandingSettings, DemoSettings, LicenseSettings, TemplateSettings } from './Extras.jsx';

const KIND = { manual: 'Manuell', auto: 'Automatisch', startup: 'Programmstart', shutdown: 'Beenden', 'pre-restore': 'Vor Wiederherstellung', 'pre-demo': 'Vor Demo', 'pre-template': 'Vor Vorlage' };

export default function Settings({ ctx }) {
  const { api } = ctx;
  const [data, setData] = useState(null);
  const load = useCallback(() => api('/api/admin/settings').then(setData).catch(() => {}), [api]);
  useEffect(() => { load(); }, [load]);
  if (!data) return <div className="center-page"><div className="spinner" /></div>;
  return (
    <div>
      <div className="section-head">
        <div><div className="label">Konfiguration</div><h1 className="h1 mt-4" style={{ fontSize: 34, fontWeight: 200 }}>Einstellungen</h1></div>
      </div>
      <div className="home-grid">
        <div className="col" style={{ gap: 14 }}>
          <EventSettings ctx={ctx} data={data} onSaved={load} />
          <BrandingSettings ctx={ctx} />
          <TemplateSettings ctx={ctx} />
          <DatabaseSettings ctx={ctx} tz={data.event.timezone} />
        </div>
        <div className="col" style={{ gap: 14 }}>
          <LicenseSettings ctx={ctx} />
          <DemoSettings ctx={ctx} />
          <ServerSettings ctx={ctx} data={data} onSaved={load} />
          <AdminCode ctx={ctx} />
        </div>
      </div>
    </div>
  );
}

function EventSettings({ ctx, data, onSaved }) {
  const [v, setV] = useState({ name: data.event.name, subtitle: data.event.subtitle, timezone: data.event.timezone, days: data.event.days.map((d) => ({ ...d })) });
  const [error, setError] = useState('');
  const setDay = (i, k, val) => setV((o) => ({ ...o, days: o.days.map((d, j) => (j === i ? { ...d, [k]: val } : d)) }));
  const addDay = () => setV((o) => {
    const last = o.days[o.days.length - 1];
    let date = new Date().toISOString().slice(0, 10);
    if (last) { const d = new Date(last.date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); date = d.toISOString().slice(0, 10); }
    return { ...o, days: [...o.days, { date, label: `Tag ${o.days.length + 1}` }] };
  });
  const save = async (e) => {
    e.preventDefault(); setError('');
    try {
      await ctx.api('/api/admin/settings/event', { method: 'PUT', body: v });
      ctx.toast({ type: 'success', body: 'Veranstaltung gespeichert' });
      onSaved();
    } catch (err) { setError(err.message); }
  };
  return (
    <form className="card pad-lg col gap-14" onSubmit={save}>
      <div className="h2">Veranstaltung</div>
      <Field label="Veranstaltungsname"><input className="input" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} maxLength={80} /></Field>
      <Field label="Untertitel (optional)"><input className="input" value={v.subtitle} onChange={(e) => setV({ ...v, subtitle: e.target.value })} maxLength={120} placeholder="z. B. Ort oder Motto" /></Field>
      <Field label="Zeitzone" hint="Bestimmt, welcher Programmpunkt als „jetzt“ gilt. Standard: Europe/Berlin.">
        <select className="select" value={v.timezone} onChange={(e) => setV({ ...v, timezone: e.target.value })}>
          {data.timezones.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </Field>
      <div>
        <div className="label" style={{ marginBottom: 8, paddingLeft: 4 }}>Veranstaltungstage</div>
        <div className="col gap-6">
          {v.days.map((d, i) => (
            <div className="row" key={i}>
              <span className="chip" style={{ width: 54, justifyContent: 'center' }}>{i + 1}</span>
              <input className="input" type="date" value={d.date} onChange={(e) => setDay(i, 'date', e.target.value)} style={{ maxWidth: 190 }} aria-label={`Datum Tag ${i + 1}`} />
              <input className="input grow" value={d.label} onChange={(e) => setDay(i, 'label', e.target.value)} maxLength={40} aria-label={`Bezeichnung Tag ${i + 1}`} />
              <span className="dim small hide-sm" style={{ width: 80 }}>{d.date ? fmtDateLabel(d.date) : ''}</span>
              <button type="button" className="icon-btn sm" disabled={v.days.length <= 1} onClick={() => setV((o) => ({ ...o, days: o.days.filter((_, j) => j !== i) }))} aria-label="Tag entfernen" title="Tag entfernen"><Icon name="minus" size={15} /></button>
            </div>
          ))}
        </div>
        <button type="button" className="btn sm mt-8" onClick={addDay} disabled={v.days.length >= 14}><Icon name="plus" size={14} />Tag hinzufügen</button>
      </div>
      {error ? <div className="form-error">{error}</div> : null}
      <div><button className="btn primary">Speichern</button></div>
    </form>
  );
}

function ServerSettings({ ctx, data, onSaved }) {
  const c = data.config;
  const [v, setV] = useState({ port: c.port, hostname: c.hostname, mdns: c.mdns, preferredIp: c.preferredIp || '', backupIntervalMinutes: c.backupIntervalMinutes, backupKeep: c.backupKeep });
  const [error, setError] = useState('');
  const save = async (e) => {
    e.preventDefault(); setError('');
    if (Number(v.port) !== c.port) {
      const ok = await ctx.confirm({ title: 'Port ändern?', body: `Der Server startet auf Port ${v.port} neu. Alle Geräte verbinden sich neu; der QR-Code ändert sich. Diese Seite wird auf die neue Adresse umgeleitet.`, confirmLabel: 'Port ändern' });
      if (!ok) return;
    }
    try {
      const r = await ctx.api('/api/admin/settings/server', { method: 'PUT', body: { ...v, port: Number(v.port), backupIntervalMinutes: Number(v.backupIntervalMinutes), backupKeep: Number(v.backupKeep) } });
      ctx.toast({ type: 'success', body: 'Servereinstellungen gespeichert' });
      if (r.portChanged) {
        const target = `${window.location.protocol}//${window.location.hostname}:${r.config.port}/admin/settings`;
        setTimeout(() => { window.location.href = target; }, 2500);
      } else onSaved();
    } catch (err) { setError(err.message); }
  };
  return (
    <form className="card pad-lg col gap-14" onSubmit={save}>
      <div className="h2">Server & Netzwerk</div>
      <dl className="kv">
        <dt>Teilnehmer-Adresse</dt><dd>{data.urls.primary}</dd>
        <dt>Admin-Adresse</dt><dd>{data.urls.admin}</dd>
        {data.urls.hostname ? <><dt>Lokaler Hostname</dt><dd>{data.urls.hostname}</dd></> : null}
        <dt>Datenverzeichnis</dt><dd>{data.dataDir}</dd>
      </dl>
      <Field label="Bevorzugte Netzwerkadresse (für QR-Code)" hint="Automatisch = WLAN/LAN-Adresse im privaten Bereich wird bevorzugt.">
        <select className="select" value={v.preferredIp} onChange={(e) => setV({ ...v, preferredIp: e.target.value })}>
          <option value="">Automatisch</option>
          {data.urls.all.map((a) => <option key={a.address} value={a.address}>{a.address} ({a.name}{a.virtual ? ', virtuell' : ''})</option>)}
        </select>
      </Field>
      <div className="grid-2 stack-sm">
        <Field label="Port"><input className="input" type="number" min={1024} max={65535} value={v.port} onChange={(e) => setV({ ...v, port: e.target.value })} /></Field>
        <Field label="Lokaler Hostname (.local)"><input className="input" value={v.hostname} onChange={(e) => setV({ ...v, hostname: e.target.value })} maxLength={63} /></Field>
      </div>
      <div className="row"><Switch checked={v.mdns} onChange={(x) => setV({ ...v, mdns: x })} label="mDNS" /><span>Hostname per mDNS im WLAN bekanntgeben (die IP-Adresse funktioniert immer)</span></div>
      <div className="grid-2 stack-sm">
        <Field label="Automatische Sicherung alle … Minuten" hint="0 = aus"><input className="input" type="number" min={0} max={1440} value={v.backupIntervalMinutes} onChange={(e) => setV({ ...v, backupIntervalMinutes: e.target.value })} /></Field>
        <Field label="Automatische Sicherungen behalten"><input className="input" type="number" min={1} max={1000} value={v.backupKeep} onChange={(e) => setV({ ...v, backupKeep: e.target.value })} /></Field>
      </div>
      {error ? <div className="form-error">{error}</div> : null}
      <div><button className="btn primary">Speichern</button></div>
    </form>
  );
}

function AdminCode({ ctx }) {
  const [v, setV] = useState({ current: '', next: '', next2: '' });
  const [error, setError] = useState('');
  const save = async (e) => {
    e.preventDefault(); setError('');
    if (v.next.length < 6) return setError('Der neue Admin-Code muss mindestens 6 Zeichen lang sein.');
    if (v.next !== v.next2) return setError('Die neuen Codes stimmen nicht überein.');
    try {
      await ctx.api('/api/admin/settings/admin-code', { method: 'POST', body: { current: v.current, next: v.next } });
      ctx.toast({ type: 'success', body: 'Admin-Code geändert. Bitte neu anmelden.' });
      setTimeout(() => { localStorage.removeItem('em_admin_token'); window.location.reload(); }, 1200);
    } catch (err) { setError(err.message); }
  };
  return (
    <form className="card pad-lg col gap-14" onSubmit={save}>
      <div className="h2">Admin-Code ändern</div>
      <Field label="Aktueller Admin-Code"><input className="input" type="password" value={v.current} onChange={(e) => setV({ ...v, current: e.target.value })} autoComplete="current-password" /></Field>
      <div className="grid-2 stack-sm">
        <Field label="Neuer Admin-Code"><input className="input" type="password" value={v.next} onChange={(e) => setV({ ...v, next: e.target.value })} autoComplete="new-password" /></Field>
        <Field label="Wiederholen"><input className="input" type="password" value={v.next2} onChange={(e) => setV({ ...v, next2: e.target.value })} autoComplete="new-password" /></Field>
      </div>
      {error ? <div className="form-error">{error}</div> : null}
      <div><button className="btn" disabled={!v.current || !v.next}>Admin-Code ändern</button></div>
    </form>
  );
}

function DatabaseSettings({ ctx, tz }) {
  const { api, run, confirm, token } = ctx;
  const [data, setData] = useState(null);
  const fileRef = useRef(null);
  const load = useCallback(() => api('/api/admin/backups').then(setData).catch(() => {}), [api]);
  useEffect(() => { load(); }, [load]);

  const create = async () => { if (await run(() => api('/api/admin/backups', { method: 'POST' }), 'Sicherung erstellt')) load(); };
  const restore = async (b) => {
    if (!(await confirm({ title: 'Datenbank wiederherstellen?', danger: true, confirmLabel: 'Wiederherstellen', body: `Der aktuelle Stand wird durch die Sicherung „${b.name}“ ersetzt.\nVorher wird automatisch eine Sicherung des aktuellen Stands angelegt.` }))) return;
    if (await run(() => api(`/api/admin/backups/${encodeURIComponent(b.name)}/restore`, { method: 'POST' }), 'Datenbank wiederhergestellt')) load();
  };
  const remove = async (b) => {
    if (!(await confirm({ title: 'Sicherung löschen?', body: b.name, danger: true, confirmLabel: 'Löschen' }))) return;
    if (await run(() => api(`/api/admin/backups/${encodeURIComponent(b.name)}`, { method: 'DELETE' }), 'Sicherung gelöscht')) load();
  };
  const dl = (path, name) => run(() => download(path, token, name));
  const upload = async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (!(await confirm({ title: 'Hochgeladene Datenbank einspielen?', danger: true, confirmLabel: 'Wiederherstellen', body: `„${f.name}“ (${fmtBytes(f.size)}) ersetzt den aktuellen Stand. Vorher wird automatisch gesichert.` }))) return;
    const buf = await f.arrayBuffer();
    if (await run(() => api('/api/admin/restore-upload', { method: 'POST', raw: buf }), 'Datenbank wiederhergestellt')) load();
  };

  return (
    <div className="card pad-lg">
      <div className="row-between wrap" style={{ marginBottom: 12 }}>
        <span className="h2">Datenbank & Sicherungen</span>
        <div className="row wrap gap-6">
          <button className="btn sm primary" onClick={create}><Icon name="database" size={14} />Jetzt sichern</button>
          <button className="btn sm" onClick={() => fileRef.current && fileRef.current.click()}><Icon name="upload" size={14} />Datei einspielen</button>
          <input ref={fileRef} type="file" accept=".sqlite,.db,application/octet-stream" hidden onChange={upload} />
        </div>
      </div>
      {data ? (
        <dl className="kv" style={{ marginBottom: 14 }}>
          <dt>Datei</dt><dd>{data.database.file}</dd>
          <dt>Größe</dt><dd>{fmtBytes(data.database.size)}</dd>
          <dt>Zuletzt gespeichert</dt><dd>{data.database.lastSavedAt ? fmtDateTime(data.database.lastSavedAt, tz) : '–'}</dd>
          <dt>Automatisch</dt><dd>{data.interval ? `alle ${data.interval} Minuten` : 'deaktiviert'}</dd>
        </dl>
      ) : null}
      <div className="row wrap gap-6" style={{ marginBottom: 14 }}>
        <span className="label" style={{ marginRight: 4 }}>Export:</span>
        <button className="btn xs" onClick={() => dl('/api/admin/export/database', 'eventmanager.sqlite')}><Icon name="download" size={13} />Datenbank (.sqlite)</button>
        <button className="btn xs" onClick={() => dl('/api/admin/export/messages.csv', 'chat.csv')}><Icon name="download" size={13} />Chat (.csv)</button>
        <button className="btn xs" onClick={() => dl('/api/admin/export/data.json', 'export.json')}><Icon name="download" size={13} />Alle Daten (.json)</button>
      </div>
      {!data ? <div className="spinner" /> : !data.backups.length ? <Empty icon="database" title="Noch keine Sicherungen" /> : (
        <div className="list" style={{ maxHeight: 380, overflowY: 'auto' }}>
          {data.backups.map((b) => (
            <div className="list-item" key={b.name}>
              <div className="grow">
                <div className="small">{fmtDateTime(b.createdAt, tz)} <span className="chip" style={{ marginLeft: 6 }}>{KIND[b.kind] || b.kind}</span></div>
                <div className="dim tiny ellipsis">{b.name} · {fmtBytes(b.size)}</div>
              </div>
              <div className="actions">
                <button className="icon-btn sm" title="Herunterladen" aria-label="Herunterladen" onClick={() => dl(`/api/admin/backups/${encodeURIComponent(b.name)}/download`, b.name)}><Icon name="download" size={14} /></button>
                <button className="btn xs" onClick={() => restore(b)}><Icon name="undo" size={13} />Wiederherstellen</button>
                <button className="icon-btn sm" title="Löschen" aria-label="Löschen" onClick={() => remove(b)}><Icon name="trash" size={14} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
