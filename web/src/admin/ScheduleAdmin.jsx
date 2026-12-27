import React, { useCallback, useEffect, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { Empty, Field, Modal, Switch, useTick } from '../lib/ui.jsx';
import { fmtDateLabel, itemStatus, zonedNow } from '../lib/time.js';
import { DaySwitcher, defaultDay } from '../participant/Schedule.jsx';
import { PdfButton } from '../participant/Crew.jsx';
import { ScheduleImport } from './Extras.jsx';

const EMPTY = { start: '09:00', end: '10:00', title: '', description: '', location: '', responsible: '', category: '', active: true };

export default function ScheduleAdmin({ ctx }) {
  const { api, run, confirm } = ctx;
  const [data, setData] = useState(null);
  const [day, setDay] = useState(null);
  const [edit, setEdit] = useState(null);
  const [importing, setImporting] = useState(false);
  useTick(30000);

  const load = useCallback(() => api('/api/admin/schedule').then((r) => {
    setData(r);
    setDay((d) => d || defaultDay(r.event.days, r.event.timezone));
  }).catch(() => {}), [api]);
  useEffect(() => { load(); }, [load]);

  if (!data) return <div className="center-page"><div className="spinner" /></div>;
  const { event, schedule } = data;
  const safeDay = Math.min(day || 1, Math.max(1, event.days.length));
  const items = schedule.filter((s) => s.day === safeDay);
  const zn = zonedNow(event.timezone);
  const dayInfo = event.days[safeDay - 1];

  const toggle = async (it) => { if (await run(() => api(`/api/admin/schedule/${it.id}`, { method: 'PUT', body: { active: !it.active } }), it.active ? 'Programmpunkt deaktiviert' : 'Programmpunkt aktiviert')) load(); };
  const shift = async (it, minutes) => { if (await run(() => api(`/api/admin/schedule/${it.id}/shift`, { method: 'POST', body: { minutes } }), `Um ${minutes > 0 ? '+' : ''}${minutes} min verschoben`)) load(); };
  const move = async (it, direction) => { if (await run(() => api(`/api/admin/schedule/${it.id}/move`, { method: 'POST', body: { direction } }))) load(); };
  const remove = async (it) => {
    if (!(await confirm({ title: 'Programmpunkt löschen?', body: `„${it.title}“ (${it.start}–${it.end}) wird endgültig gelöscht.`, danger: true, confirmLabel: 'Löschen' }))) return;
    if (await run(() => api(`/api/admin/schedule/${it.id}`, { method: 'DELETE' }), 'Programmpunkt gelöscht')) load();
  };

  return (
    <div>
      <div className="section-head">
        <div><div className="label">{event.name} · Zeitzone {event.timezone}</div><h1 className="h1 mt-4" style={{ fontSize: 34, fontWeight: 200 }}>Zeitplan</h1></div>
        <div className="row wrap">
          <DaySwitcher days={event.days} value={safeDay} onChange={setDay} />
          <PdfButton path={`/api/pdf/zeitplan?day=${encodeURIComponent(safeDay || '')}`} token={ctx.token} name={`Zeitplan-Tag${safeDay}.pdf`} label="PDF Tag" />
          <PdfButton path="/api/pdf/zeitplan" token={ctx.token} name="Zeitplan.pdf" label="PDF komplett" />
          <button className="btn" onClick={() => setImporting(true)} disabled={!event.days.length}><Icon name="upload" size={16} />Import (Excel)</button>
          <button className="btn primary" onClick={() => setEdit({ ...EMPTY, day: safeDay })} disabled={!event.days.length}><Icon name="plus" size={16} />Programmpunkt</button>
        </div>
      </div>
      {!event.days.length ? <div className="card"><Empty icon="calendar" title="Keine Veranstaltungstage">Lege die Tage unter Einstellungen fest.</Empty></div> : (
        <div className="card">
          <div className="row-between" style={{ marginBottom: 6 }}>
            <span className="h2">{dayInfo.label} · {fmtDateLabel(dayInfo.date)}</span>
            <span className="dim small">{items.length} Programmpunkt{items.length === 1 ? '' : 'e'}</span>
          </div>
          {!items.length ? <Empty icon="calendar" title="Noch keine Programmpunkte an diesem Tag" /> : (
            <div className="list">
              {items.map((it, idx) => {
                const st = itemStatus(it, dayInfo.date, zn);
                return (
                  <div key={it.id} className="list-item" style={{ alignItems: 'flex-start', opacity: it.active ? 1 : 0.5, flexWrap: 'wrap' }}>
                    <div className="mono" style={{ width: 92, flex: 'none' }}>
                      <div style={{ fontSize: 17 }}>{it.start}</div>
                      <div className="dim tiny">bis {it.end}</div>
                    </div>
                    <div className="grow" style={{ minWidth: 200 }}>
                      <div className="row wrap gap-6">
                        <span className="h3">{it.title}</span>
                        {st === 'current' && it.active ? <span className="chip white">Jetzt</span> : null}
                        {st === 'past' ? <span className="chip">vorbei</span> : null}
                        {!it.active ? <span className="chip orange">deaktiviert</span> : null}
                        {it.category ? <span className="chip">{it.category}</span> : null}
                      </div>
                      <div className="tl-meta">
                        {it.location ? <span><Icon name="pin" size={13} />{it.location}</span> : null}
                        {it.responsible ? <span><Icon name="user" size={13} />{it.responsible}</span> : null}
                      </div>
                      {it.description ? <div className="dim small pre mt-4" style={{ maxHeight: 60, overflow: 'hidden' }}>{it.description}</div> : null}
                    </div>
                    <div className="actions" style={{ alignItems: 'center' }}>
                      <button className="btn xs" title="5 Minuten früher" onClick={() => shift(it, -5)}>−5</button>
                      <button className="btn xs" title="5 Minuten später" onClick={() => shift(it, 5)}>+5</button>
                      <button className="btn xs" title="15 Minuten später" onClick={() => shift(it, 15)}>+15</button>
                      <button className="icon-btn sm" title="Nach oben" aria-label="Nach oben" disabled={idx === 0} onClick={() => move(it, 'up')}><Icon name="chevronUp" size={15} /></button>
                      <button className="icon-btn sm" title="Nach unten" aria-label="Nach unten" disabled={idx === items.length - 1} onClick={() => move(it, 'down')}><Icon name="chevronDown" size={15} /></button>
                      <Switch checked={it.active} onChange={() => toggle(it)} label="Aktiv" />
                      <button className="icon-btn sm" title="Bearbeiten" aria-label="Bearbeiten" onClick={() => setEdit({ ...it })}><Icon name="edit" size={15} /></button>
                      <button className="icon-btn sm" title="Löschen" aria-label="Löschen" onClick={() => remove(it)}><Icon name="trash" size={15} /></button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <p className="dim tiny" style={{ marginBottom: 0 }}>„Nach oben/unten“ tauscht bei unterschiedlichen Startzeiten die Zeitfenster der beiden Punkte.</p>
        </div>
      )}
      {edit ? <ScheduleEditor ctx={ctx} days={event.days} value={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} /> : null}
      {importing ? <ScheduleImport ctx={ctx} event={event} onClose={() => setImporting(false)} onDone={() => { setImporting(false); load(); }} /> : null}
    </div>
  );
}

function ScheduleEditor({ ctx, days, value, onClose, onSaved }) {
  const [v, setV] = useState(value);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (x) => setV((o) => ({ ...o, [k]: x && x.target ? x.target.value : x }));
  const save = async (e) => {
    e && e.preventDefault();
    setBusy(true); setError('');
    try {
      const body = { day: Number(v.day), start: v.start, end: v.end, title: v.title, description: v.description, location: v.location, responsible: v.responsible, category: v.category, active: v.active };
      if (v.id) await ctx.api(`/api/admin/schedule/${v.id}`, { method: 'PUT', body });
      else await ctx.api('/api/admin/schedule', { method: 'POST', body });
      ctx.toast({ type: 'success', body: 'Programmpunkt gespeichert' });
      onSaved();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={v.id ? 'Programmpunkt bearbeiten' : 'Neuer Programmpunkt'} onClose={onClose} wide
      footer={<><button className="btn ghost" onClick={onClose}>Abbrechen</button><button className="btn primary" disabled={busy} onClick={save}>Speichern</button></>}>
      <form className="col gap-14" onSubmit={save}>
        <Field label="Titel"><input className="input" value={v.title} onChange={set('title')} maxLength={120} autoFocus /></Field>
        <div className="grid-3 stack-sm">
          <Field label="Veranstaltungstag">
            <select className="select" value={v.day} onChange={set('day')}>
              {days.map((d, i) => <option key={i} value={i + 1}>{d.label} ({fmtDateLabel(d.date)})</option>)}
            </select>
          </Field>
          <Field label="Beginn"><input className="input" type="time" value={v.start} onChange={set('start')} /></Field>
          <Field label="Ende"><input className="input" type="time" value={v.end} onChange={set('end')} /></Field>
        </div>
        <div className="grid-3 stack-sm">
          <Field label="Ort"><input className="input" value={v.location} onChange={set('location')} maxLength={120} placeholder="z. B. Hauptbühne" /></Field>
          <Field label="Verantwortlich"><input className="input" value={v.responsible} onChange={set('responsible')} maxLength={120} /></Field>
          <Field label="Kategorie (optional)"><input className="input" value={v.category} onChange={set('category')} maxLength={40} placeholder="z. B. Technik" /></Field>
        </div>
        <Field label="Beschreibung"><textarea className="textarea" value={v.description} onChange={set('description')} maxLength={2000} /></Field>
        <div className="row"><Switch checked={v.active} onChange={set('active')} label="Aktiv" /><span>Für Teilnehmer sichtbar</span></div>
        {error ? <div className="form-error">{error}</div> : null}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
