import React, { useMemo, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { Empty, useTick } from '../lib/ui.jsx';
import { PdfButton } from './Crew.jsx';
import { zonedNow, itemStatus, progress, fmtDateLabel, toMin, minutesToLabel } from '../lib/time.js';

/** Ermittelt den Standard-Tag: heutiger Veranstaltungstag, sonst erster/letzter. */
export function defaultDay(days, tz) {
  if (!days.length) return 1;
  const today = zonedNow(tz).date;
  const idx = days.findIndex((d) => d.date === today);
  if (idx >= 0) return idx + 1;
  if (today > days[days.length - 1].date) return days.length;
  return 1;
}

/** Aktueller und nächster Programmpunkt über alle Tage. */
export function currentAndNext(schedule, days, tz) {
  const zn = zonedNow(tz);
  let current = null;
  let next = null;
  const sorted = [...schedule].sort((a, b) => (a.day - b.day) || (toMin(a.start) - toMin(b.start)));
  for (const it of sorted) {
    const day = days[it.day - 1];
    if (!day) continue;
    const st = itemStatus(it, day.date, zn);
    if (st === 'current' && !current) current = { ...it, dayDate: day.date };
    if (st === 'upcoming' && !next) next = { ...it, dayDate: day.date };
  }
  return { current, next, zn };
}

export function DaySwitcher({ days, value, onChange }) {
  if (days.length <= 1) return null;
  return (
    <div className="segmented" role="tablist" aria-label="Veranstaltungstag">
      {days.map((d, i) => (
        <button key={i} role="tab" aria-selected={value === i + 1} className={value === i + 1 ? 'active' : ''} onClick={() => onChange(i + 1)}>
          {d.label} <span style={{ opacity: 0.6, marginLeft: 4 }}>{fmtDateLabel(d.date)}</span>
        </button>
      ))}
    </div>
  );
}

export function ScheduleItem({ item, status, zn }) {
  const [open, setOpen] = useState(status === 'current');
  const dur = toMin(item.end) - toMin(item.start);
  const hasDesc = !!item.description;
  return (
    <div className={`tl-item ${status}`}>
      <div className="tl-time">
        <span className="t1">{item.start}</span>
        <span className="t2">{item.end}</span>
      </div>
      <div
        className={`card tl-card ${status === 'current' ? 'highlight' : ''} ${hasDesc ? 'interactive' : ''}`}
        onClick={hasDesc ? () => setOpen((o) => !o) : undefined}
        role={hasDesc ? 'button' : undefined}
        tabIndex={hasDesc ? 0 : undefined}
        onKeyDown={hasDesc ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen((o) => !o); } } : undefined}
        aria-expanded={hasDesc ? open : undefined}
      >
        <div className="row-between" style={{ alignItems: 'flex-start' }}>
          <div className="grow">
            <div className="row wrap gap-6" style={{ marginBottom: 6 }}>
              {status === 'current' ? <span className="chip white">Jetzt</span> : null}
              {status === 'past' ? <span className="chip">Vorbei</span> : null}
              {item.category ? <span className="chip">{item.category}</span> : null}
              <span className="dim tiny">{minutesToLabel(dur)}</span>
            </div>
            <div className="h2" style={{ fontSize: 17 }}>{item.title}</div>
          </div>
          {hasDesc ? <Icon name={open ? 'chevronUp' : 'chevronDown'} size={18} style={{ color: 'var(--text-3)', flex: 'none' }} /> : null}
        </div>
        <div className="tl-meta">
          {item.location ? <span><Icon name="pin" size={14} />{item.location}</span> : null}
          {item.responsible ? <span><Icon name="user" size={14} />{item.responsible}</span> : null}
        </div>
        {open && hasDesc ? <p className="pre muted" style={{ margin: '12px 0 0', fontSize: 14 }}>{item.description}</p> : null}
        {status === 'current' ? <div className="progress"><i style={{ width: `${progress(item, zn) * 100}%` }} /></div> : null}
      </div>
    </div>
  );
}

export function ScheduleList({ items, dayDate, tz, collapsePast }) {
  useTick(15000);
  const zn = zonedNow(tz);
  const [showPast, setShowPast] = useState(false);
  const withStatus = items.map((it) => ({ it, status: itemStatus(it, dayDate, zn) }));
  const past = withStatus.filter((x) => x.status === 'past');
  const visible = collapsePast && !showPast && past.length < withStatus.length ? withStatus.filter((x) => x.status !== 'past') : withStatus;
  if (!items.length) return <Empty icon="calendar" title="Noch keine Programmpunkte">Für diesen Tag wurde noch kein Programm veröffentlicht.</Empty>;
  return (
    <div className="timeline">
      {collapsePast && past.length > 0 && past.length < withStatus.length ? (
        <button className="btn ghost sm" style={{ alignSelf: 'flex-start', marginLeft: 70 }} onClick={() => setShowPast((s) => !s)}>
          <Icon name={showPast ? 'chevronUp' : 'chevronDown'} size={15} />
          {showPast ? 'Vergangene ausblenden' : `${past.length} vergangene Programmpunkt${past.length === 1 ? '' : 'e'} anzeigen`}
        </button>
      ) : null}
      {visible.map(({ it, status }) => <ScheduleItem key={it.id} item={it} status={status} zn={zn} />)}
    </div>
  );
}

export default function ScheduleView({ ctx, full, compact }) {
  const { event, schedule } = ctx.state;
  const tz = event.timezone;
  const [day, setDay] = useState(() => defaultDay(event.days, tz));
  const safeDay = Math.min(Math.max(1, day), Math.max(1, event.days.length));
  const items = useMemo(() => schedule.filter((s) => s.day === safeDay), [schedule, safeDay]);
  const dayInfo = event.days[safeDay - 1];

  return (
    <section style={{ paddingTop: full ? 10 : 0 }}>
      <div className="row-between wrap" style={{ marginBottom: 16 }}>
        {full ? <h1 className="display" style={{ fontSize: 'clamp(32px,5vw,48px)' }}>Zeitplan</h1> : <h2 className="h1" style={{ fontSize: 22 }}>Zeitplan</h2>}
        <div className="row wrap" style={{ gap: 8 }}>
          <DaySwitcher days={event.days} value={safeDay} onChange={setDay} />
          {full ? <PdfButton path="/api/pdf/zeitplan" token={ctx.token} name="Zeitplan.pdf" label="PDF" /> : null}
        </div>
      </div>
      {!event.days.length ? <Empty icon="calendar" title="Keine Veranstaltungstage festgelegt" /> : (
        <ScheduleList items={items} dayDate={dayInfo && dayInfo.date} tz={tz} collapsePast={compact} />
      )}
    </section>
  );
}
