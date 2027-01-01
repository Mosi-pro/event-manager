'use strict';
/**
 * Event Manager Cloud – Kundenverwaltung für den eigenen VPS.
 *
 * Jeder Kunde bekommt einen eigenen, unveränderten Event-Manager-Server mit eigenem
 * Datenordner und eigenem Port (cloud/tenant.js). Diese Verwaltung
 *   - legt Kunden an, startet/stoppt ihre Server und startet sie nach Absturz neu
 *   - vergibt Admin-Codes und Lizenzen (signiert mit dem privaten Lizenzschlüssel)
 *   - erstellt Lizenzen für die Windows-Version
 *   - verschickt E-Mails (Zugangsdaten, Lizenzen, Ablauf-Erinnerungen)
 *   - protokolliert alle Verwaltungsaktionen und löscht Protokolle nach Frist
 *
 *   node cloud/hub.js                     Verwaltung starten
 *   node cloud/hub.js --set-password      Passwort der Verwaltung setzen (fragt verdeckt)
 *   node cloud/hub.js --reset-2fa         Zwei-Faktor-Anmeldung abschalten (Notfall)
 *
 * Daten: cloud-data/ (oder EM_CLOUD_DATA)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const { fork } = require('child_process');
const express = require('express');
const forge = require('node-forge');
const QRCode = require('qrcode');
const { signLicense, verifyLicense } = require('../server/license');
const sec = require('../server/security');
const totp = require('./totp');
const { createMailer, phpScript } = require('./mail');
const { newDkim, dnsReport } = require('./direct-mail');

const ROOT = path.join(__dirname, '..');
const DATA = path.resolve(process.env.EM_CLOUD_DATA || path.join(ROOT, 'cloud-data'));
const FILES = {
  config: path.join(DATA, 'hub.json'),
  tenants: path.join(DATA, 'tenants.json'),
  key: path.join(DATA, 'lizenz-privat.pem'),
  licenses: path.join(DATA, 'ausgestellte-lizenzen.csv'),
  licStore: path.join(DATA, 'lizenzen.json'),
  reminders: path.join(DATA, 'erinnerungen.json'),
  audit: path.join(DATA, 'protokoll.jsonl'),
  mails: path.join(DATA, 'mails.jsonl'),
  mailQueue: path.join(DATA, 'mail-warteschlange.json'),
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
  try { fs.appendFileSync(FILES.log, line, { mode: 0o600 }); } catch (_) { /* ignorieren */ }
};
const randomCode = (n = 10) => {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  return Array.from(crypto.randomBytes(n), (b) => abc[b % abc.length]).join('');
};
class HubError extends Error { constructor(status, msg, code) { super(msg); this.status = status; this.code = code; } }
const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const isEmail = (v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const fmtDate = (d) => (d ? d.split('-').reverse().join('.') : 'unbefristet');
const daysUntil = (d) => Math.ceil((new Date(d + 'T23:59:59').getTime() - Date.now()) / 86400000);

const config = Object.assign({
  port: 8443,
  publicHost: '',
  portFrom: 4001,
  portTo: 4999,
  passwordHash: '',
}, readJson(FILES.config, {}));
config.company = Object.assign({
  name: 'MOSI Media', owner: 'Moritz Bela', street: 'Mühlfelder Str. 40c', zip: '82211', city: 'Herrsching',
  email: 'hello@mosi-media.de', phone: '', web: '',
}, config.company || {});
config.mail = config.mail || {};
// Bestehende Installationen mit eingetragenem SMTP-Server behalten SMTP, neue nutzen PHP
if (!config.mail.method) config.mail.method = config.mail.host ? 'smtp' : 'php';
if (!/^[a-f0-9]{64}$/.test(config.mail.phpToken || '')) config.mail.phpToken = crypto.randomBytes(32).toString('hex');
// DKIM-Schlüssel für den direkten Versand (wird einmal erzeugt und bleibt)
const dkimNew = !config.mail.dkim || !config.mail.dkim.privateKey;
if (dkimNew) config.mail.dkim = newDkim();
config.security = Object.assign({ totpEnabled: false, totpSecret: '', totpLast: -1, sessionHours: 8 }, config.security || {});
config.privacy = Object.assign({ auditDays: 90, mailLogDays: 365 }, config.privacy || {});
const saveConfig = () => writeJson(FILES.config, config);
if (dkimNew && fs.existsSync(FILES.config)) saveConfig();

// ---------------------------------------------------------------- CLI
if (process.argv.includes('--set-password')) {
  const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  // Eingabe verdeckt: statt der getippten Zeichen wird nichts ausgegeben
  let hidden = false;
  rl._writeToOutput = (s) => { if (!hidden || /[\r\n]/.test(s)) process.stdout.write(hidden ? '\n' : s); };
  const ask = (q) => new Promise((r) => { hidden = false; process.stdout.write(q); hidden = true; rl.question('', (v) => { hidden = false; r(v); }); });
  (async () => {
    const a = await ask('Neues Passwort für die Kundenverwaltung (mind. 10 Zeichen): ');
    const b = await ask('Wiederholen: ');
    rl.close();
    if (a.length < 10) { console.error('Zu kurz.'); process.exit(1); }
    if (a !== b) { console.error('Die Eingaben stimmen nicht überein.'); process.exit(1); }
    config.passwordHash = sec.hashSecret(a);
    saveConfig();
    console.log('Passwort gespeichert. Läuft die Verwaltung bereits, bitte neu starten: systemctl restart eventmanager-hub');
    process.exit(0);
  })();
  return;
}
if (process.argv.includes('--reset-2fa')) {
  config.security.totpEnabled = false;
  config.security.totpSecret = '';
  saveConfig();
  console.log('Zwei-Faktor-Anmeldung abgeschaltet. Bitte neu starten: systemctl restart eventmanager-hub');
  process.exit(0);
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

// ---------------------------------------------------------------- Protokoll (Audit)
const clientIp = (req) => String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
function audit(req, action, detail) {
  const e = { at: Date.now(), action, detail: detail || '', ip: req ? clientIp(req) : '' };
  try { fs.appendFileSync(FILES.audit, JSON.stringify(e) + '\n', { mode: 0o600 }); } catch (_) { /* */ }
  log(`${action}${detail ? ': ' + detail : ''}`);
}
function readJsonl(f) {
  try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); } catch (_) { return []; }
}
/** Löscht Einträge, die älter als die eingestellte Frist sind (Datensparsamkeit). */
function prune() {
  const cut = (days) => Date.now() - Math.max(1, Number(days) || 90) * 86400000;
  for (const [f, days] of [[FILES.audit, config.privacy.auditDays], [FILES.mails, config.privacy.mailLogDays]]) {
    const all = readJsonl(f);
    const keep = all.filter((e) => e.at >= cut(days));
    if (keep.length !== all.length) fs.writeFileSync(f, keep.map((e) => JSON.stringify(e)).join('\n') + (keep.length ? '\n' : ''), { mode: 0o600 });
  }
  // Technisches Log klein halten
  try { const st = fs.statSync(FILES.log); if (st.size > 2e6) { const t = fs.readFileSync(FILES.log, 'utf8'); fs.writeFileSync(FILES.log, t.slice(-1e6), { mode: 0o600 }); } } catch (_) { /* */ }
}

