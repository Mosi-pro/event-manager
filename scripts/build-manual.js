'use strict';
/**
 * Erzeugt das Kundenhandbuch docs/Handbuch.pdf.
 *  1. startet einen temporären Server mit Demodaten
 *  2. nimmt Bildschirmfotos von Admin-Bereich und Handy-Ansicht auf (docs/handbuch/img)
 *  3. druckt docs/handbuch/handbuch.html mit Chromium als PDF
 *
 *   npm run build:web && node scripts/build-manual.js [--no-shots]
 *
 * Benötigt Playwright mit Chromium (nur auf dem Entwicklungsrechner).
 * Die beiden Desktop-Fotos (desktop-*.jpg) werden nicht automatisch erzeugt.
 */
process.env.EM_QUIET = '1';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium, devices } = require('playwright');
const { EventServer } = require('../server');

const root = path.join(__dirname, '..');
const imgDir = path.join(root, 'docs', 'handbuch', 'img');
const ADMIN = 'handbuch-1234';
// Bildschirmfotos neutralisieren: Beispieladresse statt der Adresse des Build-Rechners
const tidy = () => {
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = w.nextNode())) n.nodeValue = n.nodeValue.replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?=:3977)/g, '192.168.1.20').replace(/:3977\b/g, ':3000').replace(/event-manager\.local:3000/g, 'event-manager.local:3000');
  document.querySelectorAll('.activity-item, li, .list-item').forEach((e) => { if (/Demo-Modus|Demodaten/.test(e.textContent) && e.children.length < 8) e.remove(); });
};

