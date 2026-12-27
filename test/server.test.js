'use strict';
/**
 * Integrationstests gegen einen echten Server (HTTP + Socket.IO) in einem
 * temporären Datenverzeichnis. Ausführen: npm test
 */
process.env.EM_QUIET = '1';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { io } = require('socket.io-client');
const { EventServer } = require('../server');

const ADMIN_CODE = 'test-admin-123';
let dir;
let srv;
let base;
let adminToken;

async function boot(port) {
  srv = new EventServer({ dataDir: dir, publicDir: path.join(__dirname, '..', 'web', 'dist'), limits: { joinPerMinute: 1000, trialMaxParticipants: 1000 } });
  await srv.init();
  await srv.start(port);
  base = `http://127.0.0.1:${srv.config.port}`;
}

async function http(p, { method = 'GET', body, token, raw } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (raw) headers['content-type'] = 'application/octet-stream';
  const opts = { method, headers, body: raw || (body !== undefined ? JSON.stringify(body) : undefined) };
  // Node 20 (Electron) kann nach einem Server-Neustart eine bereits geschlossene
  // Keep-Alive-Verbindung wiederverwenden – mit neuer Verbindung wiederholen.
  let res;
  for (let attempt = 1; ; attempt++) {
    try { res = await fetch(base + p, opts); break; } catch (e) {
      if (attempt >= 3 || !(e.cause && e.cause.code === 'UND_ERR_SOCKET')) throw e;
      await sleep(50);
    }
  }
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  return { status: res.status, data, headers: res.headers };
}

const admin = (p, method = 'GET', body) => http('/api/admin' + p, { method, body, token: adminToken });

async function join(name, code, deviceId) {
  const r = await http('/api/join', { method: 'POST', body: { name, code, deviceId } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
}

function connect(token) {
  return new Promise((resolve, reject) => {
    const s = io(base, { auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true });
    s.once('connect', () => resolve(s));
    s.once('connect_error', (e) => { s.close(); reject(e); });
  });
}

const emit = (s, ev, data) => new Promise((resolve) => s.timeout(5000).emit(ev, data, (err, res) => resolve(err ? { ok: false, error: 'timeout' } : res)));
const waitFor = (s, ev, ms = 3000) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`Timeout: ${ev}`)), ms);
  s.once(ev, (d) => { clearTimeout(t); resolve(d); });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'em-test-'));
  await boot(3911);
  srv.setupAdmin(ADMIN_CODE);
  const r = await http('/api/admin/login', { method: 'POST', body: { code: ADMIN_CODE } });
  assert.equal(r.status, 200);
  adminToken = r.data.token;
});

after(async () => {
  if (srv) await srv.shutdown();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Server lauscht auf 0.0.0.0 und liefert die Web-App ohne externe Ressourcen', async () => {
  assert.equal(srv.httpServer.address().address, '0.0.0.0');
  const r = await http('/');
  assert.equal(r.status, 200);
  assert.ok(!/https?:\/\//i.test(r.data.replace(/<!--[\s\S]*?-->/g, '')), 'index.html darf keine externen URLs enthalten');
  const csp = r.headers.get('content-security-policy');
  assert.match(csp, /default-src 'self'/);
  // Alle referenzierten Assets lokal abrufbar
  for (const m of r.data.matchAll(/(?:src|href)="(\/[^"]+)"/g)) {
    const a = await fetch(base + m[1]);
    assert.equal(a.status, 200, m[1]);
  }
  // Gebündeltes JS/CSS enthält keine CDN- oder Google-Fonts-Adressen
  const assets = fs.readdirSync(path.join(__dirname, '..', 'web', 'dist', 'assets')).filter((f) => /\.(js|css)$/.test(f));
  for (const f of assets) {
    const txt = fs.readFileSync(path.join(__dirname, '..', 'web', 'dist', 'assets', f), 'utf8');
    assert.ok(!/fonts\.googleapis|fonts\.gstatic|cdn\.jsdelivr|unpkg\.com|cdnjs/i.test(txt), `externe Referenz in ${f}`);
  }
  // SPA-Routen
  assert.equal((await http('/admin')).status, 200);
  assert.equal((await http('/chat')).status, 200);
});

