import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { Empty, Field, Modal } from '../lib/ui.jsx';
import { fmtDateLabel } from '../lib/time.js';
import { PHASES, PdfButton } from '../participant/Crew.jsx';

function fmtLongDate(dateStr) {
  const d = new Date(dateStr + 'T12:00:00Z');
  return new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }).format(d);
}

function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export default function CrewAdmin({ ctx }) {
  const { api, run, confirm, token } = ctx;
  const [data, setData] = useState(null);
  const [people, setPeople] = useState([]);
  const [phase, setPhase] = useState('setup');
  const [edit, setEdit] = useState(null);

  const load = useCallback(() => {
    api('/api/admin/crew').then(setData).catch(() => {});
    api('/api/admin/participants').then((r) => setPeople(r.participants.filter((p) => !p.banned && !p.revoked))).catch(() => {});
  }, [api]);
  useEffect(() => { load(); }, [load]);

  if (!data) return <div className="center-page"><div className="spinner" /></div>;
  const { tasks, event } = data;
  const list = tasks.filter((t) => t.phase === phase);
  const dates = [...new Set(list.map((t) => t.date))];
  const days = event.days;
  // Sinnvolles Standarddatum: Aufbau = Tag vor Veranstaltungsbeginn, Abbau = letzter Tag
  const defaultDate = days.length ? (phase === 'setup' ? addDays(days[0].date, -1) : days[days.length - 1].date) : new Date().toISOString().slice(0, 10);
  const totalNeeded = list.reduce((a, t) => a + (t.needed || 0), 0);
  const totalFilled = list.reduce((a, t) => a + t.assignees.length, 0);
  const open = list.filter((t) => t.needed > 0 && t.assignees.length < t.needed).length;

  const remove = async (t) => {
    if (!(await confirm({ title: 'Aufgabe löschen?', body: `„${t.title}“ (${fmtDateLabel(t.date)}, ${t.start}–${t.end}) und alle Zuweisungen werden gelöscht.`, danger: true, confirmLabel: 'Löschen' }))) return;
    if (await run(() => api(`/api/admin/crew/${t.id}`, { method: 'DELETE' }), 'Aufgabe gelöscht')) load();
  };
  const unassign = async (t, a) => {
    const assignees = t.assignees.filter((x) => x.id !== a.id).map((x) => (x.participantId ? { participantId: x.participantId } : { name: x.name }));
    if (await run(() => api(`/api/admin/crew/${t.id}`, { method: 'PUT', body: { assignees } }), `${a.name} entfernt`)) load();
  };

  return (
    <div>
      <div className="section-head">
        <div><div className="label">Personalplanung</div><h1 className="h1 mt-4" style={{ fontSize: 34, fontWeight: 200 }}>Auf- &amp; Abbau</h1></div>
        <div className="row wrap">
          <div className="segmented">
            {PHASES.map((p) => <button key={p.id} className={phase === p.id ? 'active' : ''} onClick={() => setPhase(p.id)}>{p.label} <span style={{ opacity: 0.6, marginLeft: 4 }}>{tasks.filter((t) => t.phase === p.id).length}</span></button>)}
          </div>
          <PdfButton path={`/api/pdf/aufbau-abbau?phase=${phase}`} token={token} name={`${phase === 'setup' ? 'Aufbau' : 'Abbau'}plan.pdf`} label={`${phase === 'setup' ? 'Aufbau' : 'Abbau'}-PDF`} />
          <PdfButton path="/api/pdf/aufbau-abbau" token={token} name="Auf-und-Abbauplan.pdf" label="Gesamt-PDF" className="btn sm ghost" />
          <button className="btn primary" onClick={() => setEdit({ phase, date: defaultDate, start: '08:00', end: '10:00', title: '', description: '', location: '', needed: 0, assignees: [] })}><Icon name="plus" size={16} />Aufgabe</button>
        </div>
      </div>

      <div className="grid-3" style={{ marginBottom: 14 }}>
        <div className="card"><div className="label">Aufgaben</div><div className="num-sm mt-8">{list.length}</div></div>
        <div className="card"><div className="label">Zuweisungen</div><div className="num-sm mt-8">{totalFilled}{totalNeeded ? <span className="dim" style={{ fontSize: 18 }}> / {totalNeeded} benötigt</span> : null}</div></div>
        <div className="card"><div className="label">Unterbesetzt</div><div className="num-sm mt-8" style={{ color: open ? 'var(--orange)' : undefined }}>{open}</div></div>
      </div>

      {!list.length ? <div className="card"><Empty icon="wrench" title={`Noch keine ${phase === 'setup' ? 'Aufbau' : 'Abbau'}aufgaben`}>Lege Aufgaben an und weise Personen zu. Zugewiesene Teilnehmer werden benachrichtigt und sehen ihre Aufgaben unter „Auf- &amp; Abbau“.</Empty></div> : dates.map((d) => (
        <div key={d} className="card" style={{ marginBottom: 14 }}>
          <div className="row-between" style={{ marginBottom: 6 }}><span className="h2">{fmtLongDate(d)}</span><span className="dim small">{list.filter((t) => t.date === d).length} Aufgabe(n)</span></div>
          <div className="list">
            {list.filter((t) => t.date === d).map((t) => {
              const short = t.needed > 0 && t.assignees.length < t.needed;
              return (
                <div key={t.id} className="list-item" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
                  <div className="mono" style={{ width: 92, flex: 'none' }}><div style={{ fontSize: 17 }}>{t.start}</div><div className="dim tiny">bis {t.end}</div></div>
                  <div className="grow" style={{ minWidth: 220 }}>
                    <div className="row wrap gap-6">
                      <span className="h3">{t.title}</span>
                      {t.needed > 0 ? <span className={`chip ${short ? 'orange' : 'green'}`}>{t.assignees.length}/{t.needed} besetzt</span> : null}
                    </div>
                    {t.location ? <div className="tl-meta"><span><Icon name="pin" size={13} />{t.location}</span></div> : null}
                    {t.description ? <div className="dim small pre mt-4" style={{ maxHeight: 60, overflow: 'hidden' }}>{t.description}</div> : null}
                    <div className="row wrap gap-6 mt-8">
                      {t.assignees.length ? t.assignees.map((a) => (
                        <span key={a.id} className="chip" title={a.participantId ? 'Angemeldeter Teilnehmer' : 'Freier Name'}>
                          {a.participantId ? <Icon name="user" size={12} /> : null}{a.name}
                          <button onClick={() => unassign(t, a)} aria-label={`${a.name} entfernen`} style={{ all: 'unset', cursor: 'pointer', display: 'inline-grid', placeItems: 'center', marginLeft: 2, color: 'var(--text-3)' }}><Icon name="x" size={12} /></button>
                        </span>
                      )) : <span className="dim small">Noch niemand zugewiesen</span>}
                    </div>
                  </div>
                  <div className="actions">
                    <button className="btn xs" onClick={() => setEdit({ ...t })}><Icon name="users" size={13} />Personen</button>
                    <button className="icon-btn sm" aria-label="Bearbeiten" title="Bearbeiten" onClick={() => setEdit({ ...t })}><Icon name="edit" size={15} /></button>
                    <button className="icon-btn sm" aria-label="Löschen" title="Löschen" onClick={() => remove(t)}><Icon name="trash" size={15} /></button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
      {edit ? <CrewEditor ctx={ctx} value={edit} people={people} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} /> : null}
    </div>
  );
}

function CrewEditor({ ctx, value, people, onClose, onSaved }) {
  const [v, setV] = useState({ ...value, assignees: value.assignees.map((a) => ({ participantId: a.participantId, name: a.name })) });
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (x) => setV((o) => ({ ...o, [k]: x && x.target ? x.target.value : x }));

  const assignedKeys = new Set(v.assignees.map((a) => (a.participantId ? `p${a.participantId}` : `n${a.name.toLowerCase()}`)));
  const suggestions = useMemo(() => {
    const s = q.trim().toLowerCase();
    return people
      .filter((p) => !assignedKeys.has(`p${p.id}`))
      .filter((p) => !s || p.name.toLowerCase().includes(s) || String(p.group || '').toLowerCase().includes(s))
      .slice(0, 12);
  }, [people, q, v.assignees]); // eslint-disable-line react-hooks/exhaustive-deps

  const addPerson = (p) => { setV((o) => ({ ...o, assignees: [...o.assignees, { participantId: p.id, name: p.name }] })); setQ(''); };
  const addName = () => {
    const name = q.trim();
    if (!name || assignedKeys.has(`n${name.toLowerCase()}`)) return;
    setV((o) => ({ ...o, assignees: [...o.assignees, { participantId: null, name }] }));
    setQ('');
  };
  const removeAt = (i) => setV((o) => ({ ...o, assignees: o.assignees.filter((_, j) => j !== i) }));

  const save = async (e) => {
    e && e.preventDefault();
    setBusy(true); setError('');
    try {
      const body = {
        phase: v.phase, date: v.date, start: v.start, end: v.end, title: v.title, description: v.description, location: v.location,
        needed: Number(v.needed) || 0,
        assignees: v.assignees.map((a) => (a.participantId ? { participantId: a.participantId } : { name: a.name })),
      };
      if (v.id) await ctx.api(`/api/admin/crew/${v.id}`, { method: 'PUT', body });
      else await ctx.api('/api/admin/crew', { method: 'POST', body });
      ctx.toast({ type: 'success', body: 'Aufgabe gespeichert' });
      onSaved();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  return (
    <Modal title={v.id ? 'Aufgabe bearbeiten' : 'Neue Aufgabe'} onClose={onClose} wide
      footer={<><button className="btn ghost" onClick={onClose}>Abbrechen</button><button className="btn primary" disabled={busy} onClick={save}>Speichern</button></>}>
      <form className="col gap-14" onSubmit={save}>
        <div className="grid-2 stack-sm">
          <Field label="Aufgabe"><input className="input" value={v.title} onChange={set('title')} maxLength={120} autoFocus placeholder="z. B. Traversen aufbauen" /></Field>
          <Field label="Phase">
            <select className="select" value={v.phase} onChange={set('phase')}>
              {PHASES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </Field>
        </div>
        <div className="grid-4 stack-sm">
          <Field label="Datum"><input className="input" type="date" value={v.date} onChange={set('date')} /></Field>
          <Field label="Beginn"><input className="input" type="time" value={v.start} onChange={set('start')} /></Field>
          <Field label="Ende"><input className="input" type="time" value={v.end} onChange={set('end')} /></Field>
          <Field label="Benötigte Personen" hint="0 = keine Vorgabe"><input className="input" type="number" min={0} max={500} value={v.needed} onChange={set('needed')} /></Field>
        </div>
        <Field label="Ort"><input className="input" value={v.location} onChange={set('location')} maxLength={120} placeholder="z. B. Hauptbühne, Lager, LKW-Rampe" /></Field>
        <Field label="Beschreibung"><textarea className="textarea" value={v.description} onChange={set('description')} maxLength={2000} style={{ minHeight: 70 }} /></Field>

        <div className="card card-2" style={{ padding: 14 }}>
          <div className="row-between" style={{ marginBottom: 10 }}>
            <span className="h3">Zugewiesene Personen</span>
            <span className={`chip ${v.needed > 0 && v.assignees.length < v.needed ? 'orange' : ''}`}>{v.assignees.length}{Number(v.needed) > 0 ? ` / ${v.needed}` : ''}</span>
          </div>
          <div className="row wrap gap-6" style={{ marginBottom: 12 }}>
            {v.assignees.length ? v.assignees.map((a, i) => (
              <span key={(a.participantId || '') + a.name} className="chip white">
                {a.participantId ? <Icon name="user" size={12} /> : null}{a.name}
                <button type="button" onClick={() => removeAt(i)} aria-label={`${a.name} entfernen`} style={{ all: 'unset', cursor: 'pointer', display: 'inline-grid', placeItems: 'center', marginLeft: 2 }}><Icon name="x" size={12} /></button>
              </span>
            )) : <span className="dim small">Noch niemand zugewiesen</span>}
          </div>
          <div className="row">
            <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Teilnehmer suchen oder Namen eingeben"
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (suggestions.length === 1) addPerson(suggestions[0]); else addName(); } }} />
            <button type="button" className="btn sm" onClick={addName} disabled={!q.trim()}><Icon name="plus" size={14} />Als Namen</button>
          </div>
          <div className="row wrap gap-6 mt-8">
            {suggestions.map((p) => (
              <button type="button" key={p.id} className="btn xs" onClick={() => addPerson(p)}>
                <span className={`dot ${p.online ? 'green' : 'gray'}`} style={{ width: 6, height: 6, boxShadow: 'none' }} />{p.name}{p.group ? <span className="dim"> · {p.group}</span> : null}
              </button>
            ))}
            {!people.length ? <span className="dim tiny">Noch keine angemeldeten Teilnehmer – Namen können frei eingetragen werden.</span> : null}
          </div>
          <div className="dim tiny mt-8">Angemeldete Teilnehmer werden benachrichtigt und sehen die Aufgabe unter „Meine Aufgaben“. Freie Namen erscheinen im Plan und im PDF.</div>
        </div>
        {error ? <div className="form-error">{error}</div> : null}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
