'use strict';
/**
 * Nimmt echte Server-Antworten (mit Demodaten) als Vorlage für die Website-Demo auf.
 *   node web/demo/record-fixtures.js
 * Ergebnis: web/demo/fixtures.json (wird vom simulierten Server im Browser genutzt).
 */
process.env.EM_QUIET = '1';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventServer } = require('../../server');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'em-fixtures-'));
  const srv = new EventServer({ dataDir: dir, publicDir: path.join(__dirname, '..', 'dist') });
  await srv.init();
  await srv.start(3983);
  srv.setupAdmin('fixtures-1234');
  const B = 'http://127.0.0.1:3983';
  const j = async (p, o = {}) => {
    const r = await fetch(B + p, { method: o.method || 'GET', headers: { 'content-type': 'application/json', ...(o.token ? { authorization: 'Bearer ' + o.token } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
    return r.json();
  };
  const { token } = await j('/api/admin/login', { method: 'POST', body: { code: 'fixtures-1234' } });
  await j('/api/admin/demo/load', { method: 'POST', token });
  const p = await j('/api/join', { method: 'POST', body: { name: 'Mia Becker', code: 'TECHNIK', deviceId: 'fixture-mia' } });
  const out = { recordedAt: Date.now() };
  for (const e of ['/api/state', '/api/tls', '/api/info', '/api/branding']) out[e] = await j(e, { token: p.token });
  for (const e of ['/api/admin/overview', '/api/admin/announcements', '/api/admin/messages?limit=100', '/api/admin/shifts', '/api/admin/shifts/station',
    '/api/admin/settings', '/api/admin/codes', '/api/admin/participants', '/api/admin/crew', '/api/admin/contacts', '/api/admin/incidents', '/api/admin/qr',
    '/api/admin/logs', '/api/admin/backups', '/api/admin/templates']) out[e] = await j(e, { token });
  await srv.shutdown();
  fs.rmSync(dir, { recursive: true, force: true });
  // Lokale Pfade entfernen
  const txt = JSON.stringify(out).split(dir).join('C:/EventManager/EventManager_Data');
  fs.writeFileSync(path.join(__dirname, 'fixtures.json'), txt);
  console.log('fixtures.json', Math.round(txt.length / 1024) + ' KB');
})().catch((e) => { console.error(e); process.exit(1); });