// ---------------------------------------------------------------- E-Mail
// Name, mit dem sich der Server bei anderen Mailservern meldet: Reverse-DNS der öffentlichen IP
let heloName = os.hostname();
async function refreshHelo() {
  try {
    const dnsP = require('dns').promises;
    const host = config.publicHost || '';
    const ip = require('net').isIPv4(host) ? host : host ? (await dnsP.resolve4(host))[0] : '';
    const names = ip ? await dnsP.reverse(ip) : [];
    heloName = names[0] || (host && !require('net').isIP(host) ? host : os.hostname());
  } catch (_) { /* Standardname behalten */ }
}
refreshHelo();
const mailer = createMailer({
  getSettings: () => config.mail,
  getCompany: () => config.company,
  getHelo: () => heloName,
  getDkim: () => config.mail.dkim,
  queueFile: FILES.mailQueue,
  onLog: (e) => { try { fs.appendFileSync(FILES.mails, JSON.stringify(e) + '\n', { mode: 0o600 }); } catch (_) { /* */ } log(`E-Mail „${e.template}“ an ${e.to}: ${e.ok ? 'versendet' : 'fehlgeschlagen – ' + e.error}`); },
});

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
  fs.mkdirSync(tenantDir(t), { recursive: true, mode: 0o700 });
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
    if (p.restarts > 5) { p.lastError = p.lastError || 'Startet wiederholt nicht. Siehe Protokoll des Kunden.'; return; }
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

const urls = (t) => { const host = config.publicHost || 'SERVER-IP'; return { url: `http://${host}:${t.port}`, adminUrl: `http://${host}:${t.port}/admin` }; };
function readLicenseKey(t) { try { return fs.readFileSync(path.join(tenantDir(t), 'config', 'license.key'), 'utf8').trim(); } catch (_) { return ''; } }
function readLicense(t) {
  const key = readLicenseKey(t);
  if (!key) return null;
  const r = verifyLicense(key);
  return r.data ? { valid: r.valid, error: r.error || '', id: r.data.id, licensee: r.data.licensee, edition: r.data.edition, max: r.data.maxParticipants || null, expires: r.data.expires || null } : { valid: false, error: r.error };
}
function tenantView(t) {
  const p = procs.get(t.id) || {};
  return {
    id: t.id, name: t.name, contact: t.contact || '', email: t.email || '', phone: t.phone || '', port: t.port, enabled: t.enabled,
    createdAt: t.createdAt, note: t.note || '', lastMailAt: t.lastMailAt || null,
    ...urls(t),
    running: !!(p.child && p.status && p.status.running), starting: !!(p.child && !(p.status && p.status.running)),
    online: p.status ? p.status.online : 0, event: p.status ? p.status.event : '',
    participants: p.status && p.status.counts ? p.status.counts.participants : null,
    dbOk: p.status && p.status.database ? p.status.database.ok : null,
    lastBackupAt: p.status && p.status.database ? p.status.database.lastBackupAt : null,
    lastError: p.lastError || '',
    license: readLicense(t),
  };
}
const findTenant = (id) => { const t = tenants.find((x) => x.id === id); if (!t) throw new HubError(404, 'Kunde nicht gefunden'); return t; };

// ---------------------------------------------------------------- Lizenzen
let licStore = readJson(FILES.licStore, null);
if (!licStore) {
  // Übernahme der bisherigen CSV-Liste (ohne Schlüssel)
  licStore = [];
  try {
    fs.readFileSync(FILES.licenses, 'utf8').trim().split('\n').slice(1).filter(Boolean).forEach((r) => {
      const [id, name, email, edition, max, issued, expires] = r.split(';');
      licStore.push({ id, licensee: name, email: email || '', edition, max: max ? Number(max) : null, issued, expires: expires || null, key: '', tenantId: '' });
    });
  } catch (_) { /* keine alte Liste */ }
  writeJson(FILES.licStore, licStore);
}
const saveLic = () => writeJson(FILES.licStore, licStore);

