'use strict';
/**
 * Event Manager Cloud – Kundenverwaltung für den eigenen VPS.
 *
 * Jeder Kunde bekommt einen eigenen, unveränderten Event-Manager-Server mit eigenem
 * Datenordner und eigenem Port (cloud/tenant.js). Diese Verwaltung
 *   - legt Kunden an, startet/stoppt ihre Server und startet sie nach Absturz neu
 *   - vergibt Admin-Codes und Lizenzen (signiert mit dem privaten Lizenzschlüssel)
 *   - erstellt Lizenzen für die Windows-Version
 *
 *   node cloud/hub.js                     Verwaltung starten
 *   node cloud/hub.js --set-password      Passwort der Verwaltung setzen (fragt interaktiv)
 *
 * Daten: cloud-data/ (oder EM_CLOUD_DATA)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const http = require('http');
const { fork } = require('child_process');
const express = require('express');
const forge = require('node-forge');
const QRCode = require('qrcode');
const { signLicense, verifyLicense } = require('../server/license');
const sec = require('../server/security');

const ROOT = path.join(__dirname, '..');
const DATA = path.resolve(process.env.EM_CLOUD_DATA || path.join(ROOT, 'cloud-data'));
const FILES = {
  config: path.join(DATA, 'hub.json'),
  tenants: path.join(DATA, 'tenants.json'),
  key: path.join(DATA, 'lizenz-privat.pem'),
  licenses: path.join(DATA, 'ausgestellte-lizenzen.csv'),
  cert: path.join(DATA, 'hub-cert.json'),
  log: path.join(DATA, 'hub.log'),
};
fs.mkdirSync(path.join(DATA, 'tenants'), { recursive: true, mode: 0o700 });

// ---------------------------------------------------------------- Hilfen
const readJson = (f, def) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return def; } };
const writeJson = (f, v) => { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(v, null, 2), { mode: 0o600 }); fs.renameSync(t, f); };
const log = (msg) => {
  const line = `${new Date().toISOString()}  ${msg}\n`;
  process.stdout.write(line);
  try { fs.appendFileSync(FILES.log, line); } catch (_) { /* ignorieren */ }
};
const randomCode = (n = 10) => {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  return Array.from(crypto.randomBytes(n), (b) => abc[b % abc.length]).join('');
};
class HubError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

const config = Object.assign({
  port: 8443,
  publicHost: '',
  portFrom: 4001,
  portTo: 4999,
  passwordHash: '',
}, readJson(FILES.config, {}));
const saveConfig = () => writeJson(FILES.config, config);

// ---------------------------------------------------------------- Passwort setzen (CLI)
if (process.argv.includes('--set-password')) {
  const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  // Eingabe verdeckt: statt der getippten Zeichen wird nichts ausgegeben
  let hidden = false;
  rl._writeToOutput = (str) => { if (!hidden || /[\r\n]/.test(str)) process.stdout.write(hidden ? '\n' : str); };
  const ask = (q) => new Promise((r) => { hidden = false; process.stdout.write(q); hidden = true; rl.question('', (v) => { hidden = false; r(v); }); });
  (async () => {
    const a = await ask('Neues Passwort für die Kundenverwaltung (mind. 10 Zeichen): ');
    const b = await ask('Wiederholen: ');
    rl.close();
    if (a.length < 10) { console.error('Zu kurz.'); process.exit(1); }
    if (a !== b) { console.error('Die Eingaben stimmen nicht überein.'); process.exit(1); }
    config.passwordHash = sec.hashSecret(a);
    saveConfig();
    console.log('Passwort gespeichert.');
    process.exit(0);
  })();
  return;
}
for (const a of ['--public-host', '--port']) {
  const i = process.argv.indexOf(a);
  if (i > -1 && process.argv[i + 1]) {
    if (a === '--public-host') config.publicHost = process.argv[i + 1];
    if (a === '--port') config.port = Number(process.argv[i + 1]);
    saveConfig();
  }
}
if (process.argv.includes('--configure')) { console.log(`Gespeichert: Adresse ${config.publicHost || '(leer)'}, Port ${config.port}`); process.exit(0); }

