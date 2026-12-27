import React, { useCallback, useEffect, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { Empty, Field, Modal, Switch } from '../lib/ui.jsx';
import { fmtDateTime } from '../lib/time.js';

const EMPTY = { code: '', label: '', description: '', canRead: true, canWrite: false, canCheckin: true, active: true };

export default function Codes({ ctx }) {
  const { api, run, confirm, stats } = ctx;
  const [codes, setCodes] = useState(null);
  const [edit, setEdit] = useState(null);
  const [members, setMembers] = useState(null);
  const tz = stats && stats.event ? stats.event.timezone : 'Europe/Berlin';

  const load = useCallback(() => api('/api/admin/codes').then((r) => setCodes(r.codes)).catch(() => {}), [api]);
  useEffect(() => { load(); }, [load]);

  const patch = async (c, change, msg) => {
    const r = await run(() => api(`/api/admin/codes/${c.id}`, { method: 'PUT', body: change }), msg);
    if (r) load();
  };

  const remove = async (c) => {
    const ok = await confirm({
      title: `Code ${c.code} löschen?`, danger: true, confirmLabel: 'Löschen',
      body: `${c.participantCount || 0} angemeldete Teilnehmer dieses Codes werden sofort abgemeldet. Ihre bisherigen Nachrichten bleiben erhalten.`,
    });
    if (!ok) return;
    if (await run(() => api(`/api/admin/codes/${c.id}`, { method: 'DELETE' }), 'Code gelöscht')) load();
  };

  const showMembers = async (c) => {
    const r = await run(() => api(`/api/admin/codes/${c.id}/participants`));
    if (r) setMembers({ code: c, list: r.participants });
  };

  return (
    <div>
      <div className="section-head">
        <div>
          <div className="label">Zugang & Berechtigungen</div>
          <h1 className="h1 mt-4" style={{ fontSize: 34, fontWeight: 200 }}>Veranstaltungscodes</h1>
        </div>
        <button className="btn primary" onClick={() => setEdit({ ...EMPTY })}><Icon name="plus" size={16} />Neuer Code</button>
      </div>
      <p className="muted small" style={{ marginTop: -8, marginBottom: 16, maxWidth: 720 }}>
        Jeder Code ordnet Teilnehmer einer Gruppe zu. Lese- und Schreibrechte werden bei jeder Aktion serverseitig geprüft.
        Deaktivierte Codes sperren alle zugehörigen Teilnehmer sofort.
      </p>
      <div className="card">
        {!codes ? <div className="spinner" /> : !codes.length ? <Empty icon="key" title="Noch keine Codes">Lege einen Code an, damit sich Teilnehmer anmelden können.</Empty> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Code</th><th>Gruppe</th><th>Chat lesen</th><th>Chat schreiben</th><th>Zeiterfassung</th><th>Aktiv</th><th>Teilnehmer</th><th /></tr></thead>
              <tbody>
                {codes.map((c) => (
                  <tr key={c.id} className={c.active ? '' : 'inactive'}>
                    <td><span className="chip white mono" style={{ letterSpacing: '0.08em' }}>{c.code}</span></td>
                    <td><div>{c.label}</div>{c.description ? <div className="dim tiny">{c.description}</div> : null}</td>
                    <td><Switch checked={c.canRead} label="Chat lesen" onChange={(v) => patch(c, v ? { canRead: true } : { canRead: false, canWrite: false }, 'Leserecht aktualisiert')} /></td>
                    <td><Switch checked={c.canWrite} label="Chat schreiben" onChange={(v) => patch(c, v ? { canWrite: true, canRead: true } : { canWrite: false }, 'Schreibrecht aktualisiert')} /></td>
                    <td><Switch checked={c.canCheckin} label="Zeiterfassung" onChange={(v) => patch(c, { canCheckin: v }, v ? 'Zeiterfassung aktiviert' : 'Zeiterfassung deaktiviert')} /></td>
                    <td><Switch checked={c.active} label="Aktiv" onChange={(v) => patch(c, { active: v }, v ? 'Code aktiviert' : 'Code deaktiviert – Teilnehmer gesperrt')} /></td>
                    <td><button className="btn xs" onClick={() => showMembers(c)}><Icon name="users" size={13} />{c.participantCount}</button></td>
                    <td>
                      <div className="actions">
                        <button className="icon-btn sm" title="Bearbeiten" aria-label="Bearbeiten" onClick={() => setEdit({ ...c })}><Icon name="edit" size={15} /></button>
                        <button className="icon-btn sm" title="Löschen" aria-label="Löschen" onClick={() => remove(c)}><Icon name="trash" size={15} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {edit ? <CodeEditor ctx={ctx} value={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} /> : null}
      {members ? (
        <Modal title={`Teilnehmer · ${members.code.code}`} onClose={() => setMembers(null)} wide>
          {!members.list.length ? <Empty icon="users" title="Keine Teilnehmer mit diesem Code" /> : (
            <div className="list">
              {members.list.map((p) => (
                <div className="list-item" key={p.id}>
                  <span className={`dot ${p.online ? 'green' : 'gray'}`} style={{ boxShadow: 'none' }} />
                  <div className="grow"><div>{p.name}</div><div className="dim tiny">seit {fmtDateTime(p.createdAt, tz)} · {p.messageCount} Nachrichten</div></div>
                  {p.banned ? <span className="chip red">gesperrt</span> : p.revoked ? <span className="chip">abgemeldet</span> : p.online ? <span className="chip green">online</span> : null}
                </div>
              ))}
            </div>
          )}
        </Modal>
      ) : null}
    </div>
  );
}

function CodeEditor({ ctx, value, onClose, onSaved }) {
  const [v, setV] = useState(value);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (x) => setV((o) => ({ ...o, [k]: x && x.target ? x.target.value : x }));
  const save = async (e) => {
    e && e.preventDefault();
    setBusy(true); setError('');
    try {
      const body = { code: v.code, label: v.label, description: v.description, canRead: v.canRead, canWrite: v.canWrite, canCheckin: v.canCheckin, active: v.active };
      if (v.id) await ctx.api(`/api/admin/codes/${v.id}`, { method: 'PUT', body });
      else await ctx.api('/api/admin/codes', { method: 'POST', body });
      ctx.toast({ type: 'success', body: v.id ? 'Code gespeichert' : 'Code erstellt' });
      onSaved();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={v.id ? 'Code bearbeiten' : 'Neuer Veranstaltungscode'} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Abbrechen</button><button className="btn primary" disabled={busy} onClick={save}>Speichern</button></>}>
      <form className="col gap-14" onSubmit={save}>
        <div className="grid-2 stack-sm">
          <Field label="Code (Eingabe der Teilnehmer)"><input className="input code" value={v.code} onChange={set('code')} maxLength={40} autoFocus placeholder="TECHNIK" /></Field>
          <Field label="Gruppenname (sichtbar im Chat)"><input className="input" value={v.label} onChange={set('label')} maxLength={40} placeholder="Technik" /></Field>
        </div>
        <Field label="Beschreibung (optional)"><input className="input" value={v.description} onChange={set('description')} maxLength={200} /></Field>
        <div className="card card-2" style={{ padding: 14 }}>
          <div className="row-between list-item"><div><div>Chat lesen</div><div className="dim tiny">Nachrichten im allgemeinen Chat sehen</div></div><Switch checked={v.canRead} onChange={(x) => setV((o) => ({ ...o, canRead: x, canWrite: x ? o.canWrite : false }))} label="Chat lesen" /></div>
          <div className="row-between list-item"><div><div>Chat schreiben</div><div className="dim tiny">Nachrichten senden (setzt Leserecht voraus)</div></div><Switch checked={v.canWrite} onChange={(x) => setV((o) => ({ ...o, canWrite: x, canRead: x ? true : o.canRead }))} label="Chat schreiben" /></div>
          <div className="row-between list-item"><div><div>Zeiterfassung</div><div className="dim tiny">Schicht-Check-in per QR-Code an der Station</div></div><Switch checked={v.canCheckin} onChange={set('canCheckin')} label="Zeiterfassung" /></div>
          <div className="row-between list-item"><div><div>Aktiv</div><div className="dim tiny">Deaktivierte Codes sperren Anmeldung und bestehende Teilnehmer</div></div><Switch checked={v.active} onChange={set('active')} label="Aktiv" /></div>
        </div>
        {error ? <div className="form-error">{error}</div> : null}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
