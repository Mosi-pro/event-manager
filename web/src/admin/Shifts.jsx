import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { download } from '../lib/api.js';
import { Icon } from '../lib/icons.jsx';
import { BigNum, Empty, Field, Modal, useTick } from '../lib/ui.jsx';
import { fmtTime, now } from '../lib/time.js';

export const fmtH = (min) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')} h`;
const SOURCE = { qr: 'QR', 'qr-edit': 'QR, korrigiert', admin: 'manuell' };

function localInput(ts, tz) {
  if (!ts) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

const dayLabel = (ts, tz) => new Intl.DateTimeFormat('de-DE', { timeZone: tz, weekday: 'short', day: '2-digit', month: '2-digit' }).format(new Date(ts));
const liveMin = (s) => (s.open ? Math.max(0, Math.round((now() - s.checkIn) / 60000)) : s.minutes);

export default function Shifts({ ctx }) {
  useTick(30000);
  const { api, run, confirm, stats, socket, token } = ctx;
  const tz = stats && stats.event ? stats.event.timezone : 'Europe/Berlin';
  const [data, setData] = useState(null);
  const [edit, setEdit] = useState(null);
  const [station, setStation] = useState(false);
  const [filter, setFilter] = useState('');

  const load = useCallback(() => api('/api/admin/shifts').then(setData).catch(() => {}), [api]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!socket) return undefined;
    socket.on('shifts:changed', load);
    return () => socket.off('shifts:changed', load);
  }, [socket, load]);

  const open = useMemo(() => (data ? data.shifts.filter((s) => s.open) : []), [data]);
  const shown = useMemo(() => {
    if (!data) return [];
    const q = filter.trim().toLowerCase();
    return q ? data.shifts.filter((s) => s.name.toLowerCase().includes(q) || s.group.toLowerCase().includes(q)) : data.shifts;
  }, [data, filter]);
  const total = data ? data.shifts.reduce((a, s) => a + liveMin(s), 0) : 0;

  const checkout = async (s) => { if (await run(() => api(`/api/admin/shifts/${s.id}/checkout`, { method: 'POST' }), `${s.name} ausgecheckt`)) load(); };
  const remove = async (s) => {
    if (!await confirm({ title: 'Schicht löschen?', body: `${s.name}, ${dayLabel(s.checkIn, tz)} ${fmtTime(s.checkIn, tz)} Uhr (${fmtH(liveMin(s))}). Die erfasste Zeit wird entfernt.`, danger: true, confirmLabel: 'Löschen' })) return;
    if (await run(() => api(`/api/admin/shifts/${s.id}`, { method: 'DELETE' }), 'Schicht gelöscht')) load();
  };
  const checkoutAll = async () => {
    if (!await confirm({ title: `Alle ${open.length} auschecken?`, body: 'Beendet alle offenen Schichten mit der aktuellen Uhrzeit – z. B. am Ende des Tages.', confirmLabel: 'Alle auschecken' })) return;
    if (await run(() => api('/api/admin/shifts/checkout-all', { method: 'POST' }), 'Alle Schichten beendet')) load();
  };
  const dl = (path, name) => run(() => download(path, token, name));

  return (
    <div>
      <div className="section-head">
        <div>
          <div className="label">Zeiterfassung</div>
          <h1 className="h1 mt-4" style={{ fontSize: 34, fontWeight: 200 }}>Schichten</h1>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn primary" onClick={() => setStation(true)}><Icon name="qr" size={16} />Check-in-Station öffnen</button>
          <button className="btn" onClick={() => setEdit({})}><Icon name="plus" size={16} />Manuell erfassen</button>
        </div>
      </div>
      <p className="muted small" style={{ marginTop: -8, marginBottom: 16, maxWidth: 760 }}>
        Die Crew scannt den QR-Code der Check-in-Station mit dem Handy: einmal zum Schichtbeginn, einmal zum Ende.
        Welche Gruppen Zeiten erfassen, legst du bei den Zugangscodes fest.
      </p>

      <div className="stat-row">
        <div className="card">
          <div className="row gap-6"><span className="status-ico green"><Icon name="check" size={13} stroke={2.4} /></span><span className="label">Jetzt eingecheckt</span></div>
          <div style={{ marginTop: 'auto' }}><BigNum value={open.length} /></div>
        </div>
        <div className="card">
          <div className="row gap-6"><Icon name="users" size={16} /><span className="label">Personen</span></div>
          <div style={{ marginTop: 'auto' }}><BigNum value={data ? data.totals.length : 0} /></div>
        </div>
        <div className="card">
          <div className="row gap-6"><Icon name="timer" size={16} /><span className="label">Stunden gesamt</span></div>
          <div style={{ marginTop: 'auto' }} className="num">{Math.floor(total / 60)}<span className="dim" style={{ fontSize: '0.45em' }}> h {String(total % 60).padStart(2, '0')}</span></div>
        </div>
        <div className="card">
          <div className="row gap-6"><Icon name="download" size={16} /><span className="label">Export</span></div>
          <div className="col mt-12" style={{ gap: 6, marginTop: 'auto' }}>
            <button className="btn xs" onClick={() => dl('/api/admin/export/arbeitszeiten.xlsx', 'Arbeitszeiten.xlsx')}><Icon name="file" size={13} />Excel (.xlsx)</button>
            <div className="row" style={{ gap: 6 }}>
              <button className="btn xs grow" onClick={() => dl('/api/admin/pdf/arbeitszeiten', 'Arbeitszeiten.pdf')}>PDF</button>
              <button className="btn xs grow" onClick={() => dl('/api/admin/export/arbeitszeiten.csv', 'Arbeitszeiten.csv')}>CSV</button>
            </div>
          </div>
        </div>
      </div>

      <div className="home-grid">
        <div className="card" style={{ padding: 0 }}>
          <div className="row-between" style={{ padding: '16px 18px 10px', gap: 10, flexWrap: 'wrap' }}>
            <div className="h2">Alle Schichten</div>
            <input className="input" style={{ maxWidth: 220, height: 38 }} placeholder="Name oder Gruppe suchen" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
          {!data ? <div className="spinner" style={{ margin: 18 }} /> : !shown.length ? <Empty icon="timer" title="Noch keine Schichten">Öffne die Check-in-Station und lass die Crew den QR-Code scannen.</Empty> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Name</th><th>Tag</th><th>Ein</th><th>Aus</th><th style={{ textAlign: 'right' }}>Dauer</th><th /></tr></thead>
                <tbody>
                  {shown.map((s) => (
                    <tr key={s.id}>
                      <td><div>{s.name}</div><div className="dim tiny">{[s.group, SOURCE[s.source], s.note].filter(Boolean).join(' · ')}</div></td>
                      <td className="small">{dayLabel(s.checkIn, tz)}</td>
                      <td className="mono small">{fmtTime(s.checkIn, tz)}</td>
                      <td className="mono small">{s.open ? <span className="chip green">läuft</span> : fmtTime(s.checkOut, tz)}</td>
                      <td className="mono small" style={{ textAlign: 'right' }}>{fmtH(liveMin(s))}</td>
                      <td>
                        <div className="actions">
                          {s.open ? <button className="icon-btn sm" title="Auschecken" aria-label="Auschecken" onClick={() => checkout(s)}><Icon name="logout" size={15} /></button> : null}
                          <button className="icon-btn sm" title="Korrigieren" aria-label="Korrigieren" onClick={() => setEdit(s)}><Icon name="edit" size={15} /></button>
                          <button className="icon-btn sm" title="Löschen" aria-label="Löschen" onClick={() => remove(s)}><Icon name="trash" size={15} /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="col" style={{ gap: 14 }}>
          <div className="card">
            <div className="row-between"><div className="h2">Eingecheckt</div>{open.length ? <button className="btn xs" onClick={checkoutAll}>Alle auschecken</button> : null}</div>
            {!open.length ? <p className="muted small mt-8">Gerade ist niemand eingecheckt.</p> : (
              <div className="list mt-8">
                {open.map((s) => (
                  <div className="list-item" key={s.id}>
                    <span className="dot green" style={{ boxShadow: 'none' }} />
                    <div className="grow"><div>{s.name}</div><div className="dim tiny">seit {fmtTime(s.checkIn, tz)} Uhr · {s.group}</div></div>
                    <span className="mono small">{fmtH(liveMin(s))}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="card">
            <div className="h2">Summe je Person</div>
            {!data || !data.totals.length ? <p className="muted small mt-8">Noch keine Zeiten erfasst.</p> : (
              <div className="list mt-8">
                {data.totals.map((t) => (
                  <div className="list-item" key={t.name + t.group}>
                    <div className="grow"><div>{t.name}</div><div className="dim tiny">{t.group} · {t.count} Schicht{t.count === 1 ? '' : 'en'}</div></div>
                    <span className="mono small">{fmtH(t.minutes)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {edit ? <ShiftEditor ctx={ctx} tz={tz} value={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} /> : null}
      {station ? <Station ctx={ctx} tz={tz} open={open} onClose={() => setStation(false)} /> : null}
    </div>
  );
}

function ShiftEditor({ ctx, tz, value, onClose, onSaved }) {
  const isNew = !value.id;
  const [people, setPeople] = useState([]);
  const [v, setV] = useState({
    participantId: '', name: value.name || '', group: value.group || '',
    checkIn: localInput(value.checkIn || now(), tz), checkOut: localInput(value.checkOut, tz), note: value.note || '',
  });
  const [error, setError] = useState('');
  useEffect(() => {
    if (isNew) ctx.api('/api/admin/participants').then((r) => setPeople(r.participants.filter((p) => !p.banned && !p.revoked))).catch(() => {});
  }, [ctx, isNew]);
  const set = (k) => (e) => setV((o) => ({ ...o, [k]: e.target.value }));
  const save = async (e) => {
    e && e.preventDefault();
    setError('');
    try {
      if (isNew) {
        const body = { checkIn: v.checkIn, checkOut: v.checkOut || undefined, note: v.note };
        if (v.participantId) body.participantId = Number(v.participantId); else { body.name = v.name; body.group = v.group; }
        await ctx.api('/api/admin/shifts', { method: 'POST', body });
      } else {
        await ctx.api(`/api/admin/shifts/${value.id}`, { method: 'PUT', body: { checkIn: v.checkIn, checkOut: v.checkOut || '', note: v.note } });
      }
      ctx.toast({ type: 'success', body: isNew ? 'Schicht erfasst' : 'Schicht korrigiert' });
      onSaved();
    } catch (err) { setError(err.message); }
  };
  return (
    <Modal title={isNew ? 'Schicht manuell erfassen' : `Schicht korrigieren · ${value.name}`} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Abbrechen</button><button className="btn primary" onClick={save}>Speichern</button></>}>
      <form className="col gap-14" onSubmit={save}>
        {isNew ? (
          <>
            <Field label="Person" hint="Angemeldete Teilnehmer auswählen oder einen freien Namen eintragen (z. B. externe Dienstleister).">
              <select className="select" value={v.participantId} onChange={set('participantId')}>
                <option value="">– Freier Name –</option>
                {people.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.group || 'ohne Gruppe'})</option>)}
              </select>
            </Field>
            {!v.participantId ? (
              <div className="grid-2 stack-sm">
                <Field label="Name"><input className="input" value={v.name} onChange={set('name')} maxLength={60} /></Field>
                <Field label="Gruppe / Firma (optional)"><input className="input" value={v.group} onChange={set('group')} maxLength={40} /></Field>
              </div>
            ) : null}
          </>
        ) : null}
        <div className="grid-2 stack-sm">
          <Field label="Check-in"><input className="input" type="datetime-local" value={v.checkIn} onChange={set('checkIn')} /></Field>
          <Field label="Check-out" hint="Leer lassen = noch eingecheckt"><input className="input" type="datetime-local" value={v.checkOut} onChange={set('checkOut')} /></Field>
        </div>
        <Field label="Notiz (optional)"><input className="input" value={v.note} onChange={set('note')} maxLength={200} placeholder="z. B. Pause nachgetragen" /></Field>
        {error ? <div className="form-error">{error}</div> : null}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/** Vollbild für einen zweiten Bildschirm oder ein Tablet am Eingang. */
function Station({ ctx, tz, open, onClose }) {
  useTick(15000);
  const [qr, setQr] = useState(null);
  const [fresh, setFresh] = useState(new Set());
  const prev = useRef(null);
  const loadQr = useCallback(() => ctx.api('/api/admin/shifts/station').then(setQr).catch(() => {}), [ctx]);
  useEffect(() => { loadQr(); }, [loadQr]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  useEffect(() => {
    const ids = new Set(open.map((s) => s.id));
    if (prev.current) {
      const added = [...ids].filter((id) => !prev.current.has(id));
      if (added.length) {
        setFresh(new Set(added));
        const t = setTimeout(() => setFresh(new Set()), 6000);
        prev.current = ids;
        return () => clearTimeout(t);
      }
    }
    prev.current = ids;
    return undefined;
  }, [open]);
  const rotate = async () => {
    if (!await ctx.confirm({ title: 'Neuen QR-Code erzeugen?', body: 'Der bisherige Code (z. B. ausgedruckt oder abfotografiert) funktioniert danach nicht mehr.', confirmLabel: 'Neu erzeugen' })) return;
    if (await ctx.run(() => ctx.api('/api/admin/shifts/station/rotate', { method: 'POST' }), 'Neuer QR-Code aktiv')) loadQr();
  };
  const fs = () => { const el = document.documentElement; if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {}); else if (document.exitFullscreen) document.exitFullscreen().catch(() => {}); };
  const name = ctx.stats && ctx.stats.event ? ctx.stats.event.name : '';
  return (
    <div className="station fade-in" role="dialog" aria-label="Check-in-Station">
      <div className="col" style={{ alignItems: 'flex-start', gap: 18 }}>
        <div>
          <div className="label">{name}</div>
          <h1 className="display mt-8" style={{ fontSize: 'clamp(34px, 5vw, 64px)' }}>Schicht-Check-in</h1>
          <p className="muted mt-8" style={{ fontSize: 18, maxWidth: 520 }}>Handykamera öffnen, QR-Code scannen – zum Start und zum Ende deiner Schicht.</p>
        </div>
        <div className="station-qr">{qr ? <img src={qr.dataUrl} alt="QR-Code für den Check-in" /> : <div className="spinner" />}</div>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn sm" onClick={fs}><Icon name="arrowUpRight" size={14} />Vollbild</button>
          <button className="btn sm ghost" onClick={rotate}><Icon name="refresh" size={14} />Neuen Code erzeugen</button>
          <button className="btn sm ghost" onClick={onClose}><Icon name="x" size={14} />Schließen (Esc)</button>
        </div>
        <p className="dim tiny" style={{ maxWidth: 520 }}>Das Handy muss im Veranstaltungs-WLAN sein. Wer noch nicht angemeldet ist, meldet sich nach dem Scannen mit Name und Code an und wird danach automatisch eingecheckt.</p>
      </div>
      <div className="col" style={{ gap: 14, minHeight: 0 }}>
        <div className="row-between"><div className="h2">Jetzt eingecheckt</div><span className="chip green">{open.length}</span></div>
        <div className="station-list">
          {!open.length ? <p className="muted">Noch niemand eingecheckt.</p> : open.map((s) => (
            <div key={s.id} className={`station-item ${fresh.has(s.id) ? 'fresh' : ''}`}>
              <span className="dot green" style={{ boxShadow: 'none' }} />
              <div className="grow"><div style={{ fontSize: 17 }}>{s.name}</div><div className="dim tiny">{s.group}</div></div>
              <span className="muted small">seit {fmtTime(s.checkIn, tz)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