// ---------------------------------------------------------------- Kunden (Tenants)
let tenants = readJson(FILES.tenants, []);
const saveTenants = () => writeJson(FILES.tenants, tenants);
const procs = new Map(); // id -> { child, status, startedAt, restarts, stopping, lastError }
const tenantDir = (t) => path.join(DATA, 'tenants', t.id);

function freePort() {
  const used = new Set(tenants.map((t) => t.port).concat(config.port));
  for (let p = config.portFrom; p <= config.portTo; p++) if (!used.has(p)) return p;
  throw new HubError(409, 'Kein freier Port im Bereich mehr');
}

function startTenant(t, { adminCode } = {}) {
  const cur = procs.get(t.id);
  if (cur && cur.child) return;
  const p = cur || { restarts: 0 };
  p.stopping = false;
  p.status = null;
  p.lastError = '';
  const env = { ...process.env, EM_TENANT_DATA: tenantDir(t), EM_TENANT_PORT: String(t.port) };
  if (adminCode) env.EM_SET_ADMIN = adminCode;
  const out = fs.openSync(path.join(tenantDir(t), 'prozess.log'), 'a');
  const child = fork(path.join(__dirname, 'tenant.js'), [], { env, stdio: ['ignore', out, out, 'ipc'] });
  fs.closeSync(out);
  p.child = child;
  p.startedAt = Date.now();
  procs.set(t.id, p);
  child.on('message', (m) => {
    if (m && m.type === 'status') p.status = m;
    if (m && m.type === 'error') p.lastError = m.message;
  });
  child.on('exit', (code) => {
    p.child = null;
    p.status = null;
    if (p.stopping || !t.enabled) { log(`${t.name}: gestoppt`); return; }
    const quick = Date.now() - p.startedAt < 20000;
    p.restarts = quick ? p.restarts + 1 : 0;
    log(`${t.name}: unerwartet beendet (Code ${code}), Neustart ${p.restarts > 0 ? `(Versuch ${p.restarts})` : ''}`);
    if (p.restarts > 5) { p.lastError = p.lastError || 'Startet wiederholt nicht. Siehe prozess.log.'; return; }
    setTimeout(() => { if (t.enabled && !procs.get(t.id).child) startTenant(t); }, Math.min(30000, 1000 * 2 ** p.restarts));
  });
  log(`${t.name}: gestartet auf Port ${t.port}`);
}

function stopTenant(t) {
  const p = procs.get(t.id);
  if (!p || !p.child) return Promise.resolve();
  p.stopping = true;
  return new Promise((resolve) => {
    const c = p.child;
    const timer = setTimeout(() => { try { c.kill('SIGKILL'); } catch (_) { /* */ } }, 15000);
    c.once('exit', () => { clearTimeout(timer); resolve(); });
    c.kill('SIGTERM');
  });
}
async function restartTenant(t, opts) { await stopTenant(t); startTenant(t, opts); }

function tenantView(t) {
  const p = procs.get(t.id) || {};
  const host = config.publicHost || 'SERVER-IP';
  const lic = readLicense(t);
  return {
    id: t.id, name: t.name, contact: t.contact || '', email: t.email || '', port: t.port, enabled: t.enabled,
    createdAt: t.createdAt, note: t.note || '',
    url: `http://${host}:${t.port}`, adminUrl: `http://${host}:${t.port}/admin`,
    running: !!(p.child && p.status && p.status.running), starting: !!(p.child && !(p.status && p.status.running)),
    online: p.status ? p.status.online : 0, event: p.status ? p.status.event : '',
    participants: p.status && p.status.counts ? p.status.counts.participants : null,
    dbOk: p.status && p.status.database ? p.status.database.ok : null,
    lastError: p.lastError || '',
    license: lic,
  };
}
function readLicense(t) {
  let key = '';
  try { key = fs.readFileSync(path.join(tenantDir(t), 'config', 'license.key'), 'utf8').trim(); } catch (_) { return null; }
  const r = verifyLicense(key);
  return r.data ? { valid: r.valid, error: r.error || '', id: r.data.id, licensee: r.data.licensee, edition: r.data.edition, max: r.data.maxParticipants || null, expires: r.data.expires || null } : { valid: false, error: r.error };
}

