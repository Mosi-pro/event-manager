'use strict';
/**
 * Tests für Check-in/Arbeitszeiten, Vorfälle/Bericht, Branding, Lizenz,
 * Demo-Modus, Vorlagen und Zeitplan-Import.
 */
process.env.EM_QUIET = '1';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { io } = require('socket.io-client');
const { EventServer } = require('../server');
const { signLicense, verifyLicense } = require('../server/license');
const { writeXlsx, readXlsx, parseCsv } = require('../server/xlsx');

const ADMIN_CODE = 'feature-admin-1';
const keys = crypto.generateKeyPairSync('ed25519');
const PUB = keys.publicKey.export({ type: 'spki', format: 'pem' });
const PRIV = keys.privateKey.export({ type: 'pkcs8', format: 'pem' });
let dir;
let srv;
let base;
let adminToken;

async function http(p, { method = 'GET', body, token, raw } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (raw) headers['content-type'] = 'application/octet-stream';
  const res = await fetch(base + p, { method, headers, body: raw || (body !== undefined ? JSON.stringify(body) : undefined) });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, data, headers: res.headers };
}
const admin = (p, method = 'GET', body) => http('/api/admin' + p, { method, body, token: adminToken });
const join = async (name, code, deviceId) => {
  const r = await http('/api/join', { method: 'POST', body: { name, code, deviceId } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
};

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'em-feat-'));
  srv = new EventServer({ dataDir: dir, publicDir: path.join(__dirname, '..', 'web', 'dist'), limits: { joinPerMinute: 1000, trialMaxParticipants: 3 }, licensePublicKey: PUB });
  await srv.init();
  await srv.start(3912);
  base = `http://127.0.0.1:${srv.config.port}`;
  srv.setupAdmin(ADMIN_CODE);
  adminToken = (await http('/api/admin/login', { method: 'POST', body: { code: ADMIN_CODE } })).data.token;
});

after(async () => {
  if (srv) await srv.shutdown();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Lizenz: Testversion begrenzt Teilnehmer, gültiger Schlüssel hebt die Grenze auf, gefälschter wird abgelehnt', async () => {
  let lic = (await admin('/license')).data;
  assert.equal(lic.license.trial, true);
  assert.equal(lic.license.maxParticipants, 3);
  await join('A1', 'TECHNIK', 'lic-a1');
  await join('A2', 'TECHNIK', 'lic-a2');
  await join('A3', 'TECHNIK', 'lic-a3');
  // Gleiches Gerät darf sich erneut anmelden, ein neues nicht
  await join('A3 neu', 'TECHNIK', 'lic-a3');
  const blocked = await http('/api/join', { method: 'POST', body: { name: 'A4', code: 'TECHNIK', deviceId: 'lic-a4' } });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.reason, 'license_limit');

  // Fremd signierter Schlüssel
  const other = crypto.generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
  const fake = signLicense({ id: 'X1', licensee: 'Fälscher' }, other);
  assert.equal((await admin('/license', 'POST', { key: fake })).status, 400);
  // Manipulierter Schlüssel
  const good = signLicense({ id: 'K1', licensee: 'Kunde GmbH', edition: 'Pro', issued: '2026-01-01' }, PRIV);
  const parts = good.split('.');
  const tampered = [parts[0], Buffer.from(JSON.stringify({ id: 'K1', licensee: 'Anderer' })).toString('base64url'), parts[2]].join('.');
  assert.equal((await admin('/license', 'POST', { key: tampered })).status, 400);
  // Abgelaufen
  const expired = signLicense({ id: 'K2', licensee: 'Alt', expires: '2020-01-01' }, PRIV);
  const ex = await admin('/license', 'POST', { key: expired });
  assert.equal(ex.status, 400);
  assert.match(ex.data.error, /abgelaufen/);

  lic = (await admin('/license', 'POST', { key: `  ${good.slice(0, 40)}\n${good.slice(40)} ` })).data;
  assert.equal(lic.license.licensed, true);
  assert.equal(lic.license.licensee, 'Kunde GmbH');
  assert.equal(lic.license.maxParticipants, null);
  await join('A4', 'TECHNIK', 'lic-a4');
  // Lizenz liegt im config-Ordner, nicht in der Datenbank
  assert.ok(fs.readFileSync(path.join(srv.paths.config, 'license.key'), 'utf8').startsWith('EM1.'));
  assert.equal(verifyLicense(good, { publicKeyPem: PUB }).valid, true);
  // Status für Admin enthält die Lizenz, nicht aber den Schlüssel
  assert.equal(srv.status().license.licensee, 'Kunde GmbH');
  assert.ok(!JSON.stringify(srv.status()).includes(good));
});