async function shots() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'em-manual-'));
  const srv = new EventServer({ dataDir: dir, publicDir: path.join(root, 'web', 'dist') });
  await srv.init();
  await srv.start(3977);
  srv.setupAdmin(ADMIN);
  const B = 'http://127.0.0.1:3977';
  const j = async (p, o = {}) => {
    const r = await fetch(B + p, { method: o.method || 'GET', headers: { 'content-type': 'application/json', ...(o.token ? { authorization: 'Bearer ' + o.token } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
    return r.json();
  };
  const { token } = await j('/api/admin/login', { method: 'POST', body: { code: ADMIN } });
  await j('/api/admin/demo/load', { method: 'POST', token });
  // Demo-Banner für die Fotos ausblenden (Kunden sehen sonst „Demo-Modus aktiv“)
  srv.repo.setSetting('demo_active', '');
  const station = await j('/api/admin/shifts/station', { token });

  const browser = await chromium.launch();
  const save = (name) => path.join(imgDir, name + '.jpg');
  const shotOpts = { type: 'jpeg', quality: 86 };
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 1.5 });
    const pg = await ctx.newPage();
    await pg.goto(B + '/admin');
    await pg.evaluate((t) => localStorage.setItem('em_admin_token', t), token);
    const admin = async (section, name, { full = false, prep } = {}) => {
      await pg.goto(B + '/admin/' + section);
      await pg.waitForTimeout(900);
      if (prep) await prep();
      await pg.evaluate(tidy);
      await pg.screenshot({ path: save(name), fullPage: full, ...shotOpts });
    };
    await admin('', 'admin-overview');
    await admin('codes', 'admin-codes');
    await admin('schedule', 'admin-schedule');
    await admin('schedule', 'admin-import', { prep: async () => { await pg.click('text=Import (Excel)'); await pg.waitForTimeout(400); } });
    await admin('announcements', 'admin-announcements');
    await admin('messages', 'admin-messages');
    await admin('crew', 'admin-crew');
    await admin('shifts', 'admin-shifts');
    await admin('shifts', 'admin-station', { prep: async () => { await pg.click('text=Check-in-Station öffnen'); await pg.waitForTimeout(700); } });
    await admin('reports', 'admin-reports');
    await admin('participants', 'admin-participants');
    await pg.goto(B + '/admin/settings');
    await pg.waitForTimeout(1000);
    const card = (title) => pg.locator('.card', { has: pg.locator('.h2', { hasText: new RegExp('^' + title + '$') }) }).first();
    for (const [t, n] of [['Branding', 'set-branding'], ['Lizenz', 'set-license'], ['Demo-Modus', 'set-demo'], ['Vorlagen', 'set-templates'], ['Datenbank & Sicherungen', 'set-backup'], ['Veranstaltung', 'set-event']]) {
      await card(t).screenshot({ path: save(n), ...shotOpts });
    }

    const phone = await browser.newContext({ ...devices['iPhone 13'] });
    const pp = await phone.newPage();
    await pp.goto(B + '/');
    await pp.waitForTimeout(800);
    await pp.screenshot({ path: save('phone-login'), ...shotOpts });
    const p = await j('/api/join', { method: 'POST', body: { name: 'Mia Becker', code: 'TECHNIK', deviceId: 'handbuch-mia' } });
    await pp.evaluate((t) => localStorage.setItem('em_token', t), p.token);
    for (const [route, name] of [['/', 'phone-home'], ['/zeitplan', 'phone-schedule'], ['/chat', 'phone-chat'], ['/aufbau-abbau', 'phone-crew'], ['/benachrichtigungen', 'phone-notify']]) {
      await pp.goto(B + route);
      await pp.waitForTimeout(1100);
      await pp.evaluate(tidy);
      await pp.screenshot({ path: save(name), ...shotOpts });
    }
    await pp.goto(station.url.replace(/^https?:\/\/[^/]+/, B));
    await pp.waitForTimeout(1100);
    await pp.screenshot({ path: save('phone-checkin'), ...shotOpts });
    await pp.goto(B + '/');
    await pp.waitForTimeout(1000);
    await pp.locator('.shift-card').screenshot({ path: save('phone-shiftcard'), ...shotOpts });
  } finally {
    await browser.close();
    await srv.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function pdf() {
  const { PDFDocument, PDFName, PDFDict, PDFArray, PDFRef, StandardFonts, rgb } = require('pdf-lib');
  const browser = await chromium.launch();
  try {
    const pg = await browser.newPage();
    await pg.goto('file://' + path.join(root, 'docs', 'handbuch', 'handbuch.html'));
    await pg.waitForLoadState('networkidle');
    await pg.evaluate(() => document.fonts.ready);
    const render = () => pg.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true, outline: true, tagged: true });

    // Lesezeichen (aus den Überschriften) → Seitenzahl je Überschrift
    const headings = (doc) => {
      const pageIdx = new Map(doc.getPages().map((p, i) => [p.ref.toString(), i]));
      const out = {};
      const outlines = doc.catalog.lookup(PDFName.of('Outlines'), PDFDict);
      const walk = (ref) => {
        while (ref) {
          const it = doc.context.lookup(ref, PDFDict);
          const title = it.lookup(PDFName.of('Title')).decodeText().replace(/\s+/g, ' ').trim();
          let dest = it.lookup(PDFName.of('Dest'));
          if (!dest) { const a = it.lookup(PDFName.of('A')); if (a) dest = a.lookup(PDFName.of('D')); }
          if (dest instanceof PDFArray) { const pr = dest.get(0); if (pr instanceof PDFRef && pageIdx.has(pr.toString())) out[title] = pageIdx.get(pr.toString()) + 1; }
          const first = it.get(PDFName.of('First')); if (first) walk(first);
          ref = it.get(PDFName.of('Next'));
        }
      };
      if (outlines) walk(outlines.get(PDFName.of('First')));
      return out;
    };
    const norm = (t) => t.replace(/\s+/g, ' ').trim();

    let buf = await render();
    let prev = '';
    for (let pass = 0; pass < 4; pass++) {
      const doc = await PDFDocument.load(buf);
      const h = headings(doc);
      const map = {};
      for (const [k, v] of Object.entries(h)) map[norm(k)] = v;
      const keys = await pg.evaluate(() => Array.from(document.querySelectorAll('[data-toc]')).map((e) => e.getAttribute('data-toc')));
      const pages = {};
      for (const k of keys) { const kk = norm(k); const hit = Object.keys(map).find((t) => t === kk || t.replace(/^(\S+)\s/, '$1') === kk.replace(/^(\S+)\s/, '$1') || t.replace(/\s/g, '') === kk.replace(/\s/g, '')); if (hit) pages[k] = map[hit]; }
      const sig = JSON.stringify(pages);
      if (sig === prev) break;
      prev = sig;
      await pg.evaluate((m) => window.setPages(m), pages);
      buf = await render();
    }

    // Kopf- und Fußzeilen (nicht auf Titel- und Rückseite)
    const doc = await PDFDocument.load(buf);
    const h = headings(doc);
    const chapters = await pg.evaluate(() => window.chapterList());
    const sq = (x) => x.replace(/\s/g, '');
    const starts = chapters.map((t) => { const k = Object.keys(h).find((x) => sq(x) === sq(t)); return k ? [h[k], t.replace(/\s+/g, ' ').trim().replace(/^Anhang (\S) /, 'Anhang $1  ·  ').replace(/^(\d+) /, '$1  ·  ')] : null; }).filter(Boolean).sort((a, b) => a[0] - b[0]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const pages = doc.getPages();
    const total = pages.length;
    const grey = rgb(0.42, 0.42, 0.44); const ink = rgb(0.11, 0.11, 0.12); const line = rgb(0.75, 0.75, 0.78);
    const mm = (v) => v * 72 / 25.4;
    pages.forEach((p, i) => {
      const n = i + 1;
      if (n === 1 || n === total) return;
      const { width, height } = p.getSize();
      const L = mm(24); const R = width - mm(20);
      let chap = '';
      for (const [pn, t] of starts) if (pn <= n) chap = t;
      const top = height - mm(14);
      p.drawText('Event Manager 1.0', { x: L, y: top, size: 7.5, font: bold, color: ink });
      p.drawText('Bedienungsanleitung', { x: L + bold.widthOfTextAtSize('Event Manager 1.0', 7.5) + 6, y: top, size: 7.5, font, color: grey });
      if (chap) p.drawText(chap, { x: R - font.widthOfTextAtSize(chap, 7.5), y: top, size: 7.5, font, color: grey });
      p.drawLine({ start: { x: L, y: top - 5 }, end: { x: R, y: top - 5 }, thickness: 0.4, color: line });
      const bot = mm(11);
      p.drawLine({ start: { x: L, y: bot + 10 }, end: { x: R, y: bot + 10 }, thickness: 0.4, color: line });
      p.drawText('EM-BA-DE-100  ·  Ausgabe 01/2027  ·  © MOSI Media', { x: L, y: bot, size: 7, font, color: grey });
      const pt = `${n} / ${total}`;
      p.drawText(pt, { x: R - bold.widthOfTextAtSize(pt, 7.5), y: bot, size: 7.5, font: bold, color: ink });
    });
    doc.setTitle('Event Manager 1.0 – Bedienungsanleitung');
    doc.setAuthor('MOSI Media'); doc.setSubject('Bedienungsanleitung'); doc.setLanguage('de-DE'); doc.setCreator('MOSI Media'); doc.setProducer('MOSI Media');
    const out = path.join(root, 'docs', 'Handbuch.pdf');
    fs.writeFileSync(out, await doc.save());
    console.log('Handbuch: ' + out + ` (${total} Seiten, ${Math.round(fs.statSync(out).size / 1024)} KB)`);
  } finally { await browser.close(); }
}

(async () => {
  fs.mkdirSync(imgDir, { recursive: true });
  if (!process.argv.includes('--no-shots')) await shots();
  await pdf();
})().catch((e) => { console.error(e); process.exit(1); });