// ---------------------------------------------------------------- Lizenzen
function issueLicense({ name, email, edition, max, expires }) {
  if (!fs.existsSync(FILES.key)) throw new HubError(409, 'Der private Lizenzschlüssel ist noch nicht hinterlegt (Einstellungen).');
  const licensee = String(name || '').trim();
  if (!licensee || licensee.length > 120) throw new HubError(400, 'Bitte einen Lizenznehmer angeben.');
  if (expires && !/^\d{4}-\d{2}-\d{2}$/.test(expires)) throw new HubError(400, 'Ablaufdatum im Format JJJJ-MM-TT.');
  const m = max ? Number(max) : null;
  if (max && (!Number.isInteger(m) || m < 1 || m > 1000000)) throw new HubError(400, 'Maximale Teilnehmerzahl muss eine ganze Zahl ≥ 1 sein.');
  const data = {
    id: crypto.randomBytes(6).toString('hex').toUpperCase(),
    licensee,
    email: email ? String(email).trim().slice(0, 120) : undefined,
    edition: edition ? String(edition).trim().slice(0, 40) : 'Pro',
    maxParticipants: m || undefined,
    issued: new Date().toISOString().slice(0, 10),
    expires: expires || undefined,
  };
  const key = signLicense(data, fs.readFileSync(FILES.key, 'utf8'));
  const check = verifyLicense(key);
  if (!check.valid) throw new HubError(409, 'Der hinterlegte private Schlüssel passt nicht zum Programm: ' + check.error);
  if (!fs.existsSync(FILES.licenses)) fs.writeFileSync(FILES.licenses, 'Nr;Kunde;E-Mail;Edition;Max;Ausgestellt;Gültig bis\n', { mode: 0o600 });
  const csv = (v) => String(v == null ? '' : v).replace(/[;\r\n]/g, ' ');
  fs.appendFileSync(FILES.licenses, [data.id, data.licensee, data.email, data.edition, m, data.issued, data.expires].map(csv).join(';') + '\n');
  log(`Lizenz ${data.id} ausgestellt für ${data.licensee}`);
  return { key, data };
}
function listLicenses() {
  let rows = [];
  try { rows = fs.readFileSync(FILES.licenses, 'utf8').trim().split('\n').slice(1); } catch (_) { return []; }
  return rows.filter(Boolean).map((r) => { const [id, name, email, edition, max, issued, expires] = r.split(';'); return { id, name, email, edition, max, issued, expires }; }).reverse();
}

// ---------------------------------------------------------------- Anmeldung
const sessions = new Map(); // tokenHash -> { exp }
const loginLimiter = new sec.RateLimiter({ windowMs: 10 * 60000, max: 8 });
const COOKIE = 'emhub';
function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach((c) => { const i = c.indexOf('='); if (i > 0) out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim()); });
  return out;
}
function authed(req) {
  const tok = parseCookies(req)[COOKIE];
  if (!tok) return false;
  const h = crypto.createHash('sha256').update(tok).digest('hex');
  const s = sessions.get(h);
  if (!s || s.exp < Date.now()) { sessions.delete(h); return false; }
  s.exp = Date.now() + 8 * 3600000;
  return true;
}

// ---------------------------------------------------------------- Web
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', false);
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  });
  next();
});
app.use(express.json({ limit: '64kb' }));
app.use('/', express.static(path.join(__dirname, 'ui'), { index: 'index.html' }));

const api = express.Router();
const wrap = (fn) => async (req, res) => {
  try { res.json((await fn(req, res)) || { ok: true }); } catch (e) {
    const st = e.status || (e instanceof sec.HttpError ? e.status : 500);
    if (st >= 500) log('Fehler: ' + (e.stack || e.message));
    res.status(st).json({ error: st >= 500 ? 'Interner Fehler' : e.message });
  }
};
// Schutz gegen fremde Seiten: schreibende Anfragen nur mit eigenem Header
api.use((req, res, next) => {
  if (req.method !== 'GET' && req.get('x-hub') !== '1') return res.status(403).json({ error: 'Nicht erlaubt' });
  next();
});