test('Check-in per QR: Stationsschlüssel nötig, Ein-/Auschecken, Gruppen ohne Zeiterfassung, Admin-Korrektur', async () => {
  const st = (await admin('/shifts/station')).data;
  const key = new URL(st.url).searchParams.get('k');
  assert.ok(key && key.length >= 16);
  assert.match(st.dataUrl, /^data:image\/png;base64,/);

  const p = await join('Mia Becker', 'TECHNIK', 'shift-mia');
  const s = io(base, { auth: { token: p.token }, transports: ['websocket'], forceNew: true, reconnection: false });
  await new Promise((r) => s.once('connect', r));
  try {
    assert.equal(p.me.canCheckin, true);
    const wrong = await http('/api/shift/checkin', { method: 'POST', token: p.token, body: { key: 'falsch' } });
    assert.equal(wrong.status, 403);
    assert.equal(wrong.data.reason, 'bad_station');

    const changed = new Promise((r) => s.once('shift:changed', r));
    const ci = await http('/api/shift/checkin', { method: 'POST', token: p.token, body: { key } });
    assert.equal(ci.status, 200, JSON.stringify(ci.data));
    assert.equal(ci.data.action, 'checkin');
    assert.ok(ci.data.open);
    assert.ok((await changed).shift);
    // Doppelt gescannt innerhalb einer Minute: kein sofortiges Auschecken
    const again = await http('/api/shift/checkin', { method: 'POST', token: p.token, body: { key } });
    assert.equal(again.data.action, 'none');
    assert.equal(srv.status().counts.checkedIn, 1);

    const co = await http('/api/shift/checkout', { method: 'POST', token: p.token });
    assert.equal(co.data.action, 'checkout');
    assert.equal(co.data.open, null);
    assert.equal((await http('/api/shift/checkout', { method: 'POST', token: p.token })).status, 409);
  } finally { s.close(); }

  // Gäste haben standardmäßig keine Zeiterfassung
  const g = await join('Gast Gustav', 'GAST', 'shift-gast');
  assert.equal(g.me.canCheckin, false);
  assert.equal((await http('/api/shift/checkin', { method: 'POST', token: g.token, body: { key } })).status, 403);

  // Neuer QR-Code macht den alten ungültig
  await admin('/shifts/station/rotate', 'POST');
  assert.equal((await http('/api/shift/checkin', { method: 'POST', token: p.token, body: { key } })).status, 403);

  // Admin: manuell erfassen, korrigieren, validieren
  const tz = srv.repo.getEvent().timezone;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(Date.now() - 86400000));
  const man = await admin('/shifts', 'POST', { name: 'Externe Firma', group: 'Dienstleister', checkIn: `${day}T08:00`, checkOut: `${day}T16:30`, note: 'Bühnenbau' });
  assert.equal(man.status, 200, JSON.stringify(man.data));
  assert.equal(man.data.shift.minutes, 510);
  assert.equal(man.data.shift.source, 'admin');
  assert.equal((await admin('/shifts', 'POST', { name: 'X', checkIn: `${day}T10:00`, checkOut: `${day}T09:00` })).status, 400);
  assert.equal((await admin('/shifts', 'POST', { name: 'X', checkIn: `${day}T00:00`, checkOut: `${day}T23:00`.replace(day, new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(Date.now() + 86400000))) })).status, 400);
  const ed = await admin(`/shifts/${man.data.shift.id}`, 'PUT', { checkOut: `${day}T17:00` });
  assert.equal(ed.data.shift.minutes, 540);

  const list = (await admin('/shifts')).data;
  assert.ok(list.shifts.length >= 2);
  const ext = list.totals.find((t) => t.name === 'Externe Firma');
  assert.equal(ext.minutes, 540);

  // Excel, CSV, PDF
  const x = await admin('/export/arbeitszeiten.xlsx');
  assert.equal(x.status, 200);
  const rows = readXlsx(x.data);
  assert.deepEqual(rows[0], ['Name', 'Gruppe', 'Schichten', 'Stunden', 'Hinweis']);
  assert.ok(rows.some((r) => r[0] === 'Externe Firma' && r[3] === 9));
  const csv = await admin('/export/arbeitszeiten.csv');
  assert.match(csv.data.toString('utf8'), /Externe Firma.*9,00/);
  const pdf = await admin('/pdf/arbeitszeiten');
  assert.equal(pdf.data.subarray(0, 5).toString(), '%PDF-');

  // Alle auschecken
  const p2 = await join('Tom', 'HELFER', 'shift-tom');
  await admin('/shifts', 'POST', { participantId: p2.me.id });
  assert.equal((await admin('/shifts', 'POST', { participantId: p2.me.id })).status, 409);
  const all = await admin('/shifts/checkout-all', 'POST');
  assert.equal(all.data.count, 1);
  assert.equal(srv.status().counts.checkedIn, 0);
  assert.equal((await admin(`/shifts/${man.data.shift.id}`, 'DELETE')).status, 200);
  assert.equal((await admin(`/shifts/${man.data.shift.id}`, 'DELETE')).status, 404);
  assert.equal((await http('/api/admin/shifts')).status, 401);
});

