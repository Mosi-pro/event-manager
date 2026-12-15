import React, { useMemo, useState } from 'react';
import { download } from '../lib/api.js';
import { Icon } from '../lib/icons.jsx';
import { Empty, useToast } from '../lib/ui.jsx';
import { fmtDateLabel, itemStatus, zonedNow } from '../lib/time.js';

export const PHASES = [
  { id: 'setup', label: 'Aufbau' },
  { id: 'teardown', label: 'Abbau' },
];

export function isMine(task, me) {
  if (!me) return false;
  const n = String(me.name || '').trim().toLowerCase();
  return task.assignees.some((a) => a.participantId === me.id || (n && a.name.trim().toLowerCase() === n));
}

function fmtLongDate(dateStr) {
  const d = new Date(dateStr + 'T12:00:00Z');
  return new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', weekday: 'long', day: '2-digit', month: 'long' }).format(d);
}

/** PDF über die API laden (mit Sitzungstoken) und speichern/öffnen. */
export function PdfButton({ path, token, name, label = 'PDF', className = 'btn sm' }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try { await download(path, token, name); } catch (e) { toast({ type: 'error', title: 'PDF konnte nicht erstellt werden', body: e.message }); } finally { setBusy(false); }
  };
  return (
    <button className={className} onClick={run} disabled={busy}>
      {busy ? <span className="spinner" style={{ width: 14, height: 14 }} /> : <Icon name="download" size={15} />}{label}
    </button>
  );
}

export function CrewTaskCard({ task, me, tz }) {
  const zn = zonedNow(tz);
  const status = itemStatus(task, task.date, zn);
  const mine = isMine(task, me);
  const filled = task.assignees.length;
  const short = task.needed > 0 && filled < task.needed;
  return (
    <div className={`tl-item ${status}`}>
      <div className="tl-time"><span className="t1">{task.start}</span><span className="t2">{task.end}</span></div>
      <div className={`card tl-card ${status === 'current' ? 'highlight' : ''}`} style={mine ? { borderColor: 'rgba(242,145,44,0.45)' } : undefined}>
        <div className="row wrap gap-6" style={{ marginBottom: 6 }}>
          {status === 'current' ? <span className="chip white">Jetzt</span> : null}
          {status === 'past' ? <span className="chip">Vorbei</span> : null}
          {mine ? <span className="chip orange">Deine Aufgabe</span> : null}
          {task.needed > 0 ? <span className={`chip ${short ? 'orange' : 'green'}`}>{filled}/{task.needed} besetzt</span> : null}
        </div>
        <div className="h2" style={{ fontSize: 17 }}>{task.title}</div>
        {task.location ? <div className="tl-meta"><span><Icon name="pin" size={14} />{task.location}</span></div> : null}
        {task.description ? <p className="pre muted" style={{ margin: '10px 0 0', fontSize: 14 }}>{task.description}</p> : null}
        <div className="row wrap gap-6 mt-12">
          <Icon name="users" size={15} style={{ color: 'var(--text-3)' }} />
          {task.assignees.length ? task.assignees.map((a) => (
            <span key={a.id} className={`chip ${me && (a.participantId === me.id || a.name.toLowerCase() === String(me.name).toLowerCase()) ? 'white' : ''}`}>{a.name}</span>
          )) : <span className="dim small">Noch niemand zugewiesen</span>}
        </div>
      </div>
    </div>
  );
}

export default function CrewView({ ctx }) {
  const { state, me, token } = ctx;
  const tz = state.event.timezone;
  const crew = state.crew || [];
  const [phase, setPhase] = useState(() => {
    // Ab dem ersten Abbautag (oder wenn es nur Abbau gibt) den Abbau zeigen
    const today = zonedNow(tz).date;
    const teardown = crew.filter((t) => t.phase === 'teardown');
    if (!teardown.length) return 'setup';
    if (!crew.some((t) => t.phase === 'setup')) return 'teardown';
    return teardown.some((t) => t.date <= today) ? 'teardown' : 'setup';
  });
  const [onlyMine, setOnlyMine] = useState(false);
  const list = useMemo(() => crew.filter((t) => t.phase === phase && (!onlyMine || isMine(t, me))), [crew, phase, onlyMine, me]);
  const dates = [...new Set(list.map((t) => t.date))];
  const mineCount = crew.filter((t) => isMine(t, me)).length;

  return (
    <section style={{ paddingTop: 10 }}>
      <div className="row-between wrap" style={{ marginBottom: 16 }}>
        <h1 className="display" style={{ fontSize: 'clamp(32px,5vw,48px)' }}>Auf- &amp; Abbau</h1>
        <PdfButton path={`/api/pdf/aufbau-abbau`} token={token} name="Auf-und-Abbauplan.pdf" label="PDF" />
      </div>
      <div className="row wrap" style={{ marginBottom: 18 }}>
        <div className="segmented" role="tablist">
          {PHASES.map((p) => (
            <button key={p.id} className={phase === p.id ? 'active' : ''} onClick={() => setPhase(p.id)}>
              {p.label} <span style={{ opacity: 0.6, marginLeft: 4 }}>{crew.filter((t) => t.phase === p.id).length}</span>
            </button>
          ))}
        </div>
        <div className="segmented">
          <button className={!onlyMine ? 'active' : ''} onClick={() => setOnlyMine(false)}>Alle</button>
          <button className={onlyMine ? 'active' : ''} onClick={() => setOnlyMine(true)}>Meine {mineCount ? <span style={{ opacity: 0.6, marginLeft: 4 }}>{mineCount}</span> : null}</button>
        </div>
      </div>
      {!list.length ? (
        <div className="card"><Empty icon="wrench" title={onlyMine ? 'Dir ist hier keine Aufgabe zugewiesen' : `Noch keine ${phase === 'setup' ? 'Aufbau' : 'Abbau'}aufgaben`}>Der Plan wird vom Organisationsteam gepflegt.</Empty></div>
      ) : dates.map((d) => (
        <div key={d} style={{ marginBottom: 22 }}>
          <div className="label" style={{ margin: '0 0 10px 4px' }}>{fmtLongDate(d)}</div>
          <div className="timeline">
            {list.filter((t) => t.date === d).map((t) => <CrewTaskCard key={t.id} task={t} me={me} tz={tz} />)}
          </div>
        </div>
      ))}
    </section>
  );
}

/** Kompakte Liste „Meine Aufgaben“ für die Startseite. */
export function MyTasks({ ctx }) {
  const { state, me, go } = ctx;
  const tz = state.event.timezone;
  const zn = zonedNow(tz);
  const mine = (state.crew || []).filter((t) => isMine(t, me) && itemStatus(t, t.date, zn) !== 'past');
  if (!mine.length) return null;
  return (
    <section className="card interactive" onClick={() => go('crew')} style={{ borderColor: 'rgba(242,145,44,0.35)' }}>
      <span className="corner-arrow"><Icon name="arrowUpRight" size={16} /></span>
      <div className="row gap-6" style={{ marginBottom: 10 }}><Icon name="wrench" size={16} /><span className="h2">Meine Aufgaben</span><span className="dim">({mine.length})</span></div>
      <div className="list">
        {mine.slice(0, 4).map((t) => (
          <div key={t.id} className="list-item" style={{ padding: '8px 2px' }}>
            <span className="chip">{t.phase === 'setup' ? 'Aufbau' : 'Abbau'}</span>
            <div className="grow">
              <div className="ellipsis">{t.title}</div>
              <div className="dim tiny">{fmtDateLabel(t.date)} · {t.start}–{t.end}{t.location ? ` · ${t.location}` : ''}</div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
