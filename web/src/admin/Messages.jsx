import React, { useCallback, useEffect, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { Empty } from '../lib/ui.jsx';
import { fmtDateTime } from '../lib/time.js';

export default function Messages({ ctx }) {
  const { api, run, confirm, socket, stats } = ctx;
  const [list, setList] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [text, setText] = useState('');
  const [sender, setSender] = useState('Veranstaltungsleitung');
  const tz = stats && stats.event ? stats.event.timezone : 'Europe/Berlin';

  const load = useCallback((before) => {
    const qs = new URLSearchParams({ limit: '100' });
    if (before) qs.set('before', before);
    if (query) qs.set('q', query);
    return api(`/api/admin/messages?${qs}`).then((r) => {
      setList((l) => (before && l ? [...l, ...r.messages] : r.messages));
      setHasMore(r.hasMore);
    }).catch(() => {});
  }, [api, query]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!socket) return undefined;
    const onNew = (m) => { if (!query) setList((l) => (l && !l.some((x) => x.id === m.id) ? [m, ...l] : l)); };
    const onDel = ({ id }) => setList((l) => (l ? l.map((x) => (x.id === id ? { ...x, deleted: true } : x)) : l));
    const onRes = (m) => setList((l) => (l ? l.map((x) => (x.id === m.id ? { ...x, deleted: false } : x)) : l));
    socket.on('chat:new', onNew); socket.on('chat:deleted', onDel); socket.on('chat:restored', onRes);
    return () => { socket.off('chat:new', onNew); socket.off('chat:deleted', onDel); socket.off('chat:restored', onRes); };
  }, [socket, query]);

  const del = async (m) => {
    if (!(await confirm({ title: 'Nachricht löschen?', body: `„${m.body.slice(0, 160)}“ von ${m.name} wird für alle Teilnehmer entfernt.`, danger: true, confirmLabel: 'Löschen' }))) return;
    await run(() => api(`/api/admin/messages/${m.id}`, { method: 'DELETE' }), 'Nachricht gelöscht');
  };
  const restore = (m) => run(() => api(`/api/admin/messages/${m.id}/restore`, { method: 'POST' }), 'Nachricht wiederhergestellt');
  const send = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    if (await run(() => api('/api/admin/messages', { method: 'POST', body: { body: text, sender } }), 'Nachricht gesendet')) setText('');
  };

  return (
    <div>
      <div className="section-head">
        <div><div className="label">Moderation</div><h1 className="h1 mt-4" style={{ fontSize: 34, fontWeight: 200 }}>Nachrichten</h1></div>
        <form className="row" onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }}>
          <input className="input" style={{ height: 38, width: 220 }} placeholder="Text oder Absender suchen" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="icon-btn" aria-label="Suchen"><Icon name="search" size={16} /></button>
          {query ? <button type="button" className="btn sm ghost" onClick={() => { setQ(''); setQuery(''); }}>Zurücksetzen</button> : null}
        </form>
      </div>

      <form className="card" style={{ marginBottom: 14 }} onSubmit={send}>
        <div className="row-between wrap" style={{ marginBottom: 10 }}>
          <span className="h2">Als Veranstaltungsleitung schreiben</span>
          <input className="input" style={{ height: 36, width: 240 }} value={sender} onChange={(e) => setSender(e.target.value)} maxLength={40} aria-label="Absendername" />
        </div>
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <textarea className="textarea" style={{ minHeight: 56 }} value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} placeholder="Nachricht an alle (erscheint hervorgehoben im Chat)" />
          <button className="send-btn" disabled={!text.trim()} aria-label="Senden"><Icon name="send" size={19} stroke={2} /></button>
        </div>
      </form>

      <div className="card">
        {!list ? <div className="spinner" /> : !list.length ? <Empty icon="chat" title={query ? 'Keine Treffer' : 'Noch keine Nachrichten'} /> : (
          <div className="list">
            {list.map((m) => (
              <div key={m.id} className="list-item" style={{ alignItems: 'flex-start', opacity: m.deleted ? 0.45 : 1 }}>
                <div className="grow">
                  <div className="row wrap gap-6">
                    <span className="h3">{m.name}</span>
                    {m.group ? <span className="chip">{m.group}</span> : null}
                    {m.deleted ? <span className="chip red">gelöscht</span> : null}
                    <span className="dim tiny mono">#{m.id} · {fmtDateTime(m.ts, tz)}</span>
                  </div>
                  <div className="pre mt-4" style={{ fontSize: 14, textDecoration: m.deleted ? 'line-through' : 'none' }}>{m.body}</div>
                </div>
                {m.deleted
                  ? <button className="btn xs" onClick={() => restore(m)}><Icon name="undo" size={13} />Wiederherstellen</button>
                  : <button className="icon-btn sm" aria-label="Löschen" title="Löschen" onClick={() => del(m)}><Icon name="trash" size={14} /></button>}
              </div>
            ))}
          </div>
        )}
        {hasMore ? <button className="btn sm block mt-12" onClick={() => load(list[list.length - 1].id)}>Ältere laden</button> : null}
      </div>
    </div>
  );
}