test('Vorfälle und Event-Bericht als PDF', async () => {
  const a = await admin('/incidents', 'POST', { title: 'Stromausfall Bühne 2', body: 'Sicherung ausgelöst', severity: 1, location: 'Bühne 2' });
  assert.equal(a.status, 200);
  assert.equal((await admin('/incidents', 'POST', { title: '' })).status, 400);
  assert.equal((await admin('/incidents', 'POST', { title: 'x', severity: 7 })).status, 400);
  const u = await admin(`/incidents/${a.data.incident.id}`, 'PUT', { severity: 2 });
  assert.equal(u.data.incident.severity, 2);
  assert.equal((await admin('/incidents')).data.incidents.length, 1);
  const r = await admin('/pdf/bericht');
  assert.equal(r.status, 200);
  assert.equal(r.data.subarray(0, 5).toString(), '%PDF-');
  assert.ok(r.data.length > 3000);
});

test('Branding: Farbe, Firmenname, Logo (nur PNG/JPEG), öffentlich lesbar, in PDFs', async () => {
  assert.equal((await admin('/settings/branding', 'PUT', { color: 'rot' })).status, 400);
  const ok = await admin('/settings/branding', 'PUT', { color: '#3366FF', company: 'Veranstalter GmbH' });
  assert.equal(ok.data.branding.color, '#3366ff');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const padded = Buffer.concat([png]);
  const up = await http('/api/admin/settings/branding/logo', { method: 'POST', token: adminToken, raw: padded });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  assert.match(up.data.branding.logo, /^data:image\/png;base64,/);
  const svg = await http('/api/admin/settings/branding/logo', { method: 'POST', token: adminToken, raw: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'.padEnd(80)) });
  assert.equal(svg.status, 400);
  const pubB = await http('/api/branding');
  assert.equal(pubB.data.color, '#3366ff');
  assert.equal(pubB.data.company, 'Veranstalter GmbH');
  const p = await join('Branding Test', 'TECHNIK', 'brand-1');
  const st = await http('/api/state', { token: p.token });
  assert.equal(st.data.branding.color, '#3366ff');
  const pdf = await http('/api/pdf/zeitplan', { token: p.token });
  assert.equal(pdf.status, 200);
});

test('Zeitplan-Import aus Excel und CSV mit Vorschau, Fehlern und Ersetzen', async () => {
  const ev = srv.repo.getEvent();
  const d2 = ev.days[1].date.split('-').reverse().join('.');
  const buf = writeXlsx([{
    name: 'Plan',
    columns: [{ header: 'Tag' }, { header: 'Beginn' }, { header: 'Ende' }, { header: 'Programmpunkt' }, { header: 'Bühne' }, { header: 'Notiz' }],
    rows: [[1, 14.5 / 24, 15 / 24, 'Soundcheck', 'Hauptbühne', 'Excel-Zeit als Zahl'], [d2, '20:00', '21:30', 'Headliner', 'Hauptbühne', ''], [9, '10:00', '11:00', 'Falscher Tag', '', ''], [1, '25:00', '', 'Kaputt', '', ''], [1, '18:00', '', 'Ohne Ende', '', '']],
  }]);
  const pre = await http('/api/admin/import/schedule', { method: 'POST', token: adminToken, raw: buf });
  assert.equal(pre.status, 200, JSON.stringify(pre.data));
  assert.equal(pre.data.committed, false);
  assert.equal(pre.data.items.length, 3);
  assert.equal(pre.data.errors.length, 2);
  assert.deepEqual(pre.data.items.map((i) => [i.day, i.start, i.end, i.title]), [[1, '14:30', '15:00', 'Soundcheck'], [2, '20:00', '21:30', 'Headliner'], [1, '18:00', '18:30', 'Ohne Ende']]);
  assert.equal(pre.data.items[0].location, 'Hauptbühne');
  assert.equal(pre.data.items[0].description, 'Excel-Zeit als Zahl');

  const before = (await admin('/schedule')).data.schedule.length;
  const com = await http('/api/admin/import/schedule?commit=1', { method: 'POST', token: adminToken, raw: buf });
  assert.equal(com.data.imported, 3);
  assert.equal((await admin('/schedule')).data.schedule.length, before + 3);

  const csv = Buffer.from('\uFEFFTag;Start;Ende;Titel;Ort\r\n1;09:00;10:00;"Frühstück; Crew";Catering\r\n', 'utf8');
  const rep = await http('/api/admin/import/schedule?commit=1&mode=replace', { method: 'POST', token: adminToken, raw: csv });
  assert.equal(rep.status, 200, JSON.stringify(rep.data));
  const sched = (await admin('/schedule')).data.schedule;
  assert.equal(sched.length, 1);
  assert.equal(sched[0].title, 'Frühstück; Crew');

  assert.equal((await http('/api/admin/import/schedule', { method: 'POST', token: adminToken, raw: Buffer.from('a;b\n1;2') })).status, 400);
  const xls = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(100)]);
  const old = await http('/api/admin/import/schedule', { method: 'POST', token: adminToken, raw: xls });
  assert.equal(old.status, 400);
  assert.match(old.data.error, /\.xls/);
  const tpl = await admin('/import/zeitplan-vorlage.xlsx');
  assert.equal(readXlsx(tpl.data)[0][0], 'Tag');
  assert.deepEqual(parseCsv('a,b\n"x ""y""",2'), [['a', 'b'], ['x "y"', '2']]);
});