test('Anmeldung: gültiger Code wird angenommen, ungültiger abgelehnt', async () => {
  const ok = await join('Alice', 'technik', 'dev-alice');
  assert.equal(ok.me.group, 'Technik');
  assert.equal(ok.me.canWrite, true);
  const bad = await http('/api/join', { method: 'POST', body: { name: 'Mallory', code: 'FALSCH' } });
  assert.equal(bad.status, 401);
  const empty = await http('/api/join', { method: 'POST', body: { name: '', code: 'TECHNIK' } });
  assert.equal(empty.status, 400);
  const me = await http('/api/me', { token: ok.token });
  assert.equal(me.data.me.name, 'Alice');
  assert.equal((await http('/api/me', { token: 'quatsch' })).status, 401);
});

test('Admin-Code wird nur gehasht gespeichert, falscher Code abgelehnt', async () => {
  const stored = srv.repo.getSetting('admin_hash');
  assert.ok(stored.startsWith('scrypt$'));
  assert.ok(!stored.includes(ADMIN_CODE));
  const raw = fs.readFileSync(srv.dbFile);
  srv.db.saveNow();
  assert.ok(!raw.includes(Buffer.from(ADMIN_CODE)), 'Klartext-Admin-Code in der DB-Datei');
  assert.equal((await http('/api/admin/login', { method: 'POST', body: { code: 'falsch' } })).status, 401);
  assert.equal((await http('/api/admin/overview')).status, 401);
  assert.equal((await http('/api/admin/overview', { token: 'x' })).status, 401);
  assert.equal((await admin('/overview')).status, 200);
  // Ersteinrichtung nur einmal
  assert.equal((await http('/api/admin/setup', { method: 'POST', body: { code: 'nochmal123' } })).status, 409);
  assert.equal(srv.isLoopback('::ffff:127.0.0.1'), true);
  assert.equal(srv.isLoopback('192.168.1.20'), false);
});

