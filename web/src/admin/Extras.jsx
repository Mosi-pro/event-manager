// Einstellungen-Karten: Branding, Lizenz, Demo-Modus, Vorlagen; Zeitplan-Import.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { download } from '../lib/api.js';
import { Icon } from '../lib/icons.jsx';
import { applyBranding, DEFAULT_ACCENT } from '../lib/brand.jsx';
import { Field, Modal } from '../lib/ui.jsx';
import { fmtDateTime } from '../lib/time.js';

const PRESETS = ['#f2912c', '#3fd17a', '#2f9bff', '#7b61ff', '#ff4d8d', '#ff453a', '#00c2b8', '#e5e5e5'];

export function BrandingSettings({ ctx }) {
  const [b, setB] = useState(null);
  const [color, setColor] = useState('');
  const [company, setCompany] = useState('');
  const [error, setError] = useState('');
  const file = useRef(null);
  useEffect(() => {
    fetch('/api/branding', { cache: 'no-store' }).then((r) => r.json()).then((x) => { setB(x); setColor(x.color || ''); setCompany(x.company || ''); }).catch(() => {});
  }, []);
  const done = (r, msg) => { setB((o) => ({ ...o, ...r.branding })); applyBranding(r.branding); ctx.toast({ type: 'success', body: msg }); };
  const save = async (e) => {
    e.preventDefault(); setError('');
    try { done(await ctx.api('/api/admin/settings/branding', { method: 'PUT', body: { color, company } }), 'Branding gespeichert'); } catch (err) { setError(err.message); }
  };
  const upload = async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    setError('');
    if (f.size > 400 * 1024) { setError('Das Logo ist zu groß (max. 400 KB). Bitte verkleinern.'); return; }
    try { done(await ctx.api('/api/admin/settings/branding/logo', { method: 'POST', raw: f }), 'Logo gespeichert'); } catch (err) { setError(err.message); }
  };
  const removeLogo = async () => { try { done(await ctx.api('/api/admin/settings/branding/logo', { method: 'DELETE' }), 'Logo entfernt'); } catch (err) { setError(err.message); } };
  if (!b) return <div className="card pad-lg"><div className="spinner" /></div>;
  const shown = color || DEFAULT_ACCENT;
  return (
    <form className="card pad-lg col gap-14" onSubmit={save}>
      <div className="row-between"><div className="h2">Branding</div><Icon name="palette" size={18} /></div>
      <p className="muted small" style={{ margin: 0 }}>Logo und Akzentfarbe des Veranstalters erscheinen in der Teilnehmer-App, im Admin-Bereich und in allen PDFs.</p>
      <Field label="Logo (PNG oder JPG, max. 400 KB, am besten hell auf transparent)">
        <div className="row wrap" style={{ gap: 10 }}>
          <div className="logo-preview">{b.logo ? <img src={b.logo} alt="Logo" /> : <span className="dim tiny">kein Logo</span>}</div>
          <button type="button" className="btn sm" onClick={() => file.current && file.current.click()}><Icon name="upload" size={14} />Hochladen</button>
          {b.logo ? <button type="button" className="btn sm ghost" onClick={removeLogo}><Icon name="trash" size={14} />Entfernen</button> : null}
          <input ref={file} type="file" accept="image/png,image/jpeg" hidden onChange={upload} />
        </div>
      </Field>
      <Field label="Akzentfarbe">
        <div className="row wrap" style={{ gap: 8 }}>
          {PRESETS.map((c) => <button key={c} type="button" className={`color-swatch ${shown.toLowerCase() === c ? 'active' : ''}`} style={{ background: c }} onClick={() => setColor(c === DEFAULT_ACCENT ? '' : c)} aria-label={`Farbe ${c}`} />)}
          <input type="color" value={shown} onChange={(e) => setColor(e.target.value)} style={{ width: 40, height: 32, background: 'none', border: 0, padding: 0 }} aria-label="Eigene Farbe" />
          <span className="mono small dim">{shown}</span>
        </div>
      </Field>
      <Field label="Veranstalter / Firma (optional)"><input className="input" value={company} onChange={(e) => setCompany(e.target.value)} maxLength={80} placeholder="z. B. Stadtwerke Musterstadt" /></Field>
      {error ? <div className="form-error">{error}</div> : null}
      <div><button className="btn primary">Branding speichern</button></div>
    </form>
  );
}