test('Vorlagen: speichern, herunterladen, hochladen, auf neues Datum anwenden', async () => {
  await admin('/crew', 'POST', { phase: 'setup', date: srv.repo.getEvent().days[0].date, start: '08:00', end: '12:00', title: 'Rigging', needed: 3 });
  const saved = await admin('/templates', 'POST', { name: 'Stadtfest' });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const list = (await admin('/templates')).data.templates;
  assert.equal(list[0].name, 'Stadtfest');
  assert.equal(list[0].summary.crew, 1);
  const file = await admin(`/templates/${saved.data.id}/download`);
  assert.match(file.headers.get('content-disposition'), /attachment; filename="Vorlage-Stadtfest\.emvorlage\.json"/);
  const json = file.data;
  assert.equal(json.kind, 'eventmanager-template');

  // Hochladen mit manipulierten Feldern
  json.name = 'Stadtfest Kopie';
  json.codes.push({ code: 'PRESSE', label: 'Presse', canRead: true, canWrite: false });
  const up = await http('/api/admin/templates/upload', { method: 'POST', token: adminToken, raw: Buffer.from(JSON.stringify(json)) });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  assert.equal((await http('/api/admin/templates/upload', { method: 'POST', token: adminToken, raw: Buffer.from('{"kind":"x"}') })).status, 400);
  assert.equal((await http('/api/admin/templates/upload', { method: 'POST', token: adminToken, raw: Buffer.from(JSON.stringify({ ...json, schedule: [{ day: 99, start: '10:00', end: '11:00', title: 'x' }] })) })).status, 400);

  const p = await join('Vor Vorlage', 'TECHNIK', 'tpl-1');
  const ap = await admin(`/templates/${up.data.id}/apply`, 'POST', { startDate: '2027-07-10' });
  assert.equal(ap.status, 200, JSON.stringify(ap.data));
  assert.equal(ap.data.event.days[0].date, '2027-07-10');
  const crew = (await admin('/crew')).data.tasks;
  assert.equal(crew.length, 1);
  assert.equal(crew[0].date, '2027-07-10');
  assert.equal(crew[0].assignees.length, 0);
  assert.ok((await admin('/codes')).data.codes.some((c) => c.code === 'PRESSE'));
  assert.equal((await admin('/shifts')).data.shifts.length, 0);
  // Teilnehmer wurden abgemeldet, eine Sicherung wurde vorher angelegt
  assert.equal((await http('/api/me', { token: p.token })).status, 401);
  assert.ok(srv.backups.list().some((b) => b.kind === 'pre-template'));
  assert.equal((await admin(`/templates/${up.data.id}/apply`, 'POST', { startDate: 'morgen' })).status, 400);
  assert.equal((await admin(`/templates/${saved.data.id}`, 'DELETE')).status, 200);
});

