import React, { useCallback, useEffect, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { Empty, Field, Modal, Switch } from '../lib/ui.jsx';
import { fmtDateTime } from '../lib/time.js';
import { CATEGORY_LABEL } from '../participant/Home.jsx';

const EMPTY = { title: '', body: '', category: 'important', priority: 0, published: true };

export default function AnnouncementsAdmin({ ctx }) {
  const { api, run, confirm, stats } = ctx;
  const [list, setList] = useState(null);
  const [edit, setEdit] = useState(null);
  const tz = stats && stats.event ? stats.event.timezone : 'Europe/Berlin';
  const load = useCallback(() => api('/api/admin/announcements').then((r) => setList(r.announcements)).catch(() => {}), [api]);
  useEffect(() => { load(); }, [load]);

  const publish = async (a, published) => { if (await run(() => api(`/api/admin/announcements/${a.id}`, { method: 'PUT', body: { published } }), published ? 'Veröffentlicht' : 'Zurückgezogen')) load(); };
  const remove = async (a) => {
    if (!(await confirm({ title: 'Ankündigung löschen?', body: `„${a.title}“ wird endgültig gelöscht.`, danger: true, confirmLabel: 'Löschen' }))) return;
    if (await run(() => api(`/api/admin/announcements/${a.id}`, { method: 'DELETE' }), 'Ankündigung gelöscht')) load();
  };

  return (
    <div>
      <div className="section-head">
        <div><div className="label">Getrennt vom Chat auf der Startseite</div><h1 className="h1 mt-4" style={{ fontSize: 34, fontWeight: 200 }}>Ankündigungen</h1></div>
        <button className="btn primary" onClick={() => setEdit({ ...EMPTY })}><Icon name="plus" size={16} />Neue Ankündigung</button>
      </div>
      <div className="card">
        {!list ? <div className="spinner" /> : !list.length ? <Empty icon="megaphone" title="Noch keine Ankündigungen" /> : (
          <div className="col" style={{ gap: 8 }}>
            {list.map((a) => (
              <div key={a.id} className={`ann-item ${a.category}`} style={{ opacity: a.published ? 1 : 0.6 }}>
                <div className="row wrap" style={{ alignItems: 'flex-start' }}>
                  <span className={`ann-num ${a.category}`}>{a.priority >= 2 ? '!' : a.priority === 1 ? '↑' : '•'}</span>
                  <div className="grow" style={{ minWidth: 200 }}>
                    <div className="row wrap gap-6">
                      <span className="h3">{a.title}</span>
                      {a.published ? <span className="chip green">veröffentlicht</span> : <span className="chip">Entwurf / zurückgezogen</span>}
                    </div>
                    <div className="dim tiny mt-4">{CATEGORY_LABEL[a.category]} · {a.published && a.publishedAt ? `veröffentlicht ${fmtDateTime(a.publishedAt, tz)}` : `erstellt ${fmtDateTime(a.createdAt, tz)}`}</div>
                    {a.body ? <div className="pre muted small mt-8">{a.body}</div> : null}
                  </div>
                  <div className="actions" style={{ alignItems: 'center' }}>
                    {a.published ? <button className="btn xs" onClick={() => publish(a, false)}>Zurückziehen</button> : <button className="btn xs primary" onClick={() => publish(a, true)}>Veröffentlichen</button>}
                    <button className="icon-btn sm" aria-label="Bearbeiten" title="Bearbeiten" onClick={() => setEdit({ ...a })}><Icon name="edit" size={15} /></button>
                    <button className="icon-btn sm" aria-label="Löschen" title="Löschen" onClick={() => remove(a)}><Icon name="trash" size={15} /></button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {edit ? <AnnEditor ctx={ctx} value={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} /> : null}
    </div>
  );
}

function AnnEditor({ ctx, value, onClose, onSaved }) {
  const [v, setV] = useState(value);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (x) => setV((o) => ({ ...o, [k]: x && x.target ? x.target.value : x }));
  const save = async (e) => {
    e && e.preventDefault();
    setBusy(true); setError('');
    try {
      const body = { title: v.title, body: v.body, category: v.category, priority: Number(v.priority), published: v.published };
      if (v.id) await ctx.api(`/api/admin/announcements/${v.id}`, { method: 'PUT', body });
      else await ctx.api('/api/admin/announcements', { method: 'POST', body });
      ctx.toast({ type: 'success', body: v.published ? 'Ankündigung veröffentlicht' : 'Als Entwurf gespeichert' });
      onSaved();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={v.id ? 'Ankündigung bearbeiten' : 'Neue Ankündigung'} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Abbrechen</button><button className="btn primary" disabled={busy} onClick={save}>{v.published ? 'Speichern & veröffentlichen' : 'Als Entwurf speichern'}</button></>}>
      <form className="col gap-14" onSubmit={save}>
        <Field label="Titel"><input className="input" value={v.title} onChange={set('title')} maxLength={120} autoFocus /></Field>
        <div className="grid-2 stack-sm">
          <Field label="Kategorie">
            <select className="select" value={v.category} onChange={set('category')}>
              {Object.entries(CATEGORY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
          <Field label="Priorität">
            <select className="select" value={v.priority} onChange={set('priority')}>
              <option value={0}>Normal</option><option value={1}>Hoch (weiter oben)</option><option value={2}>Dringend (ganz oben, „!“)</option>
            </select>
          </Field>
        </div>
        <Field label="Text"><textarea className="textarea" value={v.body} onChange={set('body')} maxLength={3000} /></Field>
        <div className="row"><Switch checked={v.published} onChange={set('published')} label="Veröffentlicht" /><span>Sofort veröffentlichen (Teilnehmer erhalten einen Hinweis)</span></div>
        {error ? <div className="form-error">{error}</div> : null}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