export function LicenseSettings({ ctx }) {
  const [d, setD] = useState(null);
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const file = useRef(null);
  const load = useCallback(() => ctx.api('/api/admin/license').then(setD).catch(() => {}), [ctx]);
  useEffect(() => { load(); }, [load]);
  const install = async (k) => {
    setError('');
    try { setD(await ctx.api('/api/admin/license', { method: 'POST', body: { key: k } })); setKey(''); ctx.toast({ type: 'success', body: 'Lizenz aktiviert. Vielen Dank!' }); } catch (err) { setError(err.message); }
  };
  const fromFile = async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (f) install((await f.text()).trim());
  };
  const remove = async () => {
    if (!await ctx.confirm({ title: 'Lizenz entfernen?', body: 'Das Programm läuft danach wieder als Testversion. Den Schlüssel kannst du jederzeit erneut eintragen.', danger: true, confirmLabel: 'Entfernen' })) return;
    try { setD(await ctx.api('/api/admin/license', { method: 'DELETE' })); } catch (err) { setError(err.message); }
  };
  if (!d) return <div className="card pad-lg"><div className="spinner" /></div>;
  const { license: l, usage: u } = d;
  return (
    <div className="card pad-lg col gap-14">
      <div className="row-between"><div className="h2">Lizenz</div>{l.licensed ? <span className="chip green">lizenziert</span> : <span className="chip orange">Testversion</span>}</div>
      {l.licensed ? (
        <div className="list">
          <div className="list-item"><span className="muted grow">Lizenziert für</span><span>{l.licensee}</span></div>
          <div className="list-item"><span className="muted grow">Edition</span><span>{l.edition}</span></div>
          <div className="list-item"><span className="muted grow">Lizenz-Nr.</span><span className="mono">{l.id}</span></div>
          <div className="list-item"><span className="muted grow">Gültig bis</span><span>{l.expires ? l.expires.split('-').reverse().join('.') : 'unbefristet'}</span></div>
          <div className="list-item"><span className="muted grow">Teilnehmer</span><span>{u.active}{u.max ? ` von ${u.max}` : ' (unbegrenzt)'}</span></div>
        </div>
      ) : (
        <>
          <p className="muted small" style={{ margin: 0 }}>
            Die Testversion hat alle Funktionen, erlaubt aber höchstens <b>{u.max} Teilnehmer</b> gleichzeitig ({u.active} angemeldet) und kennzeichnet PDFs als Testversion.
            {l.error ? <><br /><span style={{ color: '#ffbe7a' }}>{l.error}</span></> : null}
          </p>
          <Field label="Lizenzschlüssel"><textarea className="textarea mono" rows={3} value={key} onChange={(e) => setKey(e.target.value)} placeholder="EM1.…" spellCheck={false} style={{ fontSize: 12, minHeight: 70 }} /></Field>
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn primary" disabled={!key.trim()} onClick={() => install(key)}><Icon name="key" size={15} />Aktivieren</button>
            <button className="btn" onClick={() => file.current && file.current.click()}><Icon name="upload" size={15} />Lizenzdatei laden</button>
            <input ref={file} type="file" accept=".emlicense,.txt" hidden onChange={fromFile} />
          </div>
        </>
      )}
      {error ? <div className="form-error">{error}</div> : null}
      {l.licensed ? <div><button className="btn ghost sm" onClick={remove}>Lizenz entfernen</button></div> : null}
      <p className="dim tiny" style={{ margin: 0 }}>Die Lizenz wird offline geprüft und liegt im Datenordner unter config/license.key – sie bleibt beim Wiederherstellen von Sicherungen erhalten.</p>
    </div>
  );
}