api.get('/session', wrap((req) => ({ loggedIn: authed(req), configured: !!config.passwordHash })));
api.post('/login', wrap((req, res) => {
  if (!config.passwordHash) throw new HubError(409, 'Es ist noch kein Passwort gesetzt. Auf dem Server ausführen: node cloud/hub.js --set-password');
  if (!loginLimiter.hit(req.socket.remoteAddress || '?')) throw new HubError(429, 'Zu viele Versuche. Bitte in 10 Minuten erneut versuchen.');
  if (!sec.verifySecret(String((req.body || {}).password || ''), config.passwordHash)) { log(`Fehlgeschlagene Anmeldung von ${req.socket.remoteAddress}`); throw new HubError(403, 'Passwort falsch'); }
  const tok = crypto.randomBytes(32).toString('base64url');
  sessions.set(crypto.createHash('sha256').update(tok).digest('hex'), { exp: Date.now() + 8 * 3600000 });
  res.set('Set-Cookie', `${COOKIE}=${tok}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800`);
  log(`Anmeldung von ${req.socket.remoteAddress}`);
  return { ok: true };
}));
api.post('/logout', wrap((req, res) => {
  const tok = parseCookies(req)[COOKIE];
  if (tok) sessions.delete(crypto.createHash('sha256').update(tok).digest('hex'));
  res.set('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`);
}));
api.use((req, res, next) => (authed(req) ? next() : res.status(401).json({ error: 'Bitte anmelden' })));

const findTenant = (id) => { const t = tenants.find((x) => x.id === id); if (!t) throw new HubError(404, 'Kunde nicht gefunden'); return t; };

api.get('/overview', wrap(() => ({
  publicHost: config.publicHost, hubPort: config.port, portFrom: config.portFrom, portTo: config.portTo,
  keyPresent: fs.existsSync(FILES.key),
  tenants: tenants.map(tenantView),
})));

api.post('/tenants', wrap((req) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name || name.length > 80) throw new HubError(400, 'Bitte einen Kundennamen angeben (max. 80 Zeichen).');
  let port = b.port ? Number(b.port) : freePort();
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new HubError(400, 'Ungültiger Port');
  if (port === config.port || tenants.some((t) => t.port === port)) throw new HubError(409, `Port ${port} ist bereits vergeben`);
  const t = {
    id: crypto.randomBytes(5).toString('hex'), name, contact: String(b.contact || '').trim().slice(0, 80),
    email: String(b.email || '').trim().slice(0, 120), note: String(b.note || '').trim().slice(0, 500),
    port, enabled: true, createdAt: Date.now(),
  };
  fs.mkdirSync(path.join(tenantDir(t), 'config'), { recursive: true, mode: 0o700 });
  let license = null;
  if (b.license && b.license.issue) {
    license = issueLicense({ name: b.license.licensee || name, email: t.email, edition: b.license.edition, max: b.license.max, expires: b.license.expires });
    fs.writeFileSync(path.join(tenantDir(t), 'config', 'license.key'), license.key + '\n', { mode: 0o600 });
  }
  tenants.push(t);
  saveTenants();
  const adminCode = randomCode(12);
  startTenant(t, { adminCode });
  log(`Kunde angelegt: ${name} (Port ${port})`);
  return { tenant: tenantView(t), adminCode, license: license ? license.data : null };
}));

api.put('/tenants/:id', wrap((req) => {
  const t = findTenant(req.params.id);
  const b = req.body || {};
  if (b.name !== undefined) { const n = String(b.name).trim(); if (!n || n.length > 80) throw new HubError(400, 'Ungültiger Name'); t.name = n; }
  for (const k of ['contact', 'email', 'note']) if (b[k] !== undefined) t[k] = String(b[k]).trim().slice(0, k === 'note' ? 500 : 120);
  saveTenants();
  return { tenant: tenantView(t) };
}));

api.post('/tenants/:id/:action(start|stop|restart)', wrap(async (req) => {
  const t = findTenant(req.params.id);
  if (req.params.action === 'stop') { t.enabled = false; saveTenants(); await stopTenant(t); }
  else { t.enabled = true; saveTenants(); const p = procs.get(t.id); if (p) { p.restarts = 0; p.lastError = ''; } if (req.params.action === 'restart') await restartTenant(t); else startTenant(t); }
  return { tenant: tenantView(t) };
}));