function issueLicense({ name, email, edition, max, expires, tenantId }) {
  if (!fs.existsSync(FILES.key)) throw new HubError(409, 'Der private Lizenzschlüssel ist noch nicht hinterlegt (Einstellungen → Lizenzschlüssel).');
  const licensee = str(name, 120);
  if (!licensee) throw new HubError(400, 'Bitte einen Lizenznehmer angeben.');
  if (expires && !/^\d{4}-\d{2}-\d{2}$/.test(expires)) throw new HubError(400, 'Ablaufdatum im Format JJJJ-MM-TT.');
  if (!isEmail(str(email, 120))) throw new HubError(400, 'Ungültige E-Mail-Adresse.');
  const m = max ? Number(max) : null;
  if (max && (!Number.isInteger(m) || m < 1 || m > 1000000)) throw new HubError(400, 'Maximale Teilnehmerzahl muss eine ganze Zahl ≥ 1 sein.');
  const data = {
    id: crypto.randomBytes(6).toString('hex').toUpperCase(),
    licensee,
    email: email ? str(email, 120) : undefined,
    edition: edition ? str(edition, 40) : 'Pro',
    maxParticipants: m || undefined,
    issued: new Date().toISOString().slice(0, 10),
    expires: expires || undefined,
  };
  const key = signLicense(data, fs.readFileSync(FILES.key, 'utf8'));
  const check = verifyLicense(key);
  if (!check.valid) throw new HubError(409, 'Der hinterlegte private Schlüssel passt nicht zum Programm: ' + check.error);
  // CSV bleibt als einfache Liste für Tabellenprogramme erhalten
  if (!fs.existsSync(FILES.licenses)) fs.writeFileSync(FILES.licenses, 'Nr;Kunde;E-Mail;Edition;Max;Ausgestellt;Gültig bis\n', { mode: 0o600 });
  const csv = (v) => String(v == null ? '' : v).replace(/[;\r\n]/g, ' ');
  fs.appendFileSync(FILES.licenses, [data.id, data.licensee, data.email, data.edition, m, data.issued, data.expires].map(csv).join(';') + '\n');
  licStore.push({ id: data.id, licensee, email: data.email || '', edition: data.edition, max: m, issued: data.issued, expires: data.expires || null, key, tenantId: tenantId || '' });
  saveLic();
  return { key, data };
}
const licView = (l) => ({ ...l, key: undefined, hasKey: !!l.key, tenantName: l.tenantId ? (tenants.find((t) => t.id === l.tenantId) || {}).name || '' : '', daysLeft: l.expires ? daysUntil(l.expires) : null, revoked: !!l.revoked });
const licFile = (data) => `${String(data.licensee).replace(/[^A-Za-z0-9ÄÖÜäöüß_-]+/g, '_')}.emlicense`;

// ---------------------------------------------------------------- E-Mail-Inhalte
function mailVars(t, extra = {}) {
  const u = t ? urls(t) : {};
  return {
    kunde: t ? t.name : extra.lizenznehmer || '',
    anrede_name: (t && t.contact) || 'zusammen',
    ansprechpartner: (t && t.contact) || '',
    teilnehmer_url: u.url || '', admin_url: u.adminUrl || '',
    firma: config.company.name || '', absender: config.company.owner || config.company.name || '',
    ...extra,
  };
}
function licVars(l, key) {
  const max = l.max || l.maxParticipants;
  return {
    lizenz_nr: l.id, lizenznehmer: l.licensee, edition: l.edition || 'Pro',
    max_teilnehmer: max ? `bis ${max}` : 'unbegrenzt',
    gueltig_bis: fmtDate(l.expires), lizenzschluessel: key || '',
    tage: l.expires ? Math.max(0, daysUntil(l.expires)) : '',
  };
}
const SAMPLE = {
  kunde: 'Musterveranstaltungen GmbH', anrede_name: 'Frau Muster', ansprechpartner: 'Frau Muster',
  teilnehmer_url: 'http://85.214.10.20:4001', admin_url: 'http://85.214.10.20:4001/admin', admin_code: 'Xk7pQ2mR9vTa',
  lizenz_zeile: 'Lizenz: Pro, bis 500 Teilnehmer, gültig bis 31.12.2027.', lizenz_nr: '3F9A1C2B7D4E', lizenznehmer: 'Musterveranstaltungen GmbH',
  edition: 'Pro', max_teilnehmer: 'bis 500', gueltig_bis: '31.12.2027', lizenzschluessel: 'EM1.eyJpZCI6IjNGOUExQzJCN0Q0RSIsImxpY2Vuc2VlIjoiTXVzdGVyIn0.c2lnbmF0dXJlLWJlaXNwaWVsLW51ci16dXItdm9yc2NoYXU', tage: 30,
};

const touch = (t) => { if (t) { t.lastMailAt = Date.now(); saveTenants(); } };
async function sendAccessMail(t, adminCode, context) {
  const lic = readLicense(t);
  const line = lic && lic.valid ? `Lizenz: ${lic.edition || 'Pro'}${lic.max ? `, bis ${lic.max} Teilnehmer` : ''}, gültig bis ${fmtDate(lic.expires)}.` : 'Ihr Bereich läuft derzeit als Testversion mit bis zu 10 Teilnehmern. Sobald Ihre Lizenz eingespielt ist, gilt die volle Teilnehmerzahl.';
  const r = await mailer.send({ to: t.email, template: 'zugang', vars: mailVars(t, { admin_code: adminCode, lizenz_zeile: line }), context: context || t.name });
  if (r.ok) touch(t);
  return r;
}
async function sendLicenseMail(l, key, to, t) {
  const r = await mailer.send({
    to, template: 'lizenz', vars: mailVars(t, licVars(l, key)), context: l.licensee,
    attachments: [{ filename: licFile(l), content: key + '\n', contentType: 'text/plain' }],
  });
  if (r.ok) touch(t);
  return r;
}

// ---------------------------------------------------------------- Automatische Erinnerungen
const reminders = readJson(FILES.reminders, {}); // licenseId -> [gesendete Tagesstufen]
async function runReminders() {
  const c = mailer.cfg();
  if (!c.remindersEnabled || !mailer.configured()) return;
  const stages = (c.reminderDays || [30, 7]).map(Number).filter((n) => n > 0);
  const todo = [];
  // Lizenzen der Cloud-Kunden (aktuell eingespielt) und ausgestellte Lizenzen mit E-Mail
  for (const t of tenants) {
    const l = readLicense(t);
    if (l && l.valid && l.expires && t.email) todo.push({ l, to: t.email, t });
  }
  for (const l of licStore) {
    if (l.revoked || !l.expires || !l.email || l.tenantId) continue;
    todo.push({ l, to: l.email, t: null });
  }
  for (const { l, to, t } of todo) {
    const left = daysUntil(l.expires);
    if (left < 0) continue;
    const due = stages.filter((s) => left <= s);
    if (!due.length) continue;
    const sent = reminders[l.id] || [];
    if (due.every((s) => sent.includes(s))) continue;
    const r = await mailer.send({ to, template: 'erinnerung', vars: mailVars(t, licVars(l)), context: `${l.licensee} (automatisch)` });
    if (r.ok) { reminders[l.id] = Array.from(new Set(sent.concat(due))); writeJson(FILES.reminders, reminders); touch(t); }
  }
}

