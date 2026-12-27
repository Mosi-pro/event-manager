'use strict';
/**
 * Vorlagen und Import.
 *  - buildTemplate: aktuelle Veranstaltung als wiederverwendbare Vorlage (JSON)
 *  - applyTemplate: Vorlage auf ein neues Startdatum anwenden
 *  - parseScheduleRows: Zeitplan aus Excel/CSV-Zeilen lesen und prüfen
 */
const sec = require('./security');
const { clearContent } = require('./demo');

const TEMPLATE_KIND = 'eventmanager-template';

function addDays(date, n) {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function dayDiff(a, b) { return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000); }

function buildTemplate(repo, name) {
  const ev = repo.getEvent();
  const start = ev.days[0] ? ev.days[0].date : new Date().toISOString().slice(0, 10);
  const brand = repo.getBranding();
  return {
    kind: TEMPLATE_KIND,
    version: 1,
    name,
    createdAt: new Date().toISOString(),
    event: {
      name: ev.name, subtitle: ev.subtitle, timezone: ev.timezone,
      days: ev.days.map((d) => ({ label: d.label, offset: dayDiff(start, d.date) })),
    },
    schedule: repo.listSchedule({ includeInactive: true }).map((s) => ({
      day: s.day, start: s.start, end: s.end, title: s.title, description: s.description, location: s.location,
      responsible: s.responsible, category: s.category, active: s.active,
    })),
    contacts: repo.listContacts({ includeInactive: true }).map((c) => ({ name: c.name, role: c.role, description: c.description, phone: c.phone, email: c.email, active: c.active })),
    crew: repo.listCrew().map((t) => ({
      phase: t.phase, offset: dayDiff(start, t.date), start: t.start, end: t.end, title: t.title, description: t.description,
      location: t.location, needed: t.needed,
    })),
    announcements: repo.listAnnouncements({ includeUnpublished: true }).map((a) => ({ title: a.title, body: a.body, category: a.category, priority: a.priority })),
    codes: repo.listCodes().map((c) => ({ code: c.code, label: c.label, description: c.description, canRead: c.canRead, canWrite: c.canWrite, canCheckin: c.canCheckin, active: c.active })),
    branding: { color: brand.color, company: brand.company, logo: brand.logo },
  };
}

/** Prüft eine hochgeladene Vorlage streng, bevor sie gespeichert wird. */
function validateTemplate(t) {
  if (!t || typeof t !== 'object' || t.kind !== TEMPLATE_KIND) throw new sec.ValidationError('Keine Event-Manager-Vorlage');
  const arr = (x, max, what) => {
    if (x === undefined) return [];
    if (!Array.isArray(x) || x.length > max) throw new sec.ValidationError(`Vorlage: ungültige Liste „${what}“`);
    return x;
  };
  const ev = t.event || {};
  const days = arr(ev.days, 14, 'Tage');
  if (!days.length) throw new sec.ValidationError('Vorlage enthält keine Veranstaltungstage');
  const out = {
    kind: TEMPLATE_KIND, version: 1,
    name: sec.cleanText(t.name, { max: 80, required: true, field: 'Vorlagenname' }),
    createdAt: String(t.createdAt || '').slice(0, 40),
    event: {
      name: sec.cleanText(ev.name, { max: 80, required: true, field: 'Veranstaltungsname' }),
      subtitle: sec.cleanText(ev.subtitle, { max: 120 }),
      timezone: String(ev.timezone || 'Europe/Berlin').slice(0, 60),
      days: days.map((d, i) => ({ label: sec.cleanText(d && d.label, { max: 40 }) || `Tag ${i + 1}`, offset: sec.cleanInt(d && d.offset, { min: -30, max: 60, def: i }) })),
    },
    schedule: arr(t.schedule, 1000, 'Zeitplan').map((s) => ({
      day: sec.cleanInt(s.day, { min: 1, max: days.length, field: 'Tag' }), start: sec.cleanTime(s.start), end: sec.cleanTime(s.end),
      title: sec.cleanText(s.title, { max: 120, required: true, field: 'Titel' }), description: sec.cleanText(s.description, { max: 2000, multiline: true }),
      location: sec.cleanText(s.location, { max: 120 }), responsible: sec.cleanText(s.responsible, { max: 120 }), category: sec.cleanText(s.category, { max: 40 }),
      active: s.active === undefined ? true : !!s.active,
    })),
    contacts: arr(t.contacts, 300, 'Ansprechpartner').map((c) => ({
      name: sec.cleanText(c.name, { max: 80, required: true, field: 'Name' }), role: sec.cleanText(c.role, { max: 80 }), description: sec.cleanText(c.description, { max: 500, multiline: true }),
      phone: sec.cleanText(c.phone, { max: 40 }), email: sec.cleanText(c.email, { max: 120 }), active: c.active === undefined ? true : !!c.active,
    })),
    crew: arr(t.crew, 1000, 'Auf-/Abbau').map((c) => ({
      phase: c.phase === 'teardown' ? 'teardown' : 'setup', offset: sec.cleanInt(c.offset, { min: -60, max: 60, def: 0 }),
      start: sec.cleanTime(c.start), end: sec.cleanTime(c.end), title: sec.cleanText(c.title, { max: 120, required: true, field: 'Aufgabe' }),
      description: sec.cleanText(c.description, { max: 2000, multiline: true }), location: sec.cleanText(c.location, { max: 120 }), needed: sec.cleanInt(c.needed, { min: 0, max: 500, def: 0 }),
    })),
    announcements: arr(t.announcements, 300, 'Ankündigungen').map((a) => ({
      title: sec.cleanText(a.title, { max: 120, required: true, field: 'Titel' }), body: sec.cleanText(a.body, { max: 3000, multiline: true }),
      category: ['important', 'program', 'organisation', 'technical', 'info'].includes(a.category) ? a.category : 'info', priority: sec.cleanInt(a.priority, { min: 0, max: 2, def: 0 }),
    })),
    codes: arr(t.codes, 100, 'Codes').map((c) => ({
      code: sec.cleanCode(c.code), label: sec.cleanText(c.label, { max: 40, required: true, field: 'Gruppenname' }), description: sec.cleanText(c.description, { max: 200 }),
      canRead: c.canRead !== false, canWrite: !!c.canWrite && c.canRead !== false, canCheckin: c.canCheckin !== false, active: c.active !== false,
    })),
    branding: {
      color: /^#[0-9a-f]{6}$/i.test((t.branding && t.branding.color) || '') ? t.branding.color : '',
      company: sec.cleanText(t.branding && t.branding.company, { max: 80 }),
      logo: /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test((t.branding && t.branding.logo) || '') && t.branding.logo.length < 600000 ? t.branding.logo : '',
    },
  };
  try { new Intl.DateTimeFormat('de-DE', { timeZone: out.event.timezone }); } catch (_) { out.event.timezone = 'Europe/Berlin'; }
  return out;
}

