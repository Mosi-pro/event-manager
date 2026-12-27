'use strict';
/**
 * PDF-Export (Zeitplan, Auf-/Abbauplan) mit pdfkit – vollständig offline.
 * Schrift: Outfit (OFL), lokal eingebettet.
 */
const path = require('path');
const PDFDocument = require('pdfkit');

const FONT_DIR = path.join(__dirname, 'fonts');
const C = { text: '#111113', muted: '#6b6b70', line: '#dcdcdf', accent: '#f2912c', soft: '#f4f4f5' };
const PHASE_LABEL = { setup: 'Aufbau', teardown: 'Abbau' };

function fmtDate(dateStr) {
  const d = new Date(dateStr + 'T12:00:00Z');
  return new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
}

function createDoc(title) {
  const doc = new PDFDocument({ size: 'A4', margins: { top: 48, bottom: 56, left: 48, right: 48 }, bufferPages: true, info: { Title: title, Creator: 'Event Manager' } });
  doc.registerFont('light', path.join(FONT_DIR, 'outfit-latin-300-normal.woff'));
  doc.registerFont('regular', path.join(FONT_DIR, 'outfit-latin-400-normal.woff'));
  doc.registerFont('medium', path.join(FONT_DIR, 'outfit-latin-500-normal.woff'));
  return doc;
}

/** Kundenlogo (PNG/JPEG als data-URL) in einen Puffer umwandeln. */
function logoBuffer(dataUrl) {
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  return m ? Buffer.from(m[2], 'base64') : null;
}

function header(doc, event, docTitle, tz, brand = {}) {
  const w = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const logo = logoBuffer(brand.logo);
  if (logo) {
    try {
      doc.image(logo, doc.page.width - doc.page.margins.right - 110, doc.page.margins.top - 6, { fit: [110, 46], align: 'right', valign: 'top' });
    } catch (_) { /* ungültiges Bild: ohne Logo weiter */ }
  }
  doc.x = doc.page.margins.left;
  doc.y = doc.page.margins.top;
  const textW = logo ? w - 125 : w;
  doc.font('light').fontSize(11).fillColor(C.muted).text(docTitle.toUpperCase(), { characterSpacing: 1.5 });
  doc.moveDown(0.2);
  doc.font('light').fontSize(28).fillColor(C.text).text(event.name, { width: textW });
  if (event.subtitle) doc.font('light').fontSize(12).fillColor(C.muted).text(event.subtitle, { width: textW });
  if (brand.company) doc.font('regular').fontSize(9).fillColor(C.muted).text(brand.company, { width: textW });
  const stand = new Intl.DateTimeFormat('de-DE', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' }).format(new Date());
  doc.font('light').fontSize(9).fillColor(C.muted).text(`Stand: ${stand} Uhr (${tz})`);
  doc.moveDown(0.6);
  const y = doc.y;
  doc.moveTo(doc.page.margins.left, y).lineTo(doc.page.margins.left + 60, y).lineWidth(2).strokeColor(brand.color || C.accent).stroke();
  doc.moveDown(1);
}

function sectionTitle(doc, text, sub) {
  ensureSpace(doc, 60);
  doc.font('regular').fontSize(15).fillColor(C.text).text(text);
  if (sub) doc.font('light').fontSize(10).fillColor(C.muted).text(sub);
  doc.moveDown(0.5);
}

function ensureSpace(doc, h) {
  if (doc.y + h > doc.page.height - doc.page.margins.bottom) doc.addPage();
}

/**
 * Zeile mit Zeitspalte links und Inhalt rechts.
 * lines: [{ text, font, size, color }]
 */
function row(doc, time, lines, { highlight } = {}) {
  const left = doc.page.margins.left;
  const timeW = 78;
  const gap = 12;
  const contentX = left + timeW + gap;
  const contentW = doc.page.width - doc.page.margins.right - contentX;
  const pad = 7;
  let h = 0;
  for (const l of lines) {
    if (!l.text) continue;
    doc.font(l.font || 'light').fontSize(l.size || 10);
    h += doc.heightOfString(l.text, { width: contentW }) + (l.gap || 2);
  }
  h += pad * 2;
  ensureSpace(doc, h + 4);
  const top = doc.y;
  if (highlight) doc.rect(left, top, doc.page.width - doc.page.margins.right - left, h).fill(C.soft);
  doc.font('regular').fontSize(11).fillColor(C.text).text(time[0], left, top + pad, { width: timeW });
  if (time[1]) doc.font('light').fontSize(9).fillColor(C.muted).text(time[1], left, doc.y, { width: timeW });
  let y = top + pad;
  for (const l of lines) {
    if (!l.text) continue;
    doc.font(l.font || 'light').fontSize(l.size || 10).fillColor(l.color || C.text).text(l.text, contentX, y, { width: contentW });
    y = doc.y + (l.gap || 2);
  }
  const bottom = top + h;
  doc.moveTo(left, bottom).lineTo(doc.page.width - doc.page.margins.right, bottom).lineWidth(0.5).strokeColor(C.line).stroke();
  doc.x = left;
  doc.y = bottom + 4;
}

function footer(doc, label, brand = {}) {
  if (brand.trial) label = `${label}   ·   TESTVERSION – nicht lizenziert`;
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const y = doc.page.height - doc.page.margins.bottom + 22;
    const left = doc.page.margins.left;
    const w = doc.page.width - left - doc.page.margins.right;
    const oldBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0; // Fußzeile darf im unteren Rand stehen
    doc.font('light').fontSize(8).fillColor(C.muted);
    doc.text(label, left, y, { width: w, align: 'left', lineBreak: false });
    doc.text(`Seite ${i + 1} von ${range.count}`, left, y, { width: w, align: 'right', lineBreak: false });
    doc.page.margins.bottom = oldBottom;
  }
}