export function DemoSettings({ ctx }) {
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => ctx.api('/api/admin/demo').then(setD).catch(() => {}), [ctx]);
  useEffect(() => { load(); }, [load, ctx.stats && ctx.stats.demo && ctx.stats.demo.active]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (fn, msg) => { setBusy(true); const r = await ctx.run(fn, msg); setBusy(false); if (r) setD(r); };
  const start = async () => {
    if (!await ctx.confirm({
      title: 'Demo-Modus starten?',
      body: 'Der aktuelle Stand wird zuerst gesichert. Danach werden Zeitplan, Chat, Schichten usw. durch eine Beispielveranstaltung ersetzt und alle Teilnehmer abgemeldet.\n\nBeim Beenden wird der vorherige Stand automatisch wiederhergestellt.',
      confirmLabel: 'Demo starten',
    })) return;
    act(() => ctx.api('/api/admin/demo/load', { method: 'POST' }), 'Demodaten geladen');
  };
  const end = async () => {
    if (!await ctx.confirm({ title: 'Demo beenden?', body: 'Alle Demodaten werden verworfen und der Stand vor dem Start der Demo wird wiederhergestellt. Teilnehmer, die sich während der Demo angemeldet haben, werden abgemeldet.', confirmLabel: 'Demo beenden' })) return;
    act(() => ctx.api('/api/admin/demo/end', { method: 'POST' }), 'Vorheriger Stand wiederhergestellt');
  };
  if (!d) return <div className="card pad-lg"><div className="spinner" /></div>;
  return (
    <div className="card pad-lg col gap-14">
      <div className="row-between"><div className="h2">Demo-Modus</div>{d.active ? <span className="chip" style={{ background: 'rgba(120,90,255,.16)', color: '#c9bcff', borderColor: 'rgba(120,90,255,.3)' }}>aktiv</span> : <Icon name="sparkle" size={18} />}</div>
      <p className="muted small" style={{ margin: 0 }}>
        Für Vorführungen beim Kunden: lädt eine komplette Beispielveranstaltung „Open Air 2026“ mit Programm rund um die aktuelle Uhrzeit,
        Crew, Chat, Schichten und Vorfällen. Melde dich mit einem Handy an (z. B. Code TECHNIK), um die Teilnehmer-Sicht zu zeigen.
      </p>
      {d.active ? (
        <>
          <div className="row-between list-item" style={{ padding: '10px 0' }}>
            <div><div>Live-Simulation</div><div className="dim tiny">Demo-Crew schreibt alle ~20 s Nachrichten und checkt ein/aus</div></div>
            <button className={`btn sm ${d.simulating ? '' : 'primary'}`} disabled={busy} onClick={() => act(() => ctx.api('/api/admin/demo/simulate', { method: 'POST', body: { on: !d.simulating } }))}>
              <Icon name={d.simulating ? 'stop' : 'play'} size={14} />{d.simulating ? 'Stoppen' : 'Starten'}
            </button>
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn" disabled={busy} onClick={() => act(() => ctx.api('/api/admin/demo/load', { method: 'POST' }), 'Demodaten neu geladen')}><Icon name="refresh" size={15} />Demo zurücksetzen</button>
            <button className="btn primary" disabled={busy} onClick={end}><Icon name="undo" size={15} />Demo beenden</button>
          </div>
        </>
      ) : <div><button className="btn primary" disabled={busy} onClick={start}><Icon name="play" size={15} />Demo starten</button></div>}
    </div>
  );
}

