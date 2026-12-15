// Zeitlogik: arbeitet immer in der konfigurierten Veranstaltungs-Zeitzone und
// gleicht falsch gestellte Geräteuhren über die Serverzeit aus.

let serverOffset = 0;
export function setServerTime(serverTime) {
  if (typeof serverTime === 'number') serverOffset = serverTime - Date.now();
}
export function now() { return Date.now() + serverOffset; }

const fmtCache = new Map();
function fmt(tz, opts) {
  const key = tz + JSON.stringify(opts);
  if (!fmtCache.has(key)) {
    let f;
    try { f = new Intl.DateTimeFormat('de-DE', { timeZone: tz, ...opts }); } catch (_) { f = new Intl.DateTimeFormat('de-DE', opts); }
    fmtCache.set(key, f);
  }
  return fmtCache.get(key);
}

/** { date: 'YYYY-MM-DD', minutes: Minuten seit Mitternacht } in der Zeitzone */
export function zonedNow(tz, ts = now()) {
  const parts = fmt(tz, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ts));
  const g = (t) => (parts.find((p) => p.type === t) || {}).value;
  const h = Number(g('hour')) % 24;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, minutes: h * 60 + Number(g('minute')), seconds: Number(g('second')) };
}

export const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };

export function itemStatus(item, dayDate, zn) {
  if (!dayDate) return 'upcoming';
  if (zn.date > dayDate) return 'past';
  if (zn.date < dayDate) return 'upcoming';
  const s = toMin(item.start); const e = toMin(item.end);
  if (zn.minutes >= e) return 'past';
  if (zn.minutes >= s) return 'current';
  return 'upcoming';
}

export function progress(item, zn) {
  const s = toMin(item.start); const e = toMin(item.end);
  const cur = zn.minutes + zn.seconds / 60;
  return Math.max(0, Math.min(1, (cur - s) / Math.max(1, e - s)));
}

export function fmtTime(ts, tz) { return fmt(tz, { hour: '2-digit', minute: '2-digit' }).format(new Date(ts)); }
export function fmtDateTime(ts, tz) { return fmt(tz, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(ts)); }
export function fmtDay(ts, tz) { return fmt(tz, { weekday: 'long', day: '2-digit', month: 'long' }).format(new Date(ts)); }
export function fmtClock(tz) { return fmt(tz, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(now())); }
export function fmtDateLabel(dateStr) {
  const d = new Date(dateStr + 'T12:00:00Z');
  return new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: '2-digit' }).format(d);
}
export function dateKey(ts, tz) {
  return zonedNow(tz, ts).date;
}
export function relative(ts) {
  const s = Math.round((now() - ts) / 1000);
  if (s < 45) return 'gerade eben';
  const m = Math.round(s / 60);
  if (m < 60) return `vor ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `vor ${h} h`;
  return `vor ${Math.round(h / 24)} Tg.`;
}
export function minutesToLabel(min) {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60); const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