test('Demo-Modus: laden, simulieren, beenden stellt den vorherigen Stand wieder her', async () => {
  await admin('/settings/event', 'PUT', { name: 'Echtes Event', subtitle: '', timezone: 'Europe/Berlin', days: [{ date: '2027-07-10', label: 'Tag 1' }] });
  const msgBefore = srv.repo.counts().messages;
  assert.equal((await admin('/demo/simulate', 'POST', { on: true })).status, 409);
  const d = await admin('/demo/load', 'POST');
  assert.equal(d.status, 200, JSON.stringify(d.data));
  assert.equal(d.data.active, true);
  assert.ok(srv.backups.list().some((b) => b.kind === 'pre-demo'));
  assert.equal(srv.repo.getEvent().name, 'Open Air 2026');
  const c = srv.repo.counts();
  assert.ok(c.schedule >= 5 && c.messages >= 5 && c.checkedIn >= 3);
  assert.ok((await admin('/incidents')).data.incidents.length >= 2);
  // Demo-Crew zählt nicht zur Lizenzgrenze und kann sich nicht anmelden
  assert.equal(srv.licenseUsage().active, 0);
  // Bericht mit Demodaten
  assert.equal((await admin('/pdf/bericht')).status, 200);

  const sim = await admin('/demo/simulate', 'POST', { on: true });
  assert.equal(sim.data.simulating, true);
  srv.demoSim.tick();
  srv.demoSim.tick();
  srv.demoSim.tick();
  assert.ok(srv.repo.counts().messages > c.messages);
  // Erneut laden überschreibt die ursprüngliche Sicherung nicht
  const first = d.data.backup;
  assert.equal((await admin('/demo/load', 'POST')).data.backup, first);

  const end = await admin('/demo/end', 'POST');
  assert.equal(end.data.active, false);
  assert.equal(end.data.simulating, false);
  assert.equal(srv.repo.getEvent().name, 'Echtes Event');
  assert.equal(srv.repo.counts().messages, msgBefore);
  // Admin-Sitzung bleibt gültig
  assert.equal((await admin('/demo')).status, 200);
});

test('Excel-Datei: Sonderzeichen, mehrere Blätter, Schutz vor ungültigen Dateien', () => {
  const b = writeXlsx([{ name: 'A/B?', columns: [{ header: 'x' }], rows: [['<b>&"\'äöü\u0001']] }, { name: 'Zwei', columns: [{ header: 'y' }], rows: [[1.5]] }]);
  assert.deepEqual(readXlsx(b), [['x'], ['<b>&"\'äöü']]);
  assert.throws(() => readXlsx(Buffer.from('PK\u0003\u0004 kaputt')));
});