export function TemplateSettings({ ctx }) {
  const [list, setList] = useState(null);
  const [name, setName] = useState('');
  const [apply, setApply] = useState(null);
  const file = useRef(null);
  const load = useCallback(() => ctx.api('/api/admin/templates').then((r) => setList(r.templates)).catch(() => {}), [ctx]);
  useEffect(() => { load(); }, [load]);
  const tz = ctx.stats && ctx.stats.event ? ctx.stats.event.timezone : 'Europe/Berlin';
  const save = async (e) => {
    e.preventDefault();
    if (await ctx.run(() => ctx.api('/api/admin/templates', { method: 'POST', body: { name } }), 'Vorlage gespeichert')) { setName(''); load(); }
  };
  const upload = async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (f && await ctx.run(() => ctx.api('/api/admin/templates/upload', { method: 'POST', raw: f }), 'Vorlage importiert')) load();
  };
  const remove = async (t) => {
    if (!await ctx.confirm({ title: `Vorlage „${t.name}“ löschen?`, danger: true, confirmLabel: 'Löschen', body: 'Die aktuelle Veranstaltung bleibt unverändert.' })) return;
    if (await ctx.run(() => ctx.api(`/api/admin/templates/${t.id}`, { method: 'DELETE' }), 'Vorlage gelöscht')) load();
  };
  return (
    <div className="card pad-lg col gap-14">
      <div className="row-between"><div className="h2">Vorlagen</div><Icon name="layers" size={18} /></div>
      <p className="muted small" style={{ margin: 0 }}>Speichere eine fertige Veranstaltung (Programm, Ansprechpartner, Auf-/Abbau, Codes, Branding) und nutze sie für das nächste Event – mit neuem Datum.</p>
      <form className="row" style={{ gap: 8 }} onSubmit={save}>
        <input className="input grow" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Name, z. B. Stadtfest Standard" />
        <button className="btn primary" disabled={!name.trim()}>Speichern</button>
      </form>
      {list && list.length ? (
        <div className="list">
          {list.map((t) => (
            <div className="list-item" key={t.id}>
              <div className="grow">
                <div>{t.name}</div>
                <div className="dim tiny">{fmtDateTime(t.createdAt, tz)} · {t.summary.days} Tag(e), {t.summary.schedule} Programmpunkte, {t.summary.crew} Auf-/Abbau, {t.summary.contacts} Kontakte</div>
              </div>
              <div className="actions">
                <button className="btn xs" onClick={() => setApply(t)}>Anwenden</button>
                <button className="icon-btn sm" title="Als Datei herunterladen" aria-label="Herunterladen" onClick={() => ctx.run(() => download(`/api/admin/templates/${t.id}/download`, ctx.token, 'Vorlage.json'))}><Icon name="download" size={15} /></button>
                <button className="icon-btn sm" title="Löschen" aria-label="Löschen" onClick={() => remove(t)}><Icon name="trash" size={15} /></button>
              </div>
            </div>
          ))}
        </div>
      ) : list ? <p className="dim small" style={{ margin: 0 }}>Noch keine Vorlagen gespeichert.</p> : <div className="spinner" />}
      <div><button className="btn sm ghost" onClick={() => file.current && file.current.click()}><Icon name="upload" size={14} />Vorlagendatei importieren</button></div>
      <input ref={file} type="file" accept=".json,application/json" hidden onChange={upload} />
      {apply ? <ApplyTemplate ctx={ctx} tpl={apply} onClose={() => setApply(null)} /> : null}
    </div>
  );
}

function ApplyTemplate({ ctx, tpl, onClose }) {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [branding, setBranding] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setError('');
    try {
      const r = await ctx.api(`/api/admin/templates/${tpl.id}/apply`, { method: 'POST', body: { startDate: date, branding } });
      ctx.toast({ type: 'success', title: 'Vorlage angewendet', body: `Sicherung des alten Stands: ${r.backup}`, duration: 8000 });
      onClose();
      setTimeout(() => window.location.reload(), 600);
    } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <Modal title={`Vorlage „${tpl.name}“ anwenden`} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Abbrechen</button><button className="btn danger" disabled={busy} onClick={go}>Anwenden</button></>}>
      <div className="col gap-14">
        <p className="muted" style={{ margin: 0 }}>
          Ersetzt Zeitplan, Ansprechpartner, Auf-/Abbau und Ankündigungen (als Entwürfe). Chat, Schichten und Vorfälle werden geleert, alle Teilnehmer abgemeldet.
          Codes werden ergänzt. Vorher wird automatisch eine Sicherung angelegt.
        </p>
        <Field label="Erster Veranstaltungstag" hint="Alle Tage und Auf-/Abbau-Termine werden relativ zu diesem Datum verschoben.">
          <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <label className="row" style={{ gap: 10 }}><input type="checkbox" checked={branding} onChange={(e) => setBranding(e.target.checked)} />Branding (Logo, Farbe) aus der Vorlage übernehmen</label>
        {error ? <div className="form-error">{error}</div> : null}
      </div>
    </Modal>
  );
}