test('Schreibrechte werden serverseitig geprüft (Socket und REST)', async () => {
  const gast = await join('Gustav', 'GAST', 'dev-gast');
  assert.equal(gast.me.canWrite, false);
  const s = await connect(gast.token);
  const r = await emit(s, 'chat:send', { body: 'darf ich?' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no_write');
  const rest = await http('/api/messages', { method: 'POST', token: gast.token, body: { body: 'REST?' } });
  assert.equal(rest.status, 403);
  // Lesen ist erlaubt
  assert.equal((await http('/api/messages', { token: gast.token })).status, 200);
  s.close();
});

test('Echtzeitnachrichten, Zeilenumbrüche und XSS-Schutz', async () => {
  const a = await join('Anna', 'TECHNIK', 'dev-anna');
  const b = await join('Ben', 'HELFER', 'dev-ben');
  const sa = await connect(a.token);
  const sb = await connect(b.token);
  const incoming = waitFor(sb, 'chat:new');
  const body = 'Zeile 1\nZeile 2 <script>alert(1)</script> <img src=x onerror=alert(1)>';
  const r = await emit(sa, 'chat:send', { body, clientId: 'c1' });
  assert.equal(r.ok, true);
  const m = await incoming;
  assert.equal(m.body, body, 'Text wird unverändert als Text gespeichert (Escaping im Frontend durch React)');
  assert.equal(m.name, 'Anna');
  assert.equal(m.group, 'Technik');
  // Steuerzeichen werden entfernt, leere Nachrichten abgelehnt
  const ctrl = await emit(sa, 'chat:send', { body: 'a\u0000b‮c' });
  assert.equal(ctrl.message.body, 'abc');
  assert.equal((await emit(sa, 'chat:send', { body: '   \n ' })).ok, false);
  assert.equal((await emit(sa, 'chat:send', { body: 'x'.repeat(1001) })).ok, false);
  assert.equal((await emit(sa, 'chat:send', { body: { $gt: 1 } })).ok, false);
  sa.close(); sb.close();
});

test('Doppelte Zustellung (gleiche clientId) erzeugt keine Duplikate', async () => {
  const a = await join('Dora', 'TECHNIK', 'dev-dora');
  const s = await connect(a.token);
  const r1 = await emit(s, 'chat:send', { body: 'einmal', clientId: 'dup-1' });
  const r2 = await emit(s, 'chat:send', { body: 'einmal', clientId: 'dup-1' });
  assert.equal(r1.message.id, r2.message.id);
  s.close();
});

test('Rate-Limiting im Chat', async () => {
  const a = await join('Spammer', 'TECHNIK', 'dev-spam');
  const s = await connect(a.token);
  let limited = false;
  for (let i = 0; i < 10; i++) {
    const r = await emit(s, 'chat:send', { body: `msg ${i}` });
    if (!r.ok && r.reason === 'rate_limited') { limited = true; break; }
  }
  assert.ok(limited, 'Rate-Limit greift nicht');
  s.close();
});

test('Wiederverbindung: verpasste Nachrichten werden per chat:sync nachgeladen', async () => {
  const a = await join('Erik', 'ORGANISATION', 'dev-erik');
  const b = await join('Fiona', 'TECHNIK', 'dev-fiona');
  const sb = await connect(b.token);
  const last = (await http('/api/messages?limit=1', { token: b.token })).data.messages.pop();
  sb.close(); // WLAN weg
  const sa = await connect(a.token);
  await emit(sa, 'chat:send', { body: 'während du weg warst 1' });
  await emit(sa, 'chat:send', { body: 'während du weg warst 2' });
  const sb2 = await connect(b.token); // WLAN wieder da
  const r = await emit(sb2, 'chat:sync', { afterId: last.id });
  assert.equal(r.ok, true);
  assert.deepEqual(r.messages.map((m) => m.body).slice(-2), ['während du weg warst 1', 'während du weg warst 2']);
  // Ältere Nachrichten nachladen (Paginierung)
  const page = await http(`/api/messages?limit=2&before=${r.messages[r.messages.length - 1].id}`, { token: b.token });
  assert.equal(page.data.messages.length, 2);
  sa.close(); sb2.close();
});

test('Rechteänderung und Deaktivierung eines Codes wirken sofort', async () => {
  const codes = (await admin('/codes')).data.codes;
  const org = codes.find((c) => c.code === 'ORGANISATION');
  const p = await join('Greta', 'ORGANISATION', 'dev-greta');
  const s = await connect(p.token);
  const changed = waitFor(s, 'me:changed');
  assert.equal((await admin(`/codes/${org.id}`, 'PUT', { canWrite: false })).status, 200);
  const me = await changed;
  assert.equal(me.me.canWrite, false);
  assert.equal((await emit(s, 'chat:send', { body: 'nach Entzug' })).reason, 'no_write');
  const revoked = waitFor(s, 'session:revoked');
  assert.equal((await admin(`/codes/${org.id}`, 'PUT', { active: false })).status, 200);
  assert.equal((await revoked).reason, 'code_inactive');
  assert.equal((await http('/api/me', { token: p.token })).status, 403);
  assert.equal((await http('/api/join', { method: 'POST', body: { name: 'Neu', code: 'ORGANISATION' } })).status, 403);
  await admin(`/codes/${org.id}`, 'PUT', { active: true, canWrite: true });
  assert.equal((await http('/api/me', { token: p.token })).status, 200);
  s.close();
});

test('Admin: Codes anlegen, doppelte und ungültige Codes ablehnen, löschen', async () => {
  const r = await admin('/codes', 'POST', { code: 'presse', label: 'Presse', canRead: true, canWrite: false });
  assert.equal(r.status, 200);
  assert.equal(r.data.code.code, 'PRESSE');
  assert.equal((await admin('/codes', 'POST', { code: 'PRESSE', label: 'x' })).status, 409);
  assert.equal((await admin('/codes', 'POST', { code: 'a b', label: 'x' })).status, 400);
  assert.equal((await admin('/codes', 'POST', { code: 'NURSCHREIB', label: 'x', canRead: false, canWrite: true })).status, 400);
  const p = await join('Paul', 'PRESSE', 'dev-paul');
  assert.equal((await admin(`/codes/${r.data.code.id}`, 'DELETE')).status, 200);
  assert.equal((await http('/api/me', { token: p.token })).status, 401);
});

test('Teilnehmer sperren trennt die Verbindung und blockiert das Gerät', async () => {
  const p = await join('Hans', 'TECHNIK', 'dev-hans');
  const s = await connect(p.token);
  const revoked = waitFor(s, 'session:revoked');
  assert.equal((await admin(`/participants/${p.me.id}/ban`, 'POST')).status, 200);
  assert.equal((await revoked).reason, 'banned');
  assert.equal((await http('/api/me', { token: p.token })).status, 403);
  assert.equal((await http('/api/join', { method: 'POST', body: { name: 'Hans2', code: 'TECHNIK', deviceId: 'dev-hans' } })).status, 403);
  await assert.rejects(connect(p.token));
  assert.equal((await admin(`/participants/${p.me.id}/unban`, 'POST')).status, 200);
  await join('Hans', 'TECHNIK', 'dev-hans');
  // Abmelden durch Admin
  const q = await join('Ida', 'TECHNIK', 'dev-ida');
  assert.equal((await admin(`/participants/${q.me.id}/logout`, 'POST')).status, 200);
  assert.equal((await http('/api/me', { token: q.token })).status, 401);
});

test('Zeitplan: anlegen, validieren, verschieben, deaktivieren, löschen', async () => {
  const p = await join('Jana', 'GAST', 'dev-jana');
  const c = await admin('/schedule', 'POST', { day: 1, start: '10:00', end: '11:00', title: 'Soundcheck', location: 'Bühne', responsible: 'Ton', category: 'Technik' });
  assert.equal(c.status, 200);
  const id = c.data.item.id;
  assert.equal((await admin('/schedule', 'POST', { day: 1, start: '11:00', end: '10:00', title: 'x' })).status, 400);
  assert.equal((await admin('/schedule', 'POST', { day: 9, start: '10:00', end: '11:00', title: 'x' })).status, 400);
  assert.equal((await admin('/schedule', 'POST', { day: 1, start: '25:00', end: '26:00', title: 'x' })).status, 400);
  const sh = await admin(`/schedule/${id}/shift`, 'POST', { minutes: 15 });
  assert.equal(sh.data.item.start, '10:15');
  assert.equal(sh.data.item.end, '11:15');
  await admin('/schedule', 'POST', { day: 2, start: '09:00', end: '10:00', title: 'Tag 2' });
  let state = (await http('/api/state', { token: p.token })).data;
  assert.equal(state.schedule.filter((x) => x.title === 'Soundcheck').length, 1);
  assert.equal(state.schedule.find((x) => x.title === 'Tag 2').day, 2);
  await admin(`/schedule/${id}`, 'PUT', { active: false });
  state = (await http('/api/state', { token: p.token })).data;
  assert.equal(state.schedule.filter((x) => x.title === 'Soundcheck').length, 0, 'deaktivierte Punkte sind für Teilnehmer unsichtbar');
  assert.equal((await admin(`/schedule/${id}`, 'DELETE')).status, 200);
});

test('Ansprechpartner und Ankündigungen (Entwurf vs. veröffentlicht)', async () => {
  const p = await join('Kai', 'GAST', 'dev-kai');
  const sp = await connect(p.token);
  assert.equal((await admin('/contacts', 'POST', { name: 'Tom', role: 'Ton', phone: '+49 151 123', email: 'tom@example.org' })).status, 200);
  assert.equal((await admin('/contacts', 'POST', { name: 'X', email: 'kein-mail' })).status, 400);
  const draft = await admin('/announcements', 'POST', { title: 'Entwurf', body: 'geheim', category: 'info', published: false });
  let state = (await http('/api/state', { token: p.token })).data;
  assert.equal(state.contacts.length, 1);
  assert.equal(state.announcements.length, 0);
  const pushed = waitFor(sp, 'announcement:new');
  await admin(`/announcements/${draft.data.announcement.id}`, 'PUT', { published: true });
  assert.equal((await pushed).title, 'Entwurf');
  state = (await http('/api/state', { token: p.token })).data;
  assert.equal(state.announcements.length, 1);
  await admin(`/announcements/${draft.data.announcement.id}`, 'PUT', { published: false });
  state = (await http('/api/state', { token: p.token })).data;
  assert.equal(state.announcements.length, 0);
  sp.close();
});

test('Moderation: Nachricht löschen wird an alle verteilt', async () => {
  const a = await join('Lena', 'TECHNIK', 'dev-lena');
  const s = await connect(a.token);
  const r = await emit(s, 'chat:send', { body: 'bitte löschen' });
  const del = waitFor(s, 'chat:deleted');
  assert.equal((await admin(`/messages/${r.message.id}`, 'DELETE')).status, 200);
  assert.equal((await del).id, r.message.id);
  const list = (await http('/api/messages?limit=200', { token: a.token })).data.messages;
  assert.ok(!list.some((m) => m.id === r.message.id));
  s.close();
});

test('Sicherung erstellen und wiederherstellen', async () => {
  const b = await admin('/backups', 'POST');
  assert.equal(b.status, 200);
  await admin('/contacts', 'POST', { name: 'Nach Sicherung' });
  assert.ok((await admin('/contacts')).data.contacts.some((c) => c.name === 'Nach Sicherung'));
  assert.equal((await admin(`/backups/${b.data.backup.name}/restore`, 'POST')).status, 200);
  assert.ok(!(await admin('/contacts')).data.contacts.some((c) => c.name === 'Nach Sicherung'));
  assert.equal((await admin('/overview')).status, 200, 'Admin-Sitzung bleibt nach Wiederherstellung gültig');
  assert.ok((await admin('/backups')).data.backups.some((x) => x.kind === 'pre-restore'));
  assert.equal((await admin('/backups/..%2F..%2Fetc%2Fpasswd/restore', 'POST')).status, 400);
  const up = await http('/api/admin/restore-upload', { method: 'POST', token: adminToken, raw: Buffer.from('kein sqlite'.repeat(20)) });
  assert.equal(up.status, 400);
});

test('Persistenz: Daten und Sitzungen überstehen einen Neustart', async () => {
  const a = await join('Mia', 'TECHNIK', 'dev-mia');
  const s = await connect(a.token);
  await emit(s, 'chat:send', { body: 'überlebt den Neustart' });
  s.close();
  const port = srv.config.port;
  await srv.shutdown();
  srv = null;
  await boot(port);
  const msgs = (await http('/api/messages?limit=200', { token: a.token })).data.messages;
  assert.ok(msgs.some((m) => m.body === 'überlebt den Neustart'));
  assert.equal(srv.repo.isAdminConfigured(), true);
  const r = await http('/api/admin/login', { method: 'POST', body: { code: ADMIN_CODE } });
  adminToken = r.data.token;
});

test('Server stoppen und erneut starten', async () => {
  const port = srv.config.port;
  await srv.stop();
  await assert.rejects(fetch(`http://127.0.0.1:${port}/api/info`));
  await srv.start();
  assert.equal((await http('/api/info')).status, 200);
  // Belegter Port liefert verständliche Fehlermeldung
  const other = new EventServer({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'em-test2-')) });
  await other.init();
  await assert.rejects(other.start(port), /bereits belegt/);
  await other.shutdown();
});