function toBuffer(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

function empty(doc, text) {
  doc.font('light').fontSize(11).fillColor(C.muted).text(text);
  doc.moveDown(1);
}

/** Zeitplan-PDF. day = Tagesnummer oder null für alle Tage. */
async function schedulePdf({ event, schedule, day, brand }) {
  const doc = createDoc(`Zeitplan – ${event.name}`);
  header(doc, event, 'Zeitplan', event.timezone, brand);
  const days = event.days.map((d, i) => ({ ...d, n: i + 1 })).filter((d) => !day || d.n === day);
  if (!days.length) empty(doc, 'Keine Veranstaltungstage festgelegt.');
  for (const d of days) {
    const items = schedule.filter((s) => s.day === d.n);
    sectionTitle(doc, `${d.label} · ${fmtDate(d.date)}`, `${items.length} Programmpunkt${items.length === 1 ? '' : 'e'}`);
    if (!items.length) { empty(doc, 'Für diesen Tag sind keine Programmpunkte eingetragen.'); continue; }
    for (const it of items) {
      const meta = [it.location && `Ort: ${it.location}`, it.responsible && `Verantwortlich: ${it.responsible}`, it.category && `Kategorie: ${it.category}`].filter(Boolean).join('   ·   ');
      row(doc, [it.start, `bis ${it.end}`], [
        { text: it.title, font: 'regular', size: 12, gap: 3 },
        { text: meta, size: 9, color: C.muted, gap: 3 },
        { text: it.description, size: 10, color: '#3a3a3e' },
      ]);
    }
    doc.moveDown(1);
  }
  footer(doc, `${event.name} – Zeitplan`, brand);
  return toBuffer(doc);
}

/** Auf-/Abbau-PDF. phase = 'setup' | 'teardown' | null (beides). */
async function crewPdf({ event, tasks, phase, brand }) {
  const title = phase ? `${PHASE_LABEL[phase]}plan` : 'Auf- und Abbauplan';
  const doc = createDoc(`${title} – ${event.name}`);
  header(doc, event, title, event.timezone, brand);
  const phases = phase ? [phase] : ['setup', 'teardown'];
  for (const ph of phases) {
    const list = tasks.filter((t) => t.phase === ph);
    if (!phase) {
      ensureSpace(doc, 80);
      doc.font('light').fontSize(20).fillColor(C.text).text(PHASE_LABEL[ph]);
      doc.moveDown(0.4);
    }
    if (!list.length) { empty(doc, `Keine ${PHASE_LABEL[ph]}aufgaben eingetragen.`); continue; }
    const dates = [...new Set(list.map((t) => t.date))];
    for (const date of dates) {
      const items = list.filter((t) => t.date === date);
      sectionTitle(doc, fmtDate(date), `${items.length} Aufgabe${items.length === 1 ? '' : 'n'}`);
      for (const t of items) {
        const names = t.assignees.map((a) => a.name);
        const staffing = t.needed ? ` (${names.length}/${t.needed} besetzt)` : '';
        const who = names.length ? `Zugewiesen${staffing}: ${names.join(', ')}` : `Noch niemand zugewiesen${staffing}`;
        row(doc, [t.start, `bis ${t.end}`], [
          { text: t.title, font: 'regular', size: 12, gap: 3 },
          { text: t.location ? `Ort: ${t.location}` : '', size: 9, color: C.muted, gap: 3 },
          { text: who, font: 'medium', size: 10, color: names.length && (!t.needed || names.length >= t.needed) ? C.text : '#b45309', gap: 3 },
          { text: t.description, size: 10, color: '#3a3a3e' },
        ], { highlight: false });
      }
      doc.moveDown(0.8);
    }
    doc.moveDown(0.6);
  }
  footer(doc, `${event.name} – ${title}`, brand);
  return toBuffer(doc);
}

// ---- Arbeitszeiten & Event-Bericht --------------------------------------------
const fmtH = (min) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')} h`;

function dayKey(ts, tz) { return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(ts)); }
function clock(ts, tz) { return new Intl.DateTimeFormat('de-DE', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(new Date(ts)); }

/** Summen je Person (Minuten), sortiert nach Name. */
function totalsByPerson(shifts) {
  const m = new Map();
  for (const s of shifts) {
    const k = (s.participantId ? 'p' + s.participantId : 'n' + s.name.toLowerCase());
    const cur = m.get(k) || { name: s.name, group: s.group, minutes: 0, count: 0, open: false };
    cur.minutes += s.minutes; cur.count += 1; cur.open = cur.open || s.open;
    m.set(k, cur);
  }
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/** Kleine Tabelle mit festen Spalten. cols: [{ label, width, align }] */
function table(doc, cols, rows, { boldLast } = {}) {
  const left = doc.page.margins.left;
  const drawHead = () => {
    let x = left;
    doc.font('medium').fontSize(9).fillColor(C.muted);
    const y = doc.y;
    for (const c of cols) { doc.text(c.label.toUpperCase(), x, y, { width: c.width - 6, align: c.align || 'left', characterSpacing: 0.6 }); x += c.width; }
    doc.y = y + 16;
    doc.moveTo(left, doc.y - 3).lineTo(left + cols.reduce((a, c) => a + c.width, 0), doc.y - 3).lineWidth(0.5).strokeColor(C.line).stroke();
  };
  ensureSpace(doc, 40);
  drawHead();
  rows.forEach((r, ri) => {
    const bold = boldLast && ri === rows.length - 1;
    doc.font(bold ? 'medium' : 'light').fontSize(10);
    const h = Math.max(...r.map((v, i) => doc.heightOfString(String(v ?? ''), { width: cols[i].width - 6 }))) + 6;
    if (doc.y + h > doc.page.height - doc.page.margins.bottom) { doc.addPage(); drawHead(); }
    const y = doc.y;
    let x = left;
    r.forEach((v, i) => {
      doc.font(bold ? 'medium' : 'light').fontSize(10).fillColor(C.text).text(String(v ?? ''), x, y, { width: cols[i].width - 6, align: cols[i].align || 'left' });
      x += cols[i].width;
    });
    doc.y = y + h;
    doc.moveTo(left, doc.y - 2).lineTo(left + cols.reduce((a, c) => a + c.width, 0), doc.y - 2).lineWidth(0.3).strokeColor(C.line).stroke();
  });
  doc.x = left;
  doc.moveDown(0.8);
}

async function hoursPdf({ event, shifts, brand }) {
  const tz = event.timezone;
  const doc = createDoc(`Arbeitszeiten – ${event.name}`);
  header(doc, event, 'Arbeitszeiten', tz, brand);
  if (!shifts.length) empty(doc, 'Es wurden noch keine Schichten erfasst.');
  else {
    const totals = totalsByPerson(shifts);
    const sum = totals.reduce((a, t) => a + t.minutes, 0);
    sectionTitle(doc, 'Summe je Person', `${totals.length} Person${totals.length === 1 ? '' : 'en'} · ${fmtH(sum)} gesamt`);
    table(doc, [{ label: 'Name', width: 200 }, { label: 'Gruppe', width: 130 }, { label: 'Schichten', width: 70, align: 'right' }, { label: 'Stunden', width: 99, align: 'right' }],
      [...totals.map((t) => [t.name + (t.open ? ' (eingecheckt)' : ''), t.group, t.count, fmtH(t.minutes)]), ['Gesamt', '', totals.reduce((a, t) => a + t.count, 0), fmtH(sum)]], { boldLast: true });
    const byDay = new Map();
    for (const s of [...shifts].sort((a, b) => a.checkIn - b.checkIn)) {
      const k = dayKey(s.checkIn, tz);
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(s);
    }
    for (const [day, list] of byDay) {
      sectionTitle(doc, fmtDate(day), `${list.length} Schicht${list.length === 1 ? '' : 'en'}`);
      table(doc, [{ label: 'Name', width: 170 }, { label: 'Gruppe', width: 110 }, { label: 'Ein', width: 55 }, { label: 'Aus', width: 75 }, { label: 'Dauer', width: 89, align: 'right' }],
        list.map((s) => [s.name + (s.note ? `\n${s.note}` : ''), s.group, clock(s.checkIn, tz),
          s.checkOut ? clock(s.checkOut, tz) + (dayKey(s.checkOut, tz) !== day ? ' (+1)' : '') : 'offen', fmtH(s.minutes)]));
    }
    doc.font('light').fontSize(8.5).fillColor(C.muted).text('Erfasst per QR-Check-in am Event-Laptop. Manuell vom Administrator geänderte Einträge sind in der Excel-Liste gekennzeichnet. Offene Schichten sind bis zum Zeitpunkt des Exports gerechnet.', { width: doc.page.width - doc.page.margins.left - doc.page.margins.right });
  }
  footer(doc, `${event.name} – Arbeitszeiten`, brand);
  return toBuffer(doc);
}

const SEVERITY = ['Hinweis', 'Wichtig', 'Kritisch'];
const ANN_CAT = { important: 'Wichtig', program: 'Programm', organisation: 'Organisation', technical: 'Technik', info: 'Info' };

/** Event-Bericht: Kennzahlen, Ankündigungen, Vorfälle, Arbeitszeiten, Programm, Auf-/Abbau. */
async function reportPdf({ event, stats, announcements, incidents, shifts, schedule, crew, changes, brand }) {
  const tz = event.timezone;
  const doc = createDoc(`Event-Bericht – ${event.name}`);
  header(doc, event, 'Event-Bericht', tz, brand);
  const w = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  if (event.days.length) {
    const first = event.days[0].date;
    const last = event.days[event.days.length - 1].date;
    doc.font('light').fontSize(11).fillColor(C.text).text(first === last ? fmtDate(first) : `${fmtDate(first)} bis ${fmtDate(last)}`);
    doc.moveDown(0.8);
  }

  // Kennzahlen als Kacheln
  const totals = totalsByPerson(shifts);
  const hours = totals.reduce((a, t) => a + t.minutes, 0);
  const tiles = [
    ['Teilnehmer', stats.participantsTotal],
    ['Nachrichten', stats.messages],
    ['Ankündigungen', announcements.length],
    ['Vorfälle', incidents.length],
    ['Programmpunkte', schedule.length],
    ['Arbeitsstunden', fmtH(hours)],
  ];
  const tw = (w - 20) / 3;
  const top = doc.y;
  tiles.forEach(([label, val], i) => {
    const x = doc.page.margins.left + (i % 3) * (tw + 10);
    const y = top + Math.floor(i / 3) * 62;
    doc.rect(x, y, tw, 54).fill(C.soft);
    doc.font('light').fontSize(8.5).fillColor(C.muted).text(label.toUpperCase(), x + 12, y + 10, { width: tw - 24, characterSpacing: 0.8 });
    doc.font('regular').fontSize(18).fillColor(C.text).text(String(val), x + 12, y + 24, { width: tw - 24 });
  });
  doc.x = doc.page.margins.left;
  doc.y = top + 2 * 62 + 10;

  if (stats.byGroup && stats.byGroup.length) {
    sectionTitle(doc, 'Teilnehmer nach Gruppe');
    table(doc, [{ label: 'Gruppe', width: 300 }, { label: 'Angemeldet', width: 99, align: 'right' }, { label: 'Nachrichten', width: 100, align: 'right' }],
      stats.byGroup.map((g) => [g.group, g.participants, g.messages]));
  }

  sectionTitle(doc, 'Vorfälle', incidents.length ? `${incidents.length} erfasst` : null);
  if (!incidents.length) empty(doc, 'Keine Vorfälle erfasst.');
  for (const it of [...incidents].sort((a, b) => a.ts - b.ts)) {
    const when = new Intl.DateTimeFormat('de-DE', { timeZone: tz, day: '2-digit', month: '2-digit' }).format(new Date(it.ts));
    row(doc, [clock(it.ts, tz), when], [
      { text: it.title, font: 'regular', size: 11.5, gap: 2 },
      { text: [SEVERITY[it.severity] || SEVERITY[0], it.location && `Ort: ${it.location}`].filter(Boolean).join('   ·   '), size: 9, color: it.severity >= 2 ? '#b91c1c' : (it.severity === 1 ? '#b45309' : C.muted), gap: 2 },
      { text: it.body, size: 10, color: '#3a3a3e' },
    ]);
  }
  doc.moveDown(0.6);

  sectionTitle(doc, 'Ankündigungen', announcements.length ? `${announcements.length} veröffentlicht` : null);
  if (!announcements.length) empty(doc, 'Keine Ankündigungen veröffentlicht.');
  for (const a of [...announcements].sort((x, y) => (x.publishedAt || 0) - (y.publishedAt || 0))) {
    const ts = a.publishedAt || a.createdAt;
    row(doc, [clock(ts, tz), new Intl.DateTimeFormat('de-DE', { timeZone: tz, day: '2-digit', month: '2-digit' }).format(new Date(ts))], [
      { text: a.title, font: 'regular', size: 11.5, gap: 2 },
      { text: ANN_CAT[a.category] || a.category, size: 9, color: C.muted, gap: 2 },
      { text: a.body, size: 10, color: '#3a3a3e' },
    ]);
  }
  doc.moveDown(0.6);

  if (changes && changes.length) {
    sectionTitle(doc, 'Änderungen im Ablauf', 'Verschiebungen und deaktivierte Programmpunkte laut Protokoll');
    table(doc, [{ label: 'Zeit', width: 90 }, { label: 'Änderung', width: 409 }],
      changes.map((c) => [new Intl.DateTimeFormat('de-DE', { timeZone: tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(c.ts)), c.text]));
  }

  sectionTitle(doc, 'Arbeitszeiten', totals.length ? `${totals.length} Personen · ${fmtH(hours)}` : null);
  if (!totals.length) empty(doc, 'Keine Schichten erfasst.');
  else table(doc, [{ label: 'Name', width: 220 }, { label: 'Gruppe', width: 140 }, { label: 'Schichten', width: 60, align: 'right' }, { label: 'Stunden', width: 79, align: 'right' }],
    [...totals.map((t) => [t.name, t.group, t.count, fmtH(t.minutes)]), ['Gesamt', '', totals.reduce((a, t) => a + t.count, 0), fmtH(hours)]], { boldLast: true });

  const setup = crew.filter((t) => t.phase === 'setup');
  const teardown = crew.filter((t) => t.phase === 'teardown');
  if (crew.length) {
    sectionTitle(doc, 'Auf- und Abbau');
    const staffed = (l) => l.filter((t) => !t.needed || t.assignees.length >= t.needed).length;
    table(doc, [{ label: 'Phase', width: 200 }, { label: 'Aufgaben', width: 100, align: 'right' }, { label: 'Voll besetzt', width: 100, align: 'right' }, { label: 'Personen', width: 99, align: 'right' }],
      [['Aufbau', setup.length, staffed(setup), setup.reduce((a, t) => a + t.assignees.length, 0)], ['Abbau', teardown.length, staffed(teardown), teardown.reduce((a, t) => a + t.assignees.length, 0)]]);
  }

  if (schedule.length) {
    sectionTitle(doc, 'Programm');
    for (const [i, d] of event.days.entries()) {
      const items = schedule.filter((s) => s.day === i + 1);
      if (!items.length) continue;
      doc.font('regular').fontSize(11).fillColor(C.text).text(`${d.label} · ${fmtDate(d.date)}`);
      doc.moveDown(0.3);
      table(doc, [{ label: 'Zeit', width: 90 }, { label: 'Programmpunkt', width: 250 }, { label: 'Ort', width: 159 }],
        items.map((s) => [`${s.start}–${s.end}`, s.title, s.location]));
    }
  }
  footer(doc, `${event.name} – Event-Bericht`, brand);
  return toBuffer(doc);
}

module.exports = { schedulePdf, crewPdf, hoursPdf, reportPdf, totalsByPerson, PHASE_LABEL };