api.post('/tenants/:id/admin-code', wrap(async (req) => {
  const t = findTenant(req.params.id);
  const adminCode = randomCode(12);
  t.enabled = true; saveTenants();
  await restartTenant(t, { adminCode });
  log(`${t.name}: neuer Admin-Code vergeben`);
  return { adminCode, tenant: tenantView(t) };
}));

api.post('/tenants/:id/license', wrap(async (req) => {
  const t = findTenant(req.params.id);
  const b = req.body || {};
  let key;
  let data;
  if (b.remove) {
    try { fs.unlinkSync(path.join(tenantDir(t), 'config', 'license.key')); } catch (_) { /* */ }
  } else if (b.key) {
    const r = verifyLicense(String(b.key));
    if (!r.valid) throw new HubError(400, r.error);
    key = String(b.key).replace(/\s+/g, ''); data = r.data;
  } else {
    ({ key, data } = issueLicense({ name: b.licensee || t.name, email: t.email, edition: b.edition, max: b.max, expires: b.expires }));
  }
  if (key) { fs.mkdirSync(path.join(tenantDir(t), 'config'), { recursive: true }); fs.writeFileSync(path.join(tenantDir(t), 'config', 'license.key'), key + '\n', { mode: 0o600 }); }
  if (t.enabled) await restartTenant(t);
  return { tenant: tenantView(t), license: data || null };
}));

api.post('/tenants/:id/delete', wrap(async (req) => {
  const t = findTenant(req.params.id);
  if (String((req.body || {}).confirm || '').trim() !== t.name) throw new HubError(400, 'Zur Bestätigung den Kundennamen exakt eingeben.');
  t.enabled = false;
  await stopTenant(t);
  // Nicht endgültig löschen: Daten kommen in den Papierkorb
  const trash = path.join(DATA, 'papierkorb');
  fs.mkdirSync(trash, { recursive: true, mode: 0o700 });
  const dest = path.join(trash, `${new Date().toISOString().replace(/[:.]/g, '-')}_${t.id}`);
  try { fs.renameSync(tenantDir(t), dest); } catch (e) { log('Verschieben fehlgeschlagen: ' + e.message); }
  fs.writeFileSync(path.join(dest, 'kunde.json'), JSON.stringify(t, null, 2));
  tenants = tenants.filter((x) => x.id !== t.id);
  procs.delete(t.id);
  saveTenants();
  log(`Kunde entfernt: ${t.name} (Daten in ${dest})`);
}));

api.get('/tenants/:id/qr', wrap(async (req) => {
  const t = findTenant(req.params.id);
  const v = tenantView(t);
  return { url: v.url, dataUrl: await QRCode.toDataURL(v.url, { margin: 1, width: 360 }) };
}));

api.get('/tenants/:id/log', wrap((req) => {
  const t = findTenant(req.params.id);
  let txt = '';
  try {
    const f = path.join(tenantDir(t), 'prozess.log');
    const st = fs.statSync(f);
    const fd = fs.openSync(f, 'r');
    const len = Math.min(st.size, 20000);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len);
    fs.closeSync(fd);
    txt = buf.toString('utf8');
  } catch (_) { txt = ''; }
  return { log: txt };
}));

api.get('/licenses', wrap(() => ({ licenses: listLicenses(), keyPresent: fs.existsSync(FILES.key) })));
api.post('/licenses', wrap((req) => {
  const { key, data } = issueLicense(req.body || {});
  return { key, data, file: `${data.licensee.replace(/[^A-Za-z0-9ÄÖÜäöüß_-]+/g, '_')}.emlicense` };
}));

