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

function header(doc, event, docTitle, tz) {
  const w = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  doc.font('light').fontSize(11).fillColor(C.muted).text(docTitle.toUpperCase(), { characterSpacing: 1.5 });
  doc.moveDown(0.2);
  doc.font('light').fontSize(28).fillColor(C.text).text(event.name, { width: w });
  if (event.subtitle) doc.font('light').fontSize(12).fillColor(C.muted).text(event.subtitle, { width: w });
  const stand = new Intl.DateTimeFormat('de-DE', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' }).format(new Date());
  doc.font('light').fontSize(9).fillColor(C.muted).text(`Stand: ${stand} Uhr (${tz})`);
  doc.moveDown(0.6);
  const y = doc.y;
  doc.moveTo(doc.page.margins.left, y).lineTo(doc.page.margins.left + 60, y).lineWidth(2).strokeColor(C.accent).stroke();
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

function footer(doc, label) {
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
async function schedulePdf({ event, schedule, day }) {
  const doc = createDoc(`Zeitplan – ${event.name}`);
  header(doc, event, 'Zeitplan', event.timezone);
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
  footer(doc, `${event.name} – Zeitplan`);
  return toBuffer(doc);
}

/** Auf-/Abbau-PDF. phase = 'setup' | 'teardown' | null (beides). */
async function crewPdf({ event, tasks, phase }) {
  const title = phase ? `${PHASE_LABEL[phase]}plan` : 'Auf- und Abbauplan';
  const doc = createDoc(`${title} – ${event.name}`);
  header(doc, event, title, event.timezone);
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
  footer(doc, `${event.name} – ${title}`);
  return toBuffer(doc);
}

module.exports = { schedulePdf, crewPdf, PHASE_LABEL };