// ---------------------------------------------------------------- Anmeldung
const sessions = new Map(); // tokenHash -> { exp, created, seen, ip, ua }
const loginLimiter = new sec.RateLimiter({ windowMs: 10 * 60000, max: 8 });
const COOKIE = 'emhub';
const MAX_SESSION = 24 * 3600000;
const sessionMs = () => (Number(config.security.sessionHours) || 8) * 3600000;
function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach((c) => { const i = c.indexOf('='); if (i > 0) out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim()); });
  return out;
}
const tokenHash = (req) => { const tok = parseCookies(req)[COOKIE]; return tok ? crypto.createHash('sha256').update(tok).digest('hex') : ''; };
function authed(req) {
  const h = tokenHash(req);
  if (!h) return false;
  const s = sessions.get(h);
  if (!s || s.exp < Date.now() || s.created + MAX_SESSION < Date.now()) { sessions.delete(h); return false; }
  s.exp = Date.now() + sessionMs();
  s.seen = Date.now();
  return true;
}

// ---------------------------------------------------------------- Web
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', false);
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()', 'Cross-Origin-Opener-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-src 'self' blob:; frame-ancestors 'self'; base-uri 'none'; form-action 'self'",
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
    res.status(st).json({ error: st >= 500 ? 'Interner Fehler' : e.message, code: e.code });
  }
};
// Schutz gegen fremde Seiten: schreibende Anfragen nur mit eigenem Header
api.use((req, res, next) => {
  if (req.method !== 'GET' && req.get('x-hub') !== '1') return res.status(403).json({ error: 'Nicht erlaubt' });
  next();
});