api.get('/settings', wrap(() => ({ publicHost: config.publicHost, portFrom: config.portFrom, portTo: config.portTo, hubPort: config.port, keyPresent: fs.existsSync(FILES.key) })));
api.put('/settings', wrap((req) => {
  const b = req.body || {};
  if (b.publicHost !== undefined) {
    const h = String(b.publicHost).trim();
    if (h && !/^[a-zA-Z0-9.-]{1,253}$/.test(h)) throw new HubError(400, 'Ungültige Adresse (IP oder Domain ohne http://)');
    config.publicHost = h;
  }
  saveConfig();
  return { ok: true };
}));
api.post('/settings/key', wrap((req) => {
  const pem = String((req.body || {}).pem || '').trim();
  if (!/^-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----$/.test(pem)) throw new HubError(400, 'Das ist kein privater Schlüssel im PEM-Format.');
  let ok = false;
  try {
    const probe = signLicense({ id: 'PROBE', licensee: 'Probe', issued: '2000-01-01' }, pem);
    ok = verifyLicense(probe).valid;
  } catch (_) { ok = false; }
  if (!ok) throw new HubError(400, 'Dieser Schlüssel passt nicht zum Programm. Lizenzen wären damit ungültig.');
  fs.writeFileSync(FILES.key, pem + '\n', { mode: 0o600 });
  log('Privater Lizenzschlüssel hinterlegt');
}));
api.post('/settings/password', wrap((req) => {
  const b = req.body || {};
  if (!sec.verifySecret(String(b.current || ''), config.passwordHash)) throw new HubError(403, 'Aktuelles Passwort falsch');
  if (String(b.next || '').length < 10) throw new HubError(400, 'Das neue Passwort braucht mindestens 10 Zeichen.');
  config.passwordHash = sec.hashSecret(String(b.next));
  saveConfig();
  sessions.clear();
  log('Passwort der Verwaltung geändert');
}));

app.use('/api', api);
app.use((req, res) => res.status(404).json({ error: 'Nicht gefunden' }));

// ---------------------------------------------------------------- HTTPS (selbst signiert)
function certificate() {
  const have = readJson(FILES.cert, null);
  if (have && have.host === (config.publicHost || '') && have.exp > Date.now() + 30 * 86400000) return have;
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const c = forge.pki.createCertificate();
  c.publicKey = keys.publicKey;
  c.serialNumber = '01' + crypto.randomBytes(8).toString('hex');
  c.validity.notBefore = new Date(Date.now() - 86400000);
  c.validity.notAfter = new Date(Date.now() + 825 * 86400000);
  const attrs = [{ name: 'commonName', value: 'Event Manager Kundenverwaltung' }, { name: 'organizationName', value: 'MOSI Media' }];
  c.setSubject(attrs);
  c.setIssuer(attrs);
  const alt = [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }];
  const h = config.publicHost;
  if (h) alt.push(/^\d{1,3}(\.\d{1,3}){3}$/.test(h) ? { type: 7, ip: h } : { type: 2, value: h });
  c.setExtensions([{ name: 'basicConstraints', cA: false }, { name: 'keyUsage', digitalSignature: true, keyEncipherment: true }, { name: 'extKeyUsage', serverAuth: true }, { name: 'subjectAltName', altNames: alt }]);
  c.sign(keys.privateKey, forge.md.sha256.create());
  const out = { host: config.publicHost || '', exp: c.validity.notAfter.getTime(), key: forge.pki.privateKeyToPem(keys.privateKey), cert: forge.pki.certificateToPem(c) };
  writeJson(FILES.cert, out);
  return out;
}

// ---------------------------------------------------------------- Start
const crt = certificate();
const server = https.createServer({ key: crt.key, cert: crt.cert }, app);
server.listen(config.port, '0.0.0.0', () => {
  log(`Kundenverwaltung läuft: https://${config.publicHost || 'SERVER-IP'}:${config.port}`);
  if (!config.passwordHash) log('Noch kein Passwort gesetzt: node cloud/hub.js --set-password');
});
// Aufruf per http:// auf denselben Port wäre ein TLS-Fehler – eigener Hinweis-Port nicht nötig.
void http;

tenants.filter((t) => t.enabled).forEach((t) => startTenant(t));

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  log('Kundenverwaltung wird beendet, Kunden-Server werden gesichert und gestoppt …');
  server.close();
  await Promise.all(tenants.map((t) => stopTenant(t)));
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
