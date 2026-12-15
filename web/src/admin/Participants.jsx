import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { Empty } from '../lib/ui.jsx';
import { fmtDateTime, relative } from '../lib/time.js';

export default function Participants({ ctx }) {
  const { api, run, confirm, socket, stats } = ctx;
  const [list, setList] = useState(null);
  const [filter, setFilter] = useState('active');
  const [q, setQ] = useState('');
  const tz = stats && stats.event ? stats.event.timezone : 'Europe/Berlin';

  const load = useCallback(() => api('/api/admin/participants').then((r) => setList(r.participants)).catch(() => {}), [api]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!socket) return undefined;
    const onPresence = (p) => setList((l) => (l && p.ids ? l.map((x) => ({ ...x, online: p.ids.includes(x.id) })) : l));
    const onAct = (a) => { if (a.action === 'participant.join') load(); };
    socket.on('presence', onPresence);
    socket.on('activity', onAct);
    return () => { socket.off('presence', onPresence); socket.off('activity', onAct); };
  }, [socket, load]);

  const shown = useMemo(() => {
    if (!list) return [];
    let l = list;
    if (filter === 'online') l = l.filter((p) => p.online);
    if (filter === 'active') l = l.filter((p) => !p.revoked && !p.banned);
    if (filter === 'blocked') l = l.filter((p) => p.banned || p.revoked);
    if (q.trim()) { const s = q.trim().toLowerCase(); l = l.filter((p) => p.name.toLowerCase().includes(s) || String(p.group || '').toLowerCase().includes(s)); }
    return l;
  }, [list, filter, q]);

  const act = async (p, action) => {
    const texts = {
      ban: { title: `${p.name} sperren?`, body: 'Der Teilnehmer wird sofort getrennt und kann sich von diesem Gerät nicht erneut anmelden.', label: 'Sperren', ok: 'Teilnehmer gesperrt' },
      logout: { title: `${p.name} abmelden?`, body: 'Die Sitzung wird beendet. Eine erneute Anmeldung mit gültigem Code ist möglich.', label: 'Abmelden', ok: 'Teilnehmer abgemeldet' },
      unban: { title: `Sperre für ${p.name} aufheben?`, body: 'Das Gerät kann sich danach wieder anmelden. Die alte Sitzung bleibt beendet, wenn sie abgemeldet war.', label: 'Sperre aufheben', ok: 'Sperre aufgehoben' },
      'purge-messages': { title: `Alle Nachrichten von ${p.name} entfernen?`, body: 'Die Nachrichten werden für alle Teilnehmer ausgeblendet (in der Moderation wiederherstellbar).', label: 'Entfernen', ok: 'Nachrichten entfernt' },
      delete: { title: `${p.name} aus der Liste entfernen?`, body: 'Der Eintrag wird gelöscht. Nachrichten bleiben erhalten.', label: 'Entfernen', ok: 'Eintrag entfernt' },
    }[action];
    if (!(await confirm({ title: texts.title, body: texts.body, confirmLabel: texts.label, danger: action !== 'unban' }))) return;
    const path = action === 'delete' ? `/api/admin/participants/${p.id}` : `/api/admin/participants/${p.id}/${action}`;
    if (await run(() => api(path, { method: action === 'delete' ? 'DELETE' : 'POST' }), texts.ok)) load();
  };

  const counts = list ? { online: list.filter((p) => p.online).length, active: list.filter((p) => !p.revoked && !p.banned).length, blocked: list.filter((p) => p.banned || p.revoked).length, all: list.length } : {};

  return (
    <div>
      <div className="section-head">
        <div><div className="label">Live-Status</div><h1 className="h1 mt-4" style={{ fontSize: 34, fontWeight: 200 }}>Teilnehmer</h1></div>
        <div className="row wrap">
          <input className="input" style={{ height: 38, width: 200 }} placeholder="Suchen …" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="segmented">
            {[['online', 'Online'], ['active', 'Angemeldet'], ['blocked', 'Gesperrt/abgemeldet'], ['all', 'Alle']].map(([k, l]) => (
              <button key={k} className={filter === k ? 'active' : ''} onClick={() => setFilter(k)}>{l} {list ? <span style={{ opacity: 0.6 }}>{counts[k]}</span> : null}</button>
            ))}
          </div>
        </div>
      </div>
      <div className="card">
        {!list ? <div className="spinner" /> : !shown.length ? <Empty icon="users" title="Keine Teilnehmer in dieser Ansicht" /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Status</th><th>Name</th><th>Gruppe</th><th>Zuletzt aktiv</th><th>Nachr.</th><th className="hide-sm">IP</th><th /></tr></thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={p.id}>
                    <td>
                      {p.banned ? <span className="chip red">gesperrt</span> : p.revoked ? <span className="chip">abgemeldet</span>
                        : p.online ? <span className="chip green"><span className="dot green" style={{ width: 6, height: 6, boxShadow: 'none' }} />online</span>
                          : <span className="chip">offline</span>}
                    </td>
                    <td><div>{p.name}</div><div className="dim tiny">seit {fmtDateTime(p.createdAt, tz)}</div></td>
                    <td>{p.group ? <span className="chip">{p.group}</span> : <span className="dim">–</span>}</td>
                    <td className="small muted">{p.online ? 'jetzt' : relative(p.lastSeen)}</td>
                    <td className="mono">{p.messageCount}</td>
                    <td className="hide-sm dim small mono">{p.ip}</td>
                    <td>
                      <div className="actions">
                        {!p.banned && !p.revoked ? <button className="btn xs" onClick={() => act(p, 'logout')}><Icon name="logout" size={13} />Abmelden</button> : null}
                        {!p.banned ? <button className="btn xs danger" onClick={() => act(p, 'ban')}><Icon name="ban" size={13} />Sperren</button>
                          : <button className="btn xs" onClick={() => act(p, 'unban')}>Entsperren</button>}
                        {p.messageCount > 0 ? <button className="icon-btn sm" title="Alle Nachrichten entfernen" aria-label="Alle Nachrichten entfernen" onClick={() => act(p, 'purge-messages')}><Icon name="chat" size={14} /></button> : null}
                        {(p.banned || p.revoked) ? <button className="icon-btn sm" title="Eintrag entfernen" aria-label="Eintrag entfernen" onClick={() => act(p, 'delete')}><Icon name="trash" size={14} /></button> : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