api.get('/session', wrap((req) => ({ loggedIn: authed(req), configured: !!config.passwordHash, twoFactor: !!config.security.totpEnabled, company: config.company.name })));
api.post('/login', wrap((req, res) => {
  if (!config.passwordHash) throw new HubError(409, 'Es ist noch kein Passwort gesetzt. Auf dem Server ausführen: node cloud/hub.js --set-password');
  // Nur Fehlversuche zählen: nach 8 Fehlversuchen in 10 Minuten wird die Adresse gesperrt
  const ip = clientIp(req);
  if ((loginLimiter.hits.get(ip) || []).filter((x) => Date.now() - x < loginLimiter.windowMs).length >= loginLimiter.max) throw new HubError(429, 'Zu viele Fehlversuche. Bitte in 10 Minuten erneut versuchen.');
  const b = req.body || {};
  if (!sec.verifySecret(String(b.password || ''), config.passwordHash)) { loginLimiter.hit(ip); audit(req, 'Anmeldung fehlgeschlagen', 'Passwort falsch'); throw new HubError(403, 'Passwort falsch'); }
  if (config.security.totpEnabled) {
    if (!b.code) throw new HubError(401, 'Bitte den Code aus deiner Authenticator-App eingeben.', 'TOTP_REQUIRED');
    const step = totp.verify(config.security.totpSecret, b.code, config.security.totpLast);
    if (step < 0) { loginLimiter.hit(ip); audit(req, 'Anmeldung fehlgeschlagen', 'Bestätigungscode falsch'); throw new HubError(403, 'Der Code ist falsch oder abgelaufen.', 'TOTP_REQUIRED'); }
    config.security.totpLast = step; saveConfig();
  }
  const tok = crypto.randomBytes(32).toString('base64url');
  sessions.set(crypto.createHash('sha256').update(tok).digest('hex'), { exp: Date.now() + sessionMs(), created: Date.now(), seen: Date.now(), ip: clientIp(req), ua: str(req.get('user-agent'), 160) });
  res.set('Set-Cookie', `${COOKIE}=${tok}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${24 * 3600}`);
  audit(req, 'Anmeldung');
  return { ok: true };
}));
api.post('/logout', wrap((req, res) => {
  sessions.delete(tokenHash(req));
  res.set('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`);
}));
api.use((req, res, next) => (authed(req) ? next() : res.status(401).json({ error: 'Bitte anmelden' })));

// ------------------------------------------------ Übersicht
function system() {
  let disk = null;
  try { const s = fs.statfsSync(DATA); disk = { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch (_) { /* */ }
  return { uptime: os.uptime(), load: os.loadavg()[0], cpus: os.cpus().length, memFree: os.freemem(), memTotal: os.totalmem(), disk, hubSince: process.uptime(), node: process.version };
}
api.get('/dashboard', wrap(() => {
  const ts = tenants.map(tenantView);
  const expiring = [];
  ts.forEach((t) => { if (t.license && t.license.valid && t.license.expires) expiring.push({ kind: 'Cloud', name: t.name, id: t.license.id, expires: t.license.expires, daysLeft: daysUntil(t.license.expires), tenantId: t.id }); });
  licStore.filter((l) => !l.tenantId && l.expires && !l.revoked).forEach((l) => expiring.push({ kind: 'Windows', name: l.licensee, id: l.id, expires: l.expires, daysLeft: daysUntil(l.expires) }));
  const mails = readJsonl(FILES.mails);
  const since = Date.now() - 30 * 86400000;
  return {
    tenants: ts.length, running: ts.filter((t) => t.running).length, online: ts.reduce((a, t) => a + (t.online || 0), 0),
    errors: ts.filter((t) => t.lastError).map((t) => ({ id: t.id, name: t.name, error: t.lastError })),
    licenses: licStore.length, licensed: ts.filter((t) => t.license && t.license.valid).length,
    expiring: expiring.filter((e) => e.daysLeft <= 60).sort((a, b) => a.daysLeft - b.daysLeft),
    mail: { configured: mailer.configured(), sent30: mails.filter((m) => m.ok && m.at > since).length, failed30: mails.filter((m) => !m.ok && m.at > since).length },
    recent: readJsonl(FILES.audit).slice(-8).reverse(),
    setup: { publicHost: !!config.publicHost, key: fs.existsSync(FILES.key), mail: mailer.configured(), twoFactor: !!config.security.totpEnabled },
    system: system(),
  };
}));

// ------------------------------------------------ Kunden
api.get('/overview', wrap(() => ({
  publicHost: config.publicHost, hubPort: config.port, portFrom: config.portFrom, portTo: config.portTo,
  keyPresent: fs.existsSync(FILES.key), mailConfigured: mailer.configured(), autoWelcome: mailer.cfg().autoWelcome,
  tenants: tenants.map(tenantView),
})));

api.post('/tenants', wrap(async (req) => {
  const b = req.body || {};
  const name = str(b.name, 80);
  if (!name) throw new HubError(400, 'Bitte einen Kundennamen angeben (max. 80 Zeichen).');
  const email = str(b.email, 120);
  if (!isEmail(email)) throw new HubError(400, 'Ungültige E-Mail-Adresse.');
  const port = b.port ? Number(b.port) : freePort();
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new HubError(400, 'Ungültiger Port');
  if (port === config.port || tenants.some((t) => t.port === port)) throw new HubError(409, `Port ${port} ist bereits vergeben`);
  const t = {
    id: crypto.randomBytes(5).toString('hex'), name, contact: str(b.contact, 80), email, phone: str(b.phone, 40),
    note: str(b.note, 1000), port, enabled: true, createdAt: Date.now(),
  };
  fs.mkdirSync(path.join(tenantDir(t), 'config'), { recursive: true, mode: 0o700 });
  let license = null;
  if (b.license && b.license.issue) {
    license = issueLicense({ name: b.license.licensee || name, email, edition: b.license.edition, max: b.license.max, expires: b.license.expires, tenantId: t.id });
    fs.writeFileSync(path.join(tenantDir(t), 'config', 'license.key'), license.key + '\n', { mode: 0o600 });
  }
  tenants.push(t);
  saveTenants();
  const adminCode = randomCode(12);
  startTenant(t, { adminCode });
  audit(req, 'Kunde angelegt', `${name} (Port ${port})${license ? `, Lizenz ${license.data.id}` : ''}`);
  let mail = null;
  if (b.sendMail && email) mail = await sendAccessMail(t, adminCode, name);
  return { tenant: tenantView(t), adminCode, license: license ? license.data : null, mail };
}));

api.put('/tenants/:id', wrap((req) => {
  const t = findTenant(req.params.id);
  const b = req.body || {};
  if (b.name !== undefined) { const n = str(b.name, 80); if (!n) throw new HubError(400, 'Ungültiger Name'); t.name = n; }
  if (b.email !== undefined && !isEmail(str(b.email, 120))) throw new HubError(400, 'Ungültige E-Mail-Adresse.');
  for (const [k, max] of [['contact', 80], ['email', 120], ['phone', 40], ['note', 1000]]) if (b[k] !== undefined) t[k] = str(b[k], max);
  saveTenants();
  audit(req, 'Kundendaten geändert', t.name);
  return { tenant: tenantView(t) };
}));

api.post('/tenants/:id/:action(start|stop|restart)', wrap(async (req) => {
  const t = findTenant(req.params.id);
  const act = req.params.action;
  if (act === 'stop') { t.enabled = false; saveTenants(); await stopTenant(t); }
  else { t.enabled = true; saveTenants(); const p = procs.get(t.id); if (p) { p.restarts = 0; p.lastError = ''; } if (act === 'restart') await restartTenant(t); else startTenant(t); }
  audit(req, { start: 'Kunde gestartet', stop: 'Kunde gestoppt', restart: 'Kunde neu gestartet' }[act], t.name);
  return { tenant: tenantView(t) };
}));

api.post('/tenants/:id/admin-code', wrap(async (req) => {
  const t = findTenant(req.params.id);
  const b = req.body || {};
  const adminCode = randomCode(12);
  t.enabled = true; saveTenants();
  await restartTenant(t, { adminCode });
  audit(req, 'Neuer Admin-Code vergeben', t.name);
  let mail = null;
  if (b.sendMail && t.email) {
    mail = b.template === 'zugang' ? await sendAccessMail(t, adminCode)
      : await mailer.send({ to: t.email, template: 'admincode', vars: mailVars(t, { admin_code: adminCode }), context: t.name });
    if (mail.ok) touch(t);
  }
  return { adminCode, tenant: tenantView(t), mail };
}));

api.post('/tenants/:id/license', wrap(async (req) => {
  const t = findTenant(req.params.id);
  const b = req.body || {};
  let key;
  let data;
  if (b.remove) {
    try { fs.unlinkSync(path.join(tenantDir(t), 'config', 'license.key')); } catch (_) { /* */ }
    audit(req, 'Lizenz entfernt', t.name);
  } else if (b.key) {
    const r = verifyLicense(String(b.key));
    if (!r.valid) throw new HubError(400, r.error);
    key = String(b.key).replace(/\s+/g, ''); data = r.data;
    audit(req, 'Lizenz eingespielt', `${t.name}, Nr. ${data.id}`);
  } else {
    ({ key, data } = issueLicense({ name: b.licensee || t.name, email: t.email, edition: b.edition, max: b.max, expires: b.expires, tenantId: t.id }));
    audit(req, 'Lizenz ausgestellt', `${t.name}, Nr. ${data.id}`);
  }
  if (key) { fs.mkdirSync(path.join(tenantDir(t), 'config'), { recursive: true }); fs.writeFileSync(path.join(tenantDir(t), 'config', 'license.key'), key + '\n', { mode: 0o600 }); }
  if (t.enabled) await restartTenant(t);
  let mail = null;
  if (key && b.sendMail && t.email) mail = await sendLicenseMail(data, key, t.email, t);
  return { tenant: tenantView(t), license: data || null, mail };
}));

api.post('/tenants/:id/mail', wrap(async (req) => {
  const t = findTenant(req.params.id);
  const b = req.body || {};
  if (!t.email) throw new HubError(400, 'Für diesen Kunden ist keine E-Mail-Adresse hinterlegt.');
  let r;
  if (b.template === 'lizenz') {
    const key = readLicenseKey(t);
    const l = readLicense(t);
    if (!key || !l) throw new HubError(400, 'Dieser Kunde hat keine Lizenz.');
    r = await sendLicenseMail(l, key, t.email, t);
  } else if (b.template === 'frei') {
    if (!str(b.subject, 200) || !str(b.body, 10000)) throw new HubError(400, 'Bitte Betreff und Text angeben.');
    r = await mailer.send({ to: t.email, template: 'frei', vars: mailVars(t), override: { subject: str(b.subject, 200), body: str(b.body, 10000) }, context: t.name });
    if (r.ok) touch(t);
  } else throw new HubError(400, 'Unbekannte Vorlage');
  audit(req, 'E-Mail an Kunden', `${t.name}: ${r.subject || b.template}${r.ok ? '' : ' (fehlgeschlagen)'}`);
  return { mail: r };
}));

api.post('/tenants/:id/delete', wrap(async (req) => {
  const t = findTenant(req.params.id);
  if (str((req.body || {}).confirm, 200) !== t.name) throw new HubError(400, 'Zur Bestätigung den Kundennamen exakt eingeben.');
  t.enabled = false;
  await stopTenant(t);
  // Nicht endgültig löschen: Daten kommen in den Papierkorb
  const trash = path.join(DATA, 'papierkorb');
  fs.mkdirSync(trash, { recursive: true, mode: 0o700 });
  const dest = path.join(trash, `${new Date().toISOString().replace(/[:.]/g, '-')}_${t.id}`);
  try { fs.renameSync(tenantDir(t), dest); fs.writeFileSync(path.join(dest, 'kunde.json'), JSON.stringify(t, null, 2), { mode: 0o600 }); } catch (e) { log('Verschieben fehlgeschlagen: ' + e.message); }
  tenants = tenants.filter((x) => x.id !== t.id);
  procs.delete(t.id);
  saveTenants();
  audit(req, 'Kunde entfernt', `${t.name} (Daten im Papierkorb)`);
}));

/** Auskunft nach Art. 15 DSGVO: alle hier gespeicherten Daten zu einem Kunden. */
api.get('/tenants/:id/export', wrap((req) => {
  const t = findTenant(req.params.id);
  const same = (a, b) => a && b && a.toLowerCase() === b.toLowerCase();
  audit(req, 'Datenauskunft erstellt', t.name);
  return {
    erstellt: new Date().toISOString(), verantwortlicher: config.company,
    kunde: { name: t.name, ansprechpartner: t.contact, email: t.email, telefon: t.phone, notiz: t.note, angelegt: new Date(t.createdAt).toISOString(), port: t.port },
    lizenzen: licStore.filter((l) => l.tenantId === t.id || same(l.email, t.email)).map((l) => ({ nr: l.id, lizenznehmer: l.licensee, email: l.email, edition: l.edition, max: l.max, ausgestellt: l.issued, gueltigBis: l.expires })),
    emails: readJsonl(FILES.mails).filter((m) => same(m.to, t.email)).map((m) => ({ am: new Date(m.at).toISOString(), betreff: m.subject, erfolgreich: m.ok })),
    hinweis: 'Die Inhalte der Veranstaltung (Teilnehmer, Nachrichten usw.) liegen im Bereich des Kunden selbst und können dort im Admin-Bereich exportiert werden.',
  };
}));

api.get('/tenants/:id/qr', wrap(async (req) => {
  const t = findTenant(req.params.id);
  const v = urls(t);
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

// ------------------------------------------------ Lizenzen
api.get('/licenses', wrap(() => ({ licenses: licStore.slice().reverse().map(licView), keyPresent: fs.existsSync(FILES.key), mailConfigured: mailer.configured() })));
api.post('/licenses', wrap(async (req) => {
  const b = req.body || {};
  const { key, data } = issueLicense(b);
  audit(req, 'Lizenz ausgestellt', `${data.licensee}, Nr. ${data.id}`);
  let mail = null;
  if (b.sendMail && data.email) mail = await sendLicenseMail(data, key, data.email, null);
  return { key, data, file: licFile(data), mail };
}));
const findLic = (id) => { const l = licStore.find((x) => x.id === id); if (!l) throw new HubError(404, 'Lizenz nicht gefunden'); return l; };
api.get('/licenses/:id/key', wrap((req) => {
  const l = findLic(req.params.id);
  if (!l.key) throw new HubError(404, 'Für diese (ältere) Lizenz ist kein Schlüssel gespeichert.');
  audit(req, 'Lizenzschlüssel abgerufen', `Nr. ${l.id}`);
  return { key: l.key, file: licFile(l) };
}));
api.post('/licenses/:id/mail', wrap(async (req) => {
  const l = findLic(req.params.id);
  if (!l.key) throw new HubError(404, 'Für diese (ältere) Lizenz ist kein Schlüssel gespeichert.');
  const to = str((req.body || {}).to, 120) || l.email;
  if (!to || !isEmail(to)) throw new HubError(400, 'Bitte eine gültige E-Mail-Adresse angeben.');
  const t = l.tenantId ? tenants.find((x) => x.id === l.tenantId) : null;
  const r = await sendLicenseMail(l, l.key, to, t || null);
  audit(req, 'Lizenz per E-Mail gesendet', `Nr. ${l.id} an ${to}${r.ok ? '' : ' (fehlgeschlagen)'}`);
  return { mail: r };
}));
api.post('/licenses/:id/revoke', wrap((req) => {
  const l = findLic(req.params.id);
  l.revoked = !l.revoked; saveLic();
  audit(req, l.revoked ? 'Lizenz als zurückgezogen markiert' : 'Lizenz wieder als aktiv markiert', `Nr. ${l.id}`);
  return { license: licView(l) };
}));

// ------------------------------------------------ E-Mail
api.get('/mail', wrap(() => {
  const c = mailer.cfg();
  return { settings: { ...c, pass: undefined, passSet: !!c.pass, phpToken: undefined, dkim: undefined, templates: undefined }, configured: mailer.configured(), templates: mailer.templates(), pending: mailer.pending().length };
}));
api.put('/mail', wrap((req) => {
  const b = req.body || {};
  const m = config.mail;
  for (const [k, max] of [['host', 200], ['user', 200], ['fromName', 80], ['fromEmail', 120], ['replyTo', 120], ['adminEmail', 120]]) if (b[k] !== undefined) m[k] = str(b[k], max);
  for (const k of ['fromEmail', 'replyTo', 'adminEmail']) if (!isEmail(m[k])) throw new HubError(400, 'Ungültige E-Mail-Adresse.');
  if (m.host && !/^[a-zA-Z0-9.-]+$/.test(m.host)) throw new HubError(400, 'Ungültiger SMTP-Server.');
  if (b.method !== undefined) m.method = ['smtp', 'direct'].includes(b.method) ? b.method : 'php';
  if (b.phpUrl !== undefined) {
    const u = str(b.phpUrl, 300);
    if (u) {
      let url;
      try { url = new URL(/^https?:\/\//i.test(u) ? u : 'https://' + u); } catch (_) { throw new HubError(400, 'Ungültige Adresse der PHP-Datei.'); }
      const local = ['localhost', '127.0.0.1'].includes(url.hostname);
      if (url.protocol !== 'https:' && !local) throw new HubError(400, 'Die Adresse der PHP-Datei muss mit https:// beginnen.');
      if (url.username || url.password) throw new HubError(400, 'Ungültige Adresse der PHP-Datei.');
      m.phpUrl = url.href;
    } else m.phpUrl = '';
  }
  if (b.port !== undefined) { const p = Number(b.port); if (!Number.isInteger(p) || p < 1 || p > 65535) throw new HubError(400, 'Ungültiger Port'); m.port = p; }
  if (b.security !== undefined) m.security = ['ssl', 'starttls'].includes(b.security) ? b.security : 'ssl';
  if (b.pass) m.pass = String(b.pass).slice(0, 300);
  for (const k of ['bccAdmin', 'autoWelcome', 'remindersEnabled']) if (b[k] !== undefined) m[k] = !!b[k];
  if (b.reminderDays !== undefined) m.reminderDays = String(b.reminderDays).split(/[,;\s]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0 && n <= 365).slice(0, 5);
  saveConfig();
  audit(req, 'E-Mail-Einstellungen geändert');
}));
api.get('/mail/php-script', (req, res) => {
  audit(req, 'PHP-Datei für den E-Mail-Versand heruntergeladen');
  res.setHeader('content-type', 'application/octet-stream');
  res.setHeader('content-disposition', 'attachment; filename="em-mail.php"');
  res.setHeader('cache-control', 'no-store');
  res.end(phpScript(config.mail.phpToken));
});
api.get('/mail/dns', wrap(async () => {
  const c = mailer.cfg();
  if (!c.fromEmail) throw new HubError(400, 'Bitte zuerst eine Absenderadresse eintragen und speichern.');
  if (!config.publicHost) throw new HubError(400, 'Bitte zuerst die öffentliche Adresse des Servers eintragen (Einstellungen → Server).');
  await refreshHelo();
  const r = await dnsReport({ fromEmail: c.fromEmail, publicHost: config.publicHost, dkim: config.mail.dkim });
  return { ...r, helo: heloName, pending: mailer.pending() };
}));
api.post('/mail/php-token', wrap((req) => {
  config.mail.phpToken = crypto.randomBytes(32).toString('hex');
  saveConfig();
  audit(req, 'Neuer Schlüssel für den E-Mail-Versand erzeugt');
  return { ok: true };
}));
api.post('/mail/test', wrap(async (req) => {
  try { await mailer.verify(); } catch (e) { throw new HubError(400, (mailer.cfg().method === 'smtp' ? 'Verbindung zum Mailserver fehlgeschlagen: ' : 'Versand über die Website nicht möglich: ') + e.message); }
  const to = str((req.body || {}).to, 120) || mailer.cfg().adminEmail || mailer.cfg().fromEmail;
  const r = await mailer.send({ to, template: 'frei', vars: mailVars(null, { anrede_name: config.company.owner || 'zusammen' }), override: { subject: 'Testnachricht aus der Kundenverwaltung', body: 'Guten Tag {{anrede_name}},\n\ndiese Testnachricht bestätigt, dass der E-Mail-Versand der Event-Manager-Kundenverwaltung funktioniert.' }, context: 'Test' });
  if (!r.ok) throw new HubError(400, r.error);
  audit(req, 'Test-E-Mail gesendet', to);
  return { ok: true, to, queued: !!r.queued, note: r.queued ? r.error : '' };
}));
api.put('/mail/templates/:id', wrap((req) => {
  const id = req.params.id;
  try { mailer.template(id); } catch (_) { throw new HubError(404, 'Vorlage nicht gefunden'); }
  const b = req.body || {};
  config.mail.templates = config.mail.templates || {};
  if (b.reset) delete config.mail.templates[id];
  else config.mail.templates[id] = { subject: str(b.subject, 200), body: String(b.body || '').slice(0, 10000) };
  saveConfig();
  audit(req, b.reset ? 'E-Mail-Vorlage zurückgesetzt' : 'E-Mail-Vorlage geändert', mailer.TEMPLATES[id].label);
  return { template: mailer.template(id) };
}));
api.post('/mail/preview', wrap((req) => {
  const b = req.body || {};
  try { mailer.template(b.template); } catch (_) { throw new HubError(404, 'Vorlage nicht gefunden'); }
  const vars = { ...SAMPLE };
  if (b.tenantId) Object.assign(vars, mailVars(findTenant(b.tenantId)));
  const m = mailer.render(b.template, vars, b.subject || b.body ? { subject: b.subject, body: b.body } : undefined);
  return { subject: m.subject, html: m.html };
}));
api.get('/mails', wrap(() => ({ mails: readJsonl(FILES.mails).slice(-300).reverse(), days: config.privacy.mailLogDays })));

// ------------------------------------------------ Protokoll
api.get('/audit', wrap(() => ({ entries: readJsonl(FILES.audit).slice(-500).reverse(), days: config.privacy.auditDays })));

// ------------------------------------------------ Einstellungen
api.get('/settings', wrap(() => ({
  publicHost: config.publicHost, portFrom: config.portFrom, portTo: config.portTo, hubPort: config.port, keyPresent: fs.existsSync(FILES.key),
  company: config.company, privacy: config.privacy, sessionHours: config.security.sessionHours,
})));
api.put('/settings', wrap((req) => {
  const b = req.body || {};
  if (b.publicHost !== undefined) {
    const h = str(b.publicHost, 253);
    if (h && !/^[a-zA-Z0-9.-]{1,253}$/.test(h)) throw new HubError(400, 'Ungültige Adresse (IP oder Domain ohne http://)');
    config.publicHost = h;
  }
  if (b.company) {
    for (const [k, max] of [['name', 100], ['owner', 100], ['street', 100], ['zip', 12], ['city', 80], ['email', 120], ['phone', 40], ['web', 120]]) if (b.company[k] !== undefined) config.company[k] = str(b.company[k], max);
    if (!isEmail(config.company.email)) throw new HubError(400, 'Ungültige E-Mail-Adresse.');
  }
  if (b.privacy) {
    const n = (v, min, max) => Math.min(max, Math.max(min, Math.round(Number(v) || min)));
    if (b.privacy.auditDays !== undefined) config.privacy.auditDays = n(b.privacy.auditDays, 7, 730);
    if (b.privacy.mailLogDays !== undefined) config.privacy.mailLogDays = n(b.privacy.mailLogDays, 7, 1095);
  }
  if (b.sessionHours !== undefined) config.security.sessionHours = Math.min(24, Math.max(1, Math.round(Number(b.sessionHours) || 8)));
  saveConfig();
  prune();
  audit(req, 'Einstellungen geändert');
  return { ok: true };
}));
api.post('/settings/key', wrap((req) => {
  const pem = str((req.body || {}).pem, 5000);
  if (!/^-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----$/.test(pem)) throw new HubError(400, 'Das ist kein privater Schlüssel im PEM-Format.');
  let ok = false;
  try {
    const probe = signLicense({ id: 'PROBE', licensee: 'Probe', issued: '2000-01-01' }, pem);
    ok = verifyLicense(probe).valid;
  } catch (_) { ok = false; }
  if (!ok) throw new HubError(400, 'Dieser Schlüssel passt nicht zum Programm. Lizenzen wären damit ungültig.');
  fs.writeFileSync(FILES.key, pem + '\n', { mode: 0o600 });
  audit(req, 'Privater Lizenzschlüssel hinterlegt');
}));

// ------------------------------------------------ Sicherheit
api.get('/security', wrap((req) => {
  const mine = tokenHash(req);
  return {
    twoFactor: !!config.security.totpEnabled, sessionHours: config.security.sessionHours,
    sessions: Array.from(sessions.entries()).filter(([, s]) => s.exp > Date.now()).map(([h, s]) => ({ current: h === mine, created: s.created, seen: s.seen, ip: s.ip, ua: s.ua })),
  };
}));
api.post('/security/password', wrap((req) => {
  const b = req.body || {};
  if (!sec.verifySecret(String(b.current || ''), config.passwordHash)) throw new HubError(403, 'Aktuelles Passwort falsch');
  if (String(b.next || '').length < 10) throw new HubError(400, 'Das neue Passwort braucht mindestens 10 Zeichen.');
  config.passwordHash = sec.hashSecret(String(b.next));
  saveConfig();
  sessions.clear();
  audit(req, 'Passwort geändert', 'alle Sitzungen beendet');
}));
let pendingTotp = null;
api.post('/security/2fa/setup', wrap(async () => {
  pendingTotp = { secret: totp.newSecret(), exp: Date.now() + 10 * 60000 };
  const u = totp.uri(pendingTotp.secret, config.company.name || 'Kundenverwaltung', 'Event Manager');
  return { secret: pendingTotp.secret.replace(/(.{4})/g, '$1 ').trim(), qr: await QRCode.toDataURL(u, { margin: 1, width: 260 }) };
}));
api.post('/security/2fa/enable', wrap((req) => {
  if (!pendingTotp || pendingTotp.exp < Date.now()) throw new HubError(400, 'Bitte die Einrichtung neu starten.');
  const step = totp.verify(pendingTotp.secret, (req.body || {}).code);
  if (step < 0) throw new HubError(400, 'Der Code stimmt nicht. Uhrzeit des Handys prüfen und erneut versuchen.');
  Object.assign(config.security, { totpEnabled: true, totpSecret: pendingTotp.secret, totpLast: step });
  pendingTotp = null;
  saveConfig();
  audit(req, 'Zwei-Faktor-Anmeldung eingeschaltet');
}));
api.post('/security/2fa/disable', wrap((req) => {
  const b = req.body || {};
  if (!sec.verifySecret(String(b.password || ''), config.passwordHash)) throw new HubError(403, 'Passwort falsch');
  if (totp.verify(config.security.totpSecret, b.code) < 0) throw new HubError(403, 'Der Code ist falsch.');
  Object.assign(config.security, { totpEnabled: false, totpSecret: '', totpLast: -1 });
  saveConfig();
  audit(req, 'Zwei-Faktor-Anmeldung ausgeschaltet');
}));
api.post('/security/logout-others', wrap((req) => {
  const mine = tokenHash(req);
  for (const h of Array.from(sessions.keys())) if (h !== mine) sessions.delete(h);
  audit(req, 'Andere Sitzungen beendet');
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
  const attrs = [{ name: 'commonName', value: 'Event Manager Kundenverwaltung' }, { name: 'organizationName', value: config.company.name || 'MOSI Media' }];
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

tenants.filter((t) => t.enabled).forEach((t) => startTenant(t));

// Stündlich: Erinnerungen verschicken, alte Protokolle löschen
const hourly = async () => { try { prune(); await runReminders(); } catch (e) { log('Automatik: ' + e.message); } };
const firstRun = setTimeout(hourly, 60000);
const hourlyTimer = setInterval(hourly, 3600000);

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  clearTimeout(firstRun);
  clearInterval(hourlyTimer);
  log('Kundenverwaltung wird beendet, Kunden-Server werden gesichert und gestoppt …');
  server.close();
  await Promise.all(tenants.map((t) => stopTenant(t)));
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