/**
 * Wendet eine (geprüfte) Vorlage an. Ersetzt Zeitplan, Ansprechpartner, Auf-/Abbau,
 * Ankündigungen (als Entwürfe), Chat, Schichten und Vorfälle. Teilnehmer werden abgemeldet.
 * Codes werden ergänzt bzw. aktualisiert, nicht gelöscht.
 */
function applyTemplate(srv, tpl, startDate, { branding = true } = {}) {
  const { db, repo } = srv;
  const start = sec.cleanDate(startDate, 'Startdatum');
  const now = Date.now();
  db.transaction(() => {
    clearContent(db);
    repo.setSetting('event_name', tpl.event.name);
    repo.setSetting('event_subtitle', tpl.event.subtitle);
    repo.setSetting('timezone', tpl.event.timezone);
    repo.setSetting('event_days', JSON.stringify(tpl.event.days.map((d) => ({ date: addDays(start, d.offset), label: d.label }))));
    tpl.schedule.forEach((s, i) => db.run(`INSERT INTO schedule_items(day,start_time,end_time,title,description,location,responsible,category,active,sort_order,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, [s.day, s.start, s.end, s.title, s.description, s.location, s.responsible, s.category, s.active ? 1 : 0, i, now, now]));
    tpl.contacts.forEach((c, i) => db.run('INSERT INTO contacts(name,role,description,phone,email,active,sort_order,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
      [c.name, c.role, c.description, c.phone, c.email, c.active ? 1 : 0, i + 1, now, now]));
    tpl.crew.forEach((c) => db.run(`INSERT INTO crew_tasks(phase,date,start_time,end_time,title,description,location,needed,sort_order,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,0,?,?)`, [c.phase, addDays(start, c.offset), c.start, c.end, c.title, c.description, c.location, c.needed, now, now]));
    tpl.announcements.forEach((a) => db.run('INSERT INTO announcements(title,body,category,priority,published,published_at,created_at,updated_at) VALUES(?,?,?,?,0,NULL,?,?)',
      [a.title, a.body, a.category, a.priority, now, now]));
    for (const c of tpl.codes) {
      const ex = repo.findCode(c.code);
      if (ex) db.run('UPDATE access_codes SET label=?, description=?, can_read=?, can_write=?, can_checkin=?, active=?, updated_at=? WHERE id=?',
        [c.label, c.description, c.canRead ? 1 : 0, c.canWrite ? 1 : 0, c.canCheckin ? 1 : 0, c.active ? 1 : 0, now, ex.id]);
      else db.run('INSERT INTO access_codes(code,label,description,can_read,can_write,can_checkin,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
        [c.code, c.label, c.description, c.canRead ? 1 : 0, c.canWrite ? 1 : 0, c.canCheckin ? 1 : 0, c.active ? 1 : 0, now, now]);
    }
    if (branding) {
      repo.setSetting('brand_color', tpl.branding.color);
      repo.setSetting('brand_company', tpl.branding.company);
      repo.setSetting('brand_logo', tpl.branding.logo);
    }
  });
}

// ---- Zeitplan-Import ------------------------------------------------------------
const HEADERS = {
  day: ['tag', 'day', 'datum', 'date', 'veranstaltungstag'],
  start: ['start', 'beginn', 'von', 'startzeit', 'uhrzeit', 'zeit'],
  end: ['ende', 'end', 'bis', 'endzeit'],
  title: ['titel', 'title', 'programmpunkt', 'programm', 'name', 'bezeichnung', 'act'],
  location: ['ort', 'location', 'bühne', 'buehne', 'raum', 'stage'],
  responsible: ['verantwortlich', 'zuständig', 'zustaendig', 'responsible', 'kontakt'],
  category: ['kategorie', 'category', 'art', 'typ'],
  description: ['beschreibung', 'description', 'info', 'notiz', 'hinweis', 'details'],
};

const norm = (v) => String(v == null ? '' : v).trim().toLowerCase().replace(/[^a-zäöüß]/g, '');

function cellTime(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') {
    const frac = v % 1;
    if (v >= 1 && frac === 0) return null; // reines Datum
    const total = Math.round(frac * 1440) % 1440;
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  }
  const m = /^(\d{1,2})[:.](\d{2})(?::\d{2})?\s*(uhr)?$/i.exec(String(v).trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59) return null;
  return `${String(h === 24 ? 23 : h).padStart(2, '0')}:${String(h === 24 ? 59 : min).padStart(2, '0')}`;
}

function excelDate(serial) {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000);
  return d.toISOString().slice(0, 10);
}

/** Tag-Spalte → Tagesnummer (1-basiert) anhand der Veranstaltungstage. */
function cellDay(v, event) {
  if (v == null || v === '') return event.days.length === 1 ? 1 : null;
  const byDate = (date) => { const i = event.days.findIndex((d) => d.date === date); return i >= 0 ? i + 1 : null; };
  if (typeof v === 'number') {
    if (v >= 1 && v <= 14 && v % 1 === 0) return v;
    if (v > 20000) return byDate(excelDate(v));
    return null;
  }
  const s = String(v).trim();
  let m = /^(?:tag\s*)?(\d{1,2})$/i.exec(s);
  if (m) return Number(m[1]);
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return byDate(`${m[1]}-${m[2]}-${m[3]}`);
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{2,4})?$/.exec(s);
  if (m) {
    const y = m[3] ? (m[3].length === 2 ? '20' + m[3] : m[3]) : (event.days[0] ? event.days[0].date.slice(0, 4) : String(new Date().getFullYear()));
    return byDate(`${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
  }
  const lbl = event.days.findIndex((d) => d.label.toLowerCase() === s.toLowerCase());
  return lbl >= 0 ? lbl + 1 : null;
}

/**
 * Liest Zeilen (inkl. Kopfzeile) und gibt { items, errors, columns } zurück.
 * items: geprüfte Programmpunkte, errors: [{ row, message }]
 */
function parseScheduleRows(rows, event) {
  const headerIdx = rows.findIndex((r) => r && r.some((c) => HEADERS.title.includes(norm(c))));
  if (headerIdx < 0) throw new sec.ValidationError('Keine Kopfzeile gefunden. Es wird mindestens eine Spalte „Titel“ und „Start“ benötigt (siehe Importvorlage).');
  const head = rows[headerIdx].map(norm);
  const col = {};
  for (const [k, names] of Object.entries(HEADERS)) {
    const i = head.findIndex((h) => names.includes(h));
    if (i >= 0) col[k] = i;
  }
  if (col.start === undefined) throw new sec.ValidationError('Spalte „Start“ fehlt.');
  const items = [];
  const errors = [];
  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const get = (k) => (col[k] === undefined ? '' : row[col[k]]);
    if (row.every((c) => c == null || String(c).trim() === '')) continue;
    const line = r + 1;
    try {
      const day = cellDay(get('day'), event);
      if (!day || day > event.days.length) throw new Error(`Tag „${get('day') ?? ''}“ passt zu keinem Veranstaltungstag (1–${event.days.length})`);
      const start = cellTime(get('start'));
      if (!start) throw new Error(`Startzeit „${get('start') ?? ''}“ nicht erkannt (Format HH:MM)`);
      let end = cellTime(get('end'));
      if (!end) {
        const [h, m] = start.split(':').map(Number);
        const t = Math.min(h * 60 + m + 30, 23 * 60 + 59);
        end = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
      }
      if (end <= start) throw new Error('Endzeit liegt nicht nach der Startzeit');
      items.push({
        line, day, start, end,
        title: sec.cleanText(get('title'), { max: 120, required: true, field: 'Titel' }),
        location: sec.cleanText(get('location'), { max: 120 }),
        responsible: sec.cleanText(get('responsible'), { max: 120 }),
        category: sec.cleanText(get('category'), { max: 40 }),
        description: sec.cleanText(get('description'), { max: 2000, multiline: true }),
      });
    } catch (e) { errors.push({ row: line, message: e.message }); }
    if (items.length + errors.length > 1000) throw new sec.ValidationError('Zu viele Zeilen (max. 1000 Programmpunkte)');
  }
  return { items, errors, columns: Object.keys(col) };
}

module.exports = { buildTemplate, validateTemplate, applyTemplate, parseScheduleRows, TEMPLATE_KIND, addDays };