test('Login-Rate-Limit für den Admin', async () => {
  let blocked = false;
  for (let i = 0; i < 12; i++) {
    const r = await http('/api/admin/login', { method: 'POST', body: { code: 'falsch' + i } });
    if (r.status === 429) { blocked = true; break; }
  }
  assert.ok(blocked);
});

test('Netzwerk: IPv4-Erkennung und URLs', () => {
  const u = srv.urls();
  assert.match(u.primary, /^http:\/\/\d+\.\d+\.\d+\.\d+:\d+$/);
  assert.ok(u.admin.endsWith('/admin'));
  assert.ok(Array.isArray(u.all));
});

test('Auf- & Abbau: Aufgaben anlegen, validieren, Personen zuweisen, benachrichtigen, löschen', async () => {
  const p = await join('Kai', 'HELFER', 'dev-kai');
  const s = await connect(p.token);
  try {
    const date = srv.repo.getEvent().days[0].date;
    const bad = [
      { phase: 'umbau', date, start: '08:00', end: '09:00', title: 'x' },
      { phase: 'setup', date, start: '09:00', end: '08:00', title: 'x' },
      { phase: 'setup', date: '2026-13-40', start: '08:00', end: '09:00', title: 'x' },
      { phase: 'setup', date, start: '08:00', end: '09:00', title: '' },
      { phase: 'setup', date, start: '08:00', end: '09:00', title: 'x', needed: -1 },
      { phase: 'setup', date, start: '08:00', end: '09:00', title: 'x', assignees: [{ participantId: 999999 }] },
    ];
    for (const b of bad) assert.equal((await admin('/crew', 'POST', b)).status, 400, JSON.stringify(b));

    const notified = waitFor(s, 'crew:assigned');
    const c = await admin('/crew', 'POST', {
      phase: 'setup', date, start: '07:00', end: '10:00', title: 'Traversen <b>aufbauen</b>', location: 'Halle', needed: 3,
      assignees: [{ participantId: p.me.id }, { name: 'Externer Rigger' }, { name: 'externer rigger' }],
    });
    assert.equal(c.status, 200, JSON.stringify(c.data));
    const task = c.data.task;
    assert.equal(task.assignees.length, 2, 'doppelte Namen werden zusammengefasst');
    const n = await notified;
    assert.equal(n.id, task.id);
    assert.equal(n.phase, "setup");

    // Teilnehmer sieht die Aufgabe im Status
    const st = await http('/api/state', { token: p.token });
    const mine = st.data.crew.find((t) => t.id === task.id);
    assert.ok(mine);
    assert.ok(mine.assignees.some((a) => a.participantId === p.me.id && a.name === 'Kai'));

    // Abbau-Aufgabe + Ändern der Zuweisung
    const t2 = await admin('/crew', 'POST', { phase: 'teardown', date, start: '22:00', end: '23:30', title: 'Abbau Bühne' });
    assert.equal(t2.status, 200);
    const u = await admin(`/crew/${task.id}`, 'PUT', { assignees: [{ name: 'Externer Rigger' }] });
    assert.equal(u.status, 200, JSON.stringify(u.data));
    assert.equal(u.data.task.assignees.length, 1);
    assert.equal(u.data.task.title, 'Traversen <b>aufbauen</b>', 'Teil-Update behält übrige Felder');
    const list = await admin('/crew');
    assert.deepEqual(list.data.tasks.map((t) => t.phase).sort(), ['setup', 'teardown']);

    // Teilnehmer darf nicht über Admin-API schreiben
    assert.equal((await http('/api/admin/crew', { method: 'POST', token: p.token, body: { phase: 'setup', date, start: '08:00', end: '09:00', title: 'x' } })).status, 401);

    // Gelöschter Teilnehmer: Zuweisung bleibt als freier Name erhalten
    const t3 = await admin('/crew', 'POST', { phase: 'teardown', date, start: '23:00', end: '23:45', title: 'Kabel', assignees: [{ participantId: p.me.id }] });
    assert.equal(t3.status, 200);
    assert.equal((await admin(`/participants/${p.me.id}/logout`, 'POST')).status, 200);
    assert.equal((await admin(`/participants/${p.me.id}`, 'DELETE')).status, 200);
    const after = srv.repo.getCrewTask(t3.data.task.id);
    assert.deepEqual(after.assignees.map((a) => [a.participantId, a.name]), [[null, 'Kai']]);
    assert.equal((await admin(`/crew/${t3.data.task.id}`, 'DELETE')).status, 200);
    assert.equal((await admin(`/crew/${t2.data.task.id}`, 'DELETE')).status, 200);
    assert.equal((await admin(`/crew/${t2.data.task.id}`, 'DELETE')).status, 404);
  } finally { s.close(); }
});

