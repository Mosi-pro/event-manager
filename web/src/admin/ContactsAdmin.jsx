import React, { useCallback, useEffect, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { Empty, Field, Modal, Switch, initials } from '../lib/ui.jsx';

const EMPTY = { name: '', role: '', description: '', phone: '', email: '', active: true };
const ROLE_SUGGESTIONS = ['Technische Leitung', 'Veranstaltungstechnik', 'Ton', 'Licht', 'Video', 'Organisation', 'Sicherheit', 'Allgemeine Fragen'];

export default function ContactsAdmin({ ctx }) {
  const { api, run, confirm } = ctx;
  const [list, setList] = useState(null);
  const [edit, setEdit] = useState(null);
  const load = useCallback(() => api('/api/admin/contacts').then((r) => setList(r.contacts)).catch(() => {}), [api]);
  useEffect(() => { load(); }, [load]);

  const move = async (c, direction) => { if (await run(() => api(`/api/admin/contacts/${c.id}/move`, { method: 'POST', body: { direction } }))) load(); };
  const toggle = async (c) => { if (await run(() => api(`/api/admin/contacts/${c.id}`, { method: 'PUT', body: { active: !c.active } }), c.active ? 'Ausgeblendet' : 'Eingeblendet')) load(); };
  const remove = async (c) => {
    if (!(await confirm({ title: `${c.name} löschen?`, body: 'Der Ansprechpartner wird für alle Teilnehmer entfernt.', danger: true, confirmLabel: 'Löschen' }))) return;
    if (await run(() => api(`/api/admin/contacts/${c.id}`, { method: 'DELETE' }), 'Ansprechpartner gelöscht')) load();
  };

  return (
    <div>
      <div className="section-head">
        <div><div className="label">Sichtbar auf der Startseite</div><h1 className="h1 mt-4" style={{ fontSize: 34, fontWeight: 200 }}>Ansprechpartner</h1></div>
        <button className="btn primary" onClick={() => setEdit({ ...EMPTY })}><Icon name="plus" size={16} />Ansprechpartner</button>
      </div>
      <div className="card">
        {!list ? <div className="spinner" /> : !list.length ? <Empty icon="users" title="Noch keine Ansprechpartner">Lege z. B. Technische Leitung, Ton, Licht oder Sicherheit an.</Empty> : (
          <div className="list">
            {list.map((c, i) => (
              <div key={c.id} className="list-item" style={{ opacity: c.active ? 1 : 0.5, flexWrap: 'wrap' }}>
                <div className="avatar">{initials(c.name)}</div>
                <div className="grow" style={{ minWidth: 180 }}>
                  <div className="row wrap gap-6"><span className="h3">{c.name}</span>{c.role ? <span className="chip">{c.role}</span> : null}{!c.active ? <span className="chip orange">ausgeblendet</span> : null}</div>
                  <div className="dim small mt-4">{[c.phone, c.email].filter(Boolean).join(' · ') || 'keine Kontaktdaten'}</div>
                </div>
                <div className="actions" style={{ alignItems: 'center' }}>
                  <button className="icon-btn sm" aria-label="Nach oben" title="Nach oben" disabled={i === 0} onClick={() => move(c, 'up')}><Icon name="chevronUp" size={15} /></button>
                  <button className="icon-btn sm" aria-label="Nach unten" title="Nach unten" disabled={i === list.length - 1} onClick={() => move(c, 'down')}><Icon name="chevronDown" size={15} /></button>
                  <Switch checked={c.active} onChange={() => toggle(c)} label="Sichtbar" />
                  <button className="icon-btn sm" aria-label="Bearbeiten" title="Bearbeiten" onClick={() => setEdit({ ...c })}><Icon name="edit" size={15} /></button>
                  <button className="icon-btn sm" aria-label="Löschen" title="Löschen" onClick={() => remove(c)}><Icon name="trash" size={15} /></button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {edit ? <ContactEditor ctx={ctx} value={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} /> : null}
    </div>
  );
}

function ContactEditor({ ctx, value, onClose, onSaved }) {
  const [v, setV] = useState(value);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (x) => setV((o) => ({ ...o, [k]: x && x.target ? x.target.value : x }));
  const save = async (e) => {
    e && e.preventDefault();
    setBusy(true); setError('');
    try {
      const body = { name: v.name, role: v.role, description: v.description, phone: v.phone, email: v.email, active: v.active };
      if (v.id) await ctx.api(`/api/admin/contacts/${v.id}`, { method: 'PUT', body });
      else await ctx.api('/api/admin/contacts', { method: 'POST', body });
      ctx.toast({ type: 'success', body: 'Ansprechpartner gespeichert' });
      onSaved();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={v.id ? 'Ansprechpartner bearbeiten' : 'Neuer Ansprechpartner'} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Abbrechen</button><button className="btn primary" disabled={busy} onClick={save}>Speichern</button></>}>
      <form className="col gap-14" onSubmit={save}>
        <div className="grid-2 stack-sm">
          <Field label="Name"><input className="input" value={v.name} onChange={set('name')} maxLength={80} autoFocus /></Field>
          <Field label="Zuständigkeitsbereich">
            <input className="input" value={v.role} onChange={set('role')} maxLength={80} list="role-suggestions" placeholder="z. B. Ton" />
            <datalist id="role-suggestions">{ROLE_SUGGESTIONS.map((r) => <option key={r} value={r} />)}</datalist>
          </Field>
        </div>
        <Field label="Beschreibung"><textarea className="textarea" value={v.description} onChange={set('description')} maxLength={500} style={{ minHeight: 76 }} /></Field>
        <div className="grid-2 stack-sm">
          <Field label="Telefon (optional)"><input className="input" type="tel" value={v.phone} onChange={set('phone')} maxLength={40} placeholder="+49 …" /></Field>
          <Field label="E-Mail (optional)"><input className="input" type="email" value={v.email} onChange={set('email')} maxLength={120} /></Field>
        </div>
        <div className="row"><Switch checked={v.active} onChange={set('active')} label="Sichtbar" /><span>Für Teilnehmer sichtbar</span></div>
        {error ? <div className="form-error">{error}</div> : null}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