/** Zeitplan aus Excel/CSV importieren: Datei wählen → Vorschau → übernehmen. */
export function ScheduleImport({ ctx, event, onClose, onDone }) {
  const [fileObj, setFileObj] = useState(null);
  const [preview, setPreview] = useState(null);
  const [mode, setMode] = useState('append');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef(null);
  const choose = async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    setError(''); setPreview(null); setFileObj(f); setBusy(true);
    try { setPreview(await ctx.api('/api/admin/import/schedule', { method: 'POST', raw: f })); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const commit = async () => {
    setBusy(true); setError('');
    try {
      const r = await ctx.api(`/api/admin/import/schedule?commit=1&mode=${mode}`, { method: 'POST', raw: fileObj });
      ctx.toast({ type: 'success', body: `${r.imported} Programmpunkte importiert` });
      onDone();
    } catch (err) { setError(err.message); setBusy(false); }
  };
  const dayLabel = (n) => (event.days[n - 1] ? event.days[n - 1].label : `Tag ${n}`);
  return (
    <Modal title="Zeitplan importieren" wide onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Abbrechen</button>
        <button className="btn primary" disabled={busy || !preview || !preview.items.length} onClick={commit}>{preview ? `${preview.items.length} Programmpunkte übernehmen` : 'Übernehmen'}</button>
      </>}>
      <div className="col gap-14">
        <p className="muted small" style={{ margin: 0 }}>
          Excel (.xlsx) oder CSV mit Spalten wie <b>Tag, Start, Ende, Titel, Ort, Verantwortlich, Kategorie, Beschreibung</b>. Die Spaltennamen werden automatisch erkannt.
          „Tag“ ist die Nummer des Veranstaltungstags (1, 2 …) oder ein Datum.
        </p>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn primary" onClick={() => input.current && input.current.click()} disabled={busy}><Icon name="upload" size={15} />{fileObj ? 'Andere Datei wählen' : 'Datei wählen'}</button>
          <button className="btn ghost" onClick={() => ctx.run(() => download('/api/admin/import/zeitplan-vorlage.xlsx', ctx.token, 'Zeitplan-Importvorlage.xlsx'))}><Icon name="download" size={15} />Importvorlage (Excel)</button>
          <input ref={input} type="file" accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" hidden onChange={choose} />
          {fileObj ? <span className="dim small">{fileObj.name}</span> : null}
        </div>
        {busy && !preview ? <div className="spinner" /> : null}
        {error ? <div className="form-error">{error}</div> : null}
        {preview ? (
          <>
            {preview.errors.length ? (
              <div className="form-error">
                {preview.errors.length} Zeile(n) werden übersprungen:
                <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{preview.errors.slice(0, 8).map((e) => <li key={e.row}>Zeile {e.row}: {e.message}</li>)}</ul>
                {preview.errors.length > 8 ? <div>… und {preview.errors.length - 8} weitere</div> : null}
              </div>
            ) : <div className="form-ok">Alle Zeilen wurden erkannt.</div>}
            <div className="table-wrap" style={{ maxHeight: 320, overflow: 'auto' }}>
              <table className="table import-table">
                <thead><tr><th>Tag</th><th>Zeit</th><th>Titel</th><th>Ort</th><th>Verantwortlich</th></tr></thead>
                <tbody>{preview.items.map((it) => <tr key={it.line}><td>{dayLabel(it.day)}</td><td className="mono">{it.start}–{it.end}</td><td>{it.title}</td><td>{it.location}</td><td>{it.responsible}</td></tr>)}</tbody>
              </table>
            </div>
            <div className="row wrap" style={{ gap: 16 }}>
              <label className="row" style={{ gap: 8 }}><input type="radio" name="mode" checked={mode === 'append'} onChange={() => setMode('append')} />Zum bestehenden Zeitplan hinzufügen</label>
              <label className="row" style={{ gap: 8 }}><input type="radio" name="mode" checked={mode === 'replace'} onChange={() => setMode('replace')} />Bestehenden Zeitplan ersetzen</label>
            </div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}
