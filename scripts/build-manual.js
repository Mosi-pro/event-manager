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
  const browser = await chromium.launch();
  try {
    const pg = await browser.newPage();
    await pg.goto('file://' + path.join(root, 'docs', 'handbuch', 'handbuch.html'));
    await pg.waitForLoadState('networkidle');
    await pg.evaluate(() => document.fonts.ready);
    const out = path.join(root, 'docs', 'Handbuch.pdf');
    await pg.pdf({
      path: out, format: 'A4', printBackground: true, preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: '<div style="width:100%;font:8px sans-serif;color:#888;padding:0 16mm;display:flex;justify-content:space-between"><span>Event Manager – Handbuch</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>',
      margin: { top: '14mm', bottom: '16mm', left: '0', right: '0' },
    });
    console.log('Handbuch: ' + out + ` (${Math.round(fs.statSync(out).size / 1024)} KB)`);
  } finally { await browser.close(); }
}

(async () => {
  fs.mkdirSync(imgDir, { recursive: true });
  if (!process.argv.includes('--no-shots')) await shots();
  await pdf();
})().catch((e) => { console.error(e); process.exit(1); });
