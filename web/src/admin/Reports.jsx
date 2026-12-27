import React, { useCallback, useEffect, useState } from 'react';
import { download } from '../lib/api.js';
import { Icon } from '../lib/icons.jsx';
import { Empty, Field, Modal } from '../lib/ui.jsx';
import { fmtDateTime, now } from '../lib/time.js';

const SEVERITY = ['Hinweis', 'Wichtig', 'Kritisch'];

function localInput(ts, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

export default function Reports({ ctx }) {
  const { api, run, confirm, stats, socket, token } = ctx;
  const tz = stats && stats.event ? stats.event.timezone : 'Europe/Berlin';
  const [list, setList] = useState(null);
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api('/api/admin/incidents').then((r) => setList(r.incidents)).catch(() => {}), [api]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!socket) return undefined;
    socket.on('incidents:changed', load);
    return () => socket.off('incidents:changed', load);
  }, [socket, load]);

  const report = async () => {
    setBusy(true);
    await run(() => download('/api/admin/pdf/bericht', token, 'Event-Bericht.pdf'), 'Event-Bericht erstellt');
    setBusy(false);
  };
  const remove = async (it) => {
    if (!await confirm({ title: 'Vorfall löschen?', body: it.title, danger: true, confirmLabel: 'Löschen' })) return;
    if (await run(() => api(`/api/admin/incidents/${it.id}`, { method: 'DELETE' }), 'Vorfall gelöscht')) load();
  };
  const c = stats ? stats.counts : null;

  return (
    <div>
      <div className="section-head">
        <div><div className="label">Dokumentation</div><h1 className="h1 mt-4" style={{ fontSize: 34, fontWeight: 200 }}>Berichte</h1></div>
      </div>
      <div className="home-grid">
        <div className="col" style={{ gap: 14 }}>
          <div className="card pad-lg">
            <div className="row" style={{ gap: 14, alignItems: 'flex-start' }}>
              <span className="shift-ico"><Icon name="file" size={20} /></span>
              <div className="grow">
                <div className="h2">Event-Bericht (PDF)</div>
                <p className="muted small mt-8" style={{ maxWidth: 560 }}>
                  Fasst die Veranstaltung für Auftraggeber, Versicherung oder die Nachbesprechung zusammen: Kennzahlen, Teilnehmer je Gruppe,
                  Vorfälle, veröffentlichte Ankündigungen, Änderungen im Ablauf, Arbeitszeiten, Auf- und Abbau sowie das Programm.
                  Mit deinem Logo und deiner Akzentfarbe, falls hinterlegt.
                </p>
                {c ? (
                  <div className="row wrap mt-12" style={{ gap: 6 }}>
                    <span className="chip">{c.participantsTotal} Teilnehmer</span>
                    <span className="chip">{c.messages} Nachrichten</span>
                    <span className="chip">{c.announcements} Ankündigungen</span>
                    <span className="chip">{list ? list.length : 0} Vorfälle</span>
                  </div>
                ) : null}
                <button className="btn primary mt-16" onClick={report} disabled={busy}>{busy ? <span className="spinner" /> : <><Icon name="download" size={16} />Bericht herunterladen</>}</button>
              </div>
            </div>
          </div>

          <div className="card" style={{ padding: 0 }}>
            <div className="row-between" style={{ padding: '16px 18px 10px' }}>
              <div><div className="h2">Vorfälle</div><div className="dim tiny mt-4">Erste Hilfe, Technikausfälle, Sicherheit – alles, was später nachvollziehbar sein muss.</div></div>
              <button className="btn primary sm" onClick={() => setEdit({})}><Icon name="plus" size={15} />Vorfall erfassen</button>
            </div>
            {!list ? <div className="spinner" style={{ margin: 18 }} /> : !list.length ? <Empty icon="alert" title="Keine Vorfälle erfasst">Gut so. Falls etwas passiert, hier mit Uhrzeit dokumentieren.</Empty> : (
              <div className="list" style={{ padding: '0 8px 8px' }}>
                {list.map((it) => (
                  <div className="list-item" key={it.id} style={{ alignItems: 'flex-start' }}>
                    <span className={`sev s${it.severity}`} style={{ marginTop: 7 }} />
                    <div className="grow">
                      <div>{it.title}</div>
                      <div className="dim tiny mt-4">{fmtDateTime(it.ts, tz)} Uhr · {SEVERITY[it.severity]}{it.location ? ` · ${it.location}` : ''}</div>
                      {it.body ? <div className="muted small mt-4 pre">{it.body}</div> : null}
                    </div>
                    <div className="actions">
                      <button className="icon-btn sm" title="Bearbeiten" aria-label="Bearbeiten" onClick={() => setEdit(it)}><Icon name="edit" size={15} /></button>
                      <button className="icon-btn sm" title="Löschen" aria-label="Löschen" onClick={() => remove(it)}><Icon name="trash" size={15} /></button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="col" style={{ gap: 14 }}>
          <div className="card">
            <div className="h2">Weitere Exporte</div>
            <div className="col mt-12" style={{ gap: 8 }}>
              <button className="btn sm" onClick={() => run(() => download('/api/admin/export/arbeitszeiten.xlsx', token, 'Arbeitszeiten.xlsx'))}><Icon name="timer" size={15} />Arbeitszeiten (Excel)</button>
              <button className="btn sm" onClick={() => run(() => download('/api/pdf/zeitplan', token, 'Zeitplan.pdf'))}><Icon name="calendar" size={15} />Zeitplan (PDF)</button>
              <button className="btn sm" onClick={() => run(() => download('/api/pdf/aufbau-abbau', token, 'Auf-und-Abbauplan.pdf'))}><Icon name="wrench" size={15} />Auf- & Abbauplan (PDF)</button>
              <button className="btn sm" onClick={() => run(() => download('/api/admin/export/messages.csv', token, 'Chat.csv'))}><Icon name="chat" size={15} />Chatverlauf (CSV)</button>
            </div>
          </div>
        </div>
      </div>
      {edit ? <IncidentEditor ctx={ctx} tz={tz} value={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} /> : null}
    </div>
  );
}

function IncidentEditor({ ctx, tz, value, onClose, onSaved }) {
  const [v, setV] = useState({ title: value.title || '', body: value.body || '', location: value.location || '', severity: value.severity || 0, time: localInput(value.ts || now(), tz) });
  const [error, setError] = useState('');
  const set = (k) => (e) => setV((o) => ({ ...o, [k]: e.target.value }));
  const save = async (e) => {
    e && e.preventDefault();
    setError('');
    try {
      const body = { ...v, severity: Number(v.severity) };
      if (value.id) await ctx.api(`/api/admin/incidents/${value.id}`, { method: 'PUT', body });
      else await ctx.api('/api/admin/incidents', { method: 'POST', body });
      ctx.toast({ type: 'success', body: 'Vorfall gespeichert' });
      onSaved();
    } catch (err) { setError(err.message); }
  };
  return (
    <Modal title={value.id ? 'Vorfall bearbeiten' : 'Vorfall erfassen'} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Abbrechen</button><button className="btn primary" onClick={save}>Speichern</button></>}>
      <form className="col gap-14" onSubmit={save}>
        <Field label="Was ist passiert?"><input className="input" value={v.title} onChange={set('title')} maxLength={120} autoFocus placeholder="z. B. Stromausfall Bühne 2" /></Field>
        <div className="grid-2 stack-sm">
          <Field label="Zeitpunkt"><input className="input" type="datetime-local" value={v.time} onChange={set('time')} /></Field>
          <Field label="Einstufung">
            <select className="select" value={v.severity} onChange={set('severity')}>
              {SEVERITY.map((s, i) => <option key={s} value={i}>{s}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Ort (optional)"><input className="input" value={v.location} onChange={set('location')} maxLength={120} /></Field>
        <Field label="Beschreibung & Maßnahmen"><textarea className="textarea" rows={4} value={v.body} onChange={set('body')} maxLength={3000} /></Field>
        {error ? <div className="form-error">{error}</div> : null}
      </form>
    </Modal>
  );
}