test('PDF-Export: Zeitplan und Auf-/Abbauplan für Teilnehmer und Admin', async () => {
  const p = await join('Lena', 'GAST', 'dev-lena');
  const get = async (pth, token) => {
    const res = await fetch(base + pth, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    return { status: res.status, type: res.headers.get('content-type') || '', disp: res.headers.get('content-disposition') || '', buf: Buffer.from(await res.arrayBuffer()) };
  };
  for (const pth of ['/api/pdf/zeitplan', '/api/pdf/zeitplan?day=1', '/api/pdf/aufbau-abbau', '/api/pdf/aufbau-abbau?phase=setup', '/api/pdf/aufbau-abbau?phase=teardown']) {
    for (const token of [p.token, adminToken]) {
      const r = await get(pth, token);
      assert.equal(r.status, 200, pth);
      assert.match(r.type, /application\/pdf/);
      assert.match(r.disp, /attachment/);
      assert.equal(r.buf.subarray(0, 5).toString(), '%PDF-', pth);
      assert.ok(r.buf.length > 2000);
    }
  }
  assert.equal((await get('/api/pdf/zeitplan')).status, 401);
  assert.equal((await get('/api/pdf/zeitplan', 'quatsch')).status, 401);
  assert.equal((await get('/api/pdf/zeitplan?day=99', p.token)).status, 400);
  assert.equal((await get('/api/pdf/aufbau-abbau?phase=umbau', p.token)).status, 400);
});

test('HTTPS auf demselben Port: lokale CA, Zertifikat-Download, Name Constraints, Socket.IO über wss', async () => {
  const https = require('https');
  const tlsCerts = require('../server/tls');
  const port = srv.config.port;
  const ca = fs.readFileSync(path.join(srv.paths.config, 'ca-cert.pem'));
  const { X509Certificate } = require('crypto');
  // Electrons Node nutzt BoringSSL, dessen TLS-Client keine IP-Name-Constraints
  // prüfen kann ("unsupported name constraint type"). Die Handys (Chrome/Android,
  // iOS) prüfen selbst; der Electron-Hauptprozess ist nie Client des eigenen HTTPS.
  // Unter Electron wird die Kette daher hier im Test manuell geprüft.
  const boring = !!process.versions.electron;
  const tlsOpts = boring ? { rejectUnauthorized: false } : { ca };
  const checkChain = (sock) => {
    const leaf = new X509Certificate(sock.getPeerX509Certificate().raw);
    assert.ok(leaf.checkIssued(new X509Certificate(ca)), 'Serverzertifikat stammt von der lokalen CA');
    assert.ok(leaf.verify(new X509Certificate(ca).publicKey));
  };
  const get = (url, opts = {}) => new Promise((resolve, reject) => {
    https.get(url, { ...tlsOpts, agent: false, ...opts }, (r) => {
      if (boring) checkChain(r.socket);
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });

  // HTTPS mit vertrauter CA; HTTP funktioniert parallel auf demselben Port
  const info = await get(`https://127.0.0.1:${port}/api/tls`);
  assert.equal(info.status, 200);
  const t = JSON.parse(info.body);
  assert.equal(t.available, true);
  assert.equal(t.secure, true);
  assert.match(t.fingerprint, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  assert.equal((await http('/api/tls')).data.secure, false);

  // Ohne installierte CA wird die Verbindung abgelehnt
  await assert.rejects(get(`https://127.0.0.1:${port}/api/info`, { ca: undefined, rejectUnauthorized: true }), /self.signed|SELF_SIGNED|unable to verify|unsupported name constraint/i);

  // Zertifikat-Download (DER) entspricht der CA
  const dl = await fetch(`${base}/zertifikat/eventmanager-ca.crt`);
  assert.equal(dl.status, 200);
  assert.equal(dl.headers.get('content-type'), 'application/x-x509-ca-cert');
  const der = Buffer.from(await dl.arrayBuffer());
  assert.equal(new (require('crypto').X509Certificate)(der).fingerprint256, t.fingerprint);

  // Socket.IO über wss
  const p = await join('Wanda', 'TECHNIK', 'dev-wanda');
  const s = io(`https://127.0.0.1:${port}`, { auth: { token: p.token }, transports: ['websocket'], ...tlsOpts, reconnection: false, forceNew: true });
  await new Promise((resolve, reject) => { s.once('connect', resolve); s.once('connect_error', reject); });
  const r = await emit(s, 'chat:send', { body: 'über https', clientId: 'tls-1' });
  assert.equal(r.ok, true);
  s.close();

  // Zertifikat nur für private Adressen; CA verweigert fremde Namen (Name Constraints)
  assert.equal(tlsCerts.isPermittedIp('192.168.1.10'), true);
  assert.equal(tlsCerts.isPermittedIp('10.1.2.3'), true);
  assert.equal(tlsCerts.isPermittedIp('172.20.0.1'), true);
  assert.equal(tlsCerts.isPermittedIp('8.8.8.8'), false);
  const caObj = { keyPem: fs.readFileSync(path.join(srv.paths.config, 'ca-key.pem'), 'utf8'), certPem: ca.toString() };
  const sc = tlsCerts.createServerCert(caObj, { ips: ['192.168.50.2', '8.8.8.8'], dnsNames: ['event-manager.local'] });
  assert.deepEqual(sc.ips, ['192.168.50.2', '127.0.0.1']);
  const x = new (require('crypto').X509Certificate)(sc.cert);
  assert.ok(x.checkIssued(new (require('crypto').X509Certificate)(ca)));
  assert.ok(x.verify(new (require('crypto').X509Certificate)(ca).publicKey));
  assert.ok(x.subjectAltName.includes('IP Address:192.168.50.2'));
  assert.ok(!x.subjectAltName.includes('8.8.8.8'));

  // Die CA bleibt über Neustarts gleich (Handys müssen nicht neu installieren)
  const fp1 = srv.tlsInfo().fingerprint;
  const again = tlsCerts.loadOrCreateCa(srv.paths.config);
  assert.equal(tlsCerts.fingerprint(again), fp1);
});
