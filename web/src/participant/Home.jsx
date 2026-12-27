import React, { useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { BigNum, Empty, useTick } from '../lib/ui.jsx';
import { fmtDay, fmtTime, now, progress, relative, toMin } from '../lib/time.js';
import ScheduleView, { currentAndNext } from './Schedule.jsx';
import ContactsView from './Contacts.jsx';
import { NotifyHint } from './Notify.jsx';
import { MyTasks } from './Crew.jsx';
import { ShiftCard } from './Shift.jsx';

export const CATEGORY_LABEL = {
  important: 'Wichtige Information',
  program: 'Programmänderung',
  organisation: 'Organisatorischer Hinweis',
  technical: 'Technische Information',
  info: 'Information',
};

export function AnnouncementsPanel({ announcements, tz }) {
  const [open, setOpen] = useState(() => new Set(announcements.slice(0, 2).map((a) => a.id)));
  const toggle = (id) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <section className="glass ann-panel" aria-label="Ankündigungen">
      <div className="row-between" style={{ marginBottom: 12, padding: '2px 4px' }}>
        <div className="row">
          <Icon name="megaphone" size={18} />
          <span className="h2">Ankündigungen</span>
          {announcements.length ? <span className="dim">({announcements.length})</span> : null}
        </div>
      </div>
      {!announcements.length ? <Empty icon="bell" title="Keine aktuellen Ankündigungen">Wichtige Mitteilungen erscheinen hier.</Empty> : (
        <div className="col" style={{ gap: 8 }}>
          {announcements.map((a, i) => {
            const isOpen = open.has(a.id);
            return (
              <article key={a.id} className={`ann-item ${a.category}`}>
                <button onClick={() => toggle(a.id)} style={{ all: 'unset', cursor: 'pointer', display: 'block', width: '100%' }} aria-expanded={isOpen}>
                  <div className="row" style={{ alignItems: 'flex-start' }}>
                    <span className={`ann-num ${a.category}`}>{a.priority >= 2 ? '!' : i + 1}</span>
                    <div className="grow">
                      <div className="h3" style={{ fontWeight: 400 }}>{a.title}</div>
                      <div className="dim tiny mt-4">{CATEGORY_LABEL[a.category] || 'Information'} · {a.publishedAt ? `${fmtTime(a.publishedAt, tz)} Uhr, ${relative(a.publishedAt)}` : ''}</div>
                    </div>
                    {a.body ? <Icon name={isOpen ? 'chevronUp' : 'chevronDown'} size={16} style={{ color: 'var(--text-3)', marginTop: 3 }} /> : null}
                  </div>
                </button>
                {isOpen && a.body ? <p className="pre" style={{ margin: '10px 0 0 32px', fontSize: 14, color: 'var(--text-2)' }}>{a.body}</p> : null}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

function NowCard({ item, zn, next, onOpen }) {
  if (!item) {
    return (
      <div className="card interactive" onClick={onOpen} style={{ minHeight: 168 }}>
        <span className="corner-arrow"><Icon name="arrowUpRight" size={16} /></span>
        <div className="label">Jetzt</div>
        <div className="h2 mt-8" style={{ fontSize: 20, fontWeight: 300 }}>Gerade kein Programmpunkt</div>
        {next ? <div className="muted small mt-8">Als Nächstes: {next.title} um {next.start} Uhr</div> : <div className="muted small mt-8">Kein weiterer Programmpunkt geplant.</div>}
      </div>
    );
  }
  const remain = Math.max(0, toMin(item.end) - zn.minutes);
  return (
    <div className="card highlight interactive" onClick={onOpen} style={{ minHeight: 168 }}>
      <span className="corner-arrow"><Icon name="arrowUpRight" size={16} /></span>
      <div className="row gap-6"><span className="status-ico green"><Icon name="check" size={13} stroke={2.4} /></span><span className="label">Jetzt läuft</span></div>
      <div className="h2 mt-12" style={{ fontSize: 22, fontWeight: 300, paddingRight: 24 }}>{item.title}</div>
      <div className="tl-meta">
        <span><Icon name="clock" size={14} />{item.start} – {item.end}</span>
        {item.location ? <span><Icon name="pin" size={14} />{item.location}</span> : null}
      </div>
      <div className="row-between mt-12 small"><span className="muted">noch {remain} min</span><span className="dim">{Math.round(progress(item, zn) * 100)} %</span></div>
      <div className="progress" style={{ marginTop: 6 }}><i style={{ width: `${progress(item, zn) * 100}%` }} /></div>
    </div>
  );
}

export default function Home({ ctx }) {
  useTick(15000);
  const { state, online, go, chat, me } = ctx;
  const { event, schedule, announcements } = state;
  const tz = event.timezone;
  const { current, next, zn } = currentAndNext(schedule, event.days, tz);
  const dayIdx = event.days.findIndex((d) => d.date === zn.date);

  return (
    <div style={{ paddingTop: 10 }}>
      <section style={{ marginBottom: 22 }}>
        <div className="label">{fmtDay(now(), tz)}{dayIdx >= 0 ? ` · ${event.days[dayIdx].label}` : ''}</div>
        <h1 className="display mt-8">{event.name}</h1>
        {event.subtitle ? <p className="muted" style={{ margin: '8px 0 0' }}>{event.subtitle}</p> : null}
      </section>

      <section className="grid-4" style={{ marginBottom: 18 }}>
        <div style={{ gridColumn: 'span 2' }}><NowCard item={current} zn={zn} next={next} onOpen={() => go('schedule')} /></div>
        <div className="card" style={{ minHeight: 168, display: 'flex', flexDirection: 'column' }}>
          <div className="row gap-6"><span className="status-ico green"><Icon name="check" size={13} stroke={2.4} /></span><span className="label">Online</span></div>
          <div style={{ marginTop: 'auto' }}><BigNum value={online} /></div>
          <div className="dim tiny mt-4">Teilnehmer verbunden</div>
        </div>
        <div className="card interactive" style={{ minHeight: 168, display: 'flex', flexDirection: 'column' }} onClick={() => go('chat')}>
          <span className="corner-arrow"><Icon name="arrowUpRight" size={16} /></span>
          <div className="row gap-6"><Icon name="chat" size={16} /><span className="label">Chat</span></div>
          <div style={{ marginTop: 'auto' }}>
            {me.canRead ? <BigNum value={chat.unread} /> : <span className="num-sm dim">–</span>}
          </div>
          <div className="dim tiny mt-4">{me.canRead ? (chat.unread === 1 ? 'ungelesene Nachricht' : 'ungelesene Nachrichten') : 'kein Lesezugriff'}</div>
        </div>
      </section>

      {next && current ? (
        <div className="card" style={{ marginBottom: 18, padding: '14px 18px' }}>
          <div className="row wrap" style={{ gap: '6px 14px' }}>
            <span className="label">Als Nächstes</span>
            <span className="h3">{next.title}</span>
            <span className="muted small">{next.start} Uhr{next.location ? ` · ${next.location}` : ''}</span>
          </div>
        </div>
      ) : null}

      <div className="home-grid">
        <div className="col" style={{ gap: 28 }}>
          <div className="show-sm-block">
            {announcements.length ? <AnnouncementsPanel announcements={announcements} tz={tz} /> : null}
          </div>
          <ShiftCard ctx={ctx} />
          <NotifyHint ctx={ctx} />
          <MyTasks ctx={ctx} />
          <ScheduleView ctx={ctx} compact />
          <ContactsView ctx={ctx} />
        </div>
        <aside className="home-side hide-sm">
          <AnnouncementsPanel announcements={announcements} tz={tz} />
        </aside>
      </div>
    </div>
  );
}
