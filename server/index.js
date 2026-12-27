'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const net = require('net');
const { EventEmitter } = require('events');
const express = require('express');
const { Server: IOServer } = require('socket.io');
const QRCode = require('qrcode');

const { Database } = require('./db');
const { Repo, mapMessage } = require('./repo');
const { Logger } = require('./logger');
const { BackupManager } = require('./backup');
const { MdnsResponder } = require('./mdns');
const { listIPv4, primaryIPv4 } = require('./network');
const sec = require('./security');
const { mountAdminRoutes } = require('./admin-routes');
const { schedulePdf, crewPdf } = require('./pdf');
const { mountFeatureRoutes } = require('./feature-routes');
const { LicenseManager } = require('./license');
const { DemoSimulation } = require('./demo');
const tlsCerts = require('./tls');

const MAX_MESSAGE_LENGTH = 1000;
const DEFAULT_CONFIG = {
  port: 3000,
  hostname: 'event-manager',
  mdns: true,
  preferredIp: '',
  backupIntervalMinutes: 15,
  backupKeep: 48,
  autoStart: false,
};

/**
 * Der Event-Manager-Server. Wird von der Desktop-Anwendung (Electron) eingebettet,
 * kann aber auch eigenständig mit Node.js laufen (server/standalone.js).
 */
class EventServer extends EventEmitter {
  constructor({ dataDir, publicDir, limits = {}, licensePublicKey }) {
    super();
    this.limits = limits;
    this.licensePublicKey = licensePublicKey;
    this.dataDir = dataDir;
    this.publicDir = publicDir || path.join(__dirname, 'public');
    this.paths = {
      database: path.join(dataDir, 'database'),
      backups: path.join(dataDir, 'backups'),
      config: path.join(dataDir, 'config'),
      logs: path.join(dataDir, 'logs'),
    };
    for (const p of Object.values(this.paths)) fs.mkdirSync(p, { recursive: true });
    this.dbFile = path.join(this.paths.database, 'eventmanager.sqlite');
    this.configFile = path.join(this.paths.config, 'config.json');
    this.logger = new Logger(this.paths.logs);
    this.httpServer = null; // lauschender Server (HTTP und HTTPS auf demselben Port)
    this.webServer = null; // HTTP-Verarbeitung (Express + Socket.IO)
    this.secureServer = null; // TLS-Verarbeitung, leitet an webServer weiter
    this.ca = null;
    this.serverCert = null;
    this.io = null;
    this.state = 'stopped'; // stopped | starting | running | stopping | error
    this.lastError = null;
    this.startedAt = null;
    this.online = new Map(); // participantId -> Set(socketId)
    this.adminSockets = new Set();
    this.connections = new Set();
    this.ipWatch = null;
    this.currentIps = [];
    this.mdns = null;
    this.joinLimiter = new sec.RateLimiter({ windowMs: 60000, max: limits.joinPerMinute || 12 });
    this.loginLimiter = new sec.RateLimiter({ windowMs: 5 * 60000, max: 8 });
    this.chatLimiter = new sec.RateLimiter({ windowMs: 10000, max: 6 });
    this.chatLimiterLong = new sec.RateLimiter({ windowMs: 60000, max: 25 });
    this.shiftLimiter = new sec.RateLimiter({ windowMs: 10000, max: 4 });
  }

  // ---- Initialisierung -----------------------------------------------------
  async init() {
    this.config = this.loadConfig();
    this.db = new Database({ file: this.dbFile, logger: this.logger });
    await this.db.open();
    this.repo = new Repo(this.db);
    this.repo.seedDefaults();
    this.license = new LicenseManager(this.paths.config, { publicKeyPem: this.licensePublicKey, trialMax: this.limits.trialMaxParticipants });
    this.demoSim = new DemoSimulation(this);
    this.backups = new BackupManager({ dir: this.paths.backups, db: this.db, logger: this.logger, keepAuto: this.config.backupKeep });
    try { this.backups.create('startup'); } catch (e) { this.logger.error('Startsicherung fehlgeschlagen: ' + e.message); }
    this.backups.schedule(this.config.backupIntervalMinutes);
    this.currentIps = listIPv4();
    try {
      this.ca = tlsCerts.loadOrCreateCa(this.paths.config, this.logger);
    } catch (e) { this.logger.error('HTTPS nicht verfügbar (Zertifikat): ' + e.message); this.ca = null; }
    this.ipWatch = setInterval(() => this.checkIpChange(), 5000);
    if (this.ipWatch.unref) this.ipWatch.unref();
    this.revalidateTimer = setInterval(() => this.revalidateSockets(), 30000);
    if (this.revalidateTimer.unref) this.revalidateTimer.unref();
    this.logger.info(`Event Manager initialisiert. Datenverzeichnis: ${this.dataDir}`);
    return this;
  }

  loadConfig() {
    let cfg = {};
    try { cfg = JSON.parse(fs.readFileSync(this.configFile, 'utf8')); } catch (_) { cfg = {}; }
    const merged = { ...DEFAULT_CONFIG, ...cfg };
    merged.port = Number(merged.port) || DEFAULT_CONFIG.port;
    this.writeConfig(merged);
    return merged;
  }

  writeConfig(cfg) {
    const tmp = this.configFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
    fs.renameSync(tmp, this.configFile);
  }

  updateConfig(patch) {
    const next = { ...this.config };
    if (patch.port !== undefined) next.port = sec.cleanInt(patch.port, { min: 1024, max: 65535, field: 'Port' });
    if (patch.hostname !== undefined) {
      const h = String(patch.hostname || '').trim().toLowerCase().replace(/\.local$/, '');
      if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(h)) throw new sec.ValidationError('Hostname: nur a–z, 0–9 und Bindestrich');
      next.hostname = h;
    }
    if (patch.mdns !== undefined) next.mdns = !!patch.mdns;
    if (patch.autoStart !== undefined) next.autoStart = !!patch.autoStart;
    if (patch.preferredIp !== undefined) next.preferredIp = String(patch.preferredIp || '');
    if (patch.backupIntervalMinutes !== undefined) next.backupIntervalMinutes = sec.cleanInt(patch.backupIntervalMinutes, { min: 0, max: 1440, field: 'Sicherungsintervall' });
    if (patch.backupKeep !== undefined) next.backupKeep = sec.cleanInt(patch.backupKeep, { min: 1, max: 1000, field: 'Anzahl Sicherungen' });
    const portChanged = next.port !== this.config.port;
    const mdnsChanged = next.hostname !== this.config.hostname || next.mdns !== this.config.mdns;
    this.config = next;
    this.writeConfig(next);
    this.backups.keepAuto = next.backupKeep;
    this.backups.schedule(next.backupIntervalMinutes);
    if (mdnsChanged && this.state === 'running') { this.restartMdns(); this.refreshServerCert(); }
    this.emitStatus();
    return { config: next, portChanged };
  }

  // ---- Admin-Ersteinrichtung ------------------------------------------------
  isAdminConfigured() { return this.repo.isAdminConfigured(); }

  setupAdmin(code) {
    if (this.repo.isAdminConfigured()) throw new sec.HttpError(409, 'Der Admin-Code ist bereits eingerichtet');
    const c = String(code || '');
    if (c.length < 6) throw new sec.ValidationError('Der Admin-Code muss mindestens 6 Zeichen lang sein');
    if (c.length > 128) throw new sec.ValidationError('Der Admin-Code ist zu lang');
    this.repo.setSetting('admin_hash', sec.hashSecret(c));
    this.repo.log('admin.setup', 'Admin-Code eingerichtet');
    this.db.saveNow();
    this.logger.info('Admin-Code wurde eingerichtet');
    this.emitStatus();
  }

  changeAdminCode(current, next) {
    if (!sec.verifySecret(current, this.repo.getSetting('admin_hash'))) throw new sec.HttpError(403, 'Der aktuelle Admin-Code ist falsch');
    const c = String(next || '');
    if (c.length < 6) throw new sec.ValidationError('Der neue Admin-Code muss mindestens 6 Zeichen lang sein');
    if (c.length > 128) throw new sec.ValidationError('Der neue Admin-Code ist zu lang');
    this.repo.setSetting('admin_hash', sec.hashSecret(c));
    this.db.run('DELETE FROM admin_sessions');
    this.repo.log('admin.code', 'Admin-Code geändert, alle Admin-Sitzungen beendet');
    this.db.saveNow();
    for (const s of this.adminSockets) s.disconnect(true);
  }

  // ---- Netzwerk ------------------------------------------------------------
  checkIpChange() {
    const next = listIPv4();
    const a = next.map((x) => x.address).join(',');
    const b = this.currentIps.map((x) => x.address).join(',');
    if (a !== b) {
      this.currentIps = next;
      this.logger.info(`Netzwerkänderung erkannt. IPv4: ${a || 'keine'}`);
      if (this.state === 'running') this.refreshServerCert();
      this.emitStatus();
    }
  }

  selectedIp() {
    const ips = this.currentIps.map((x) => x.address);
    if (this.config.preferredIp && ips.includes(this.config.preferredIp)) return this.config.preferredIp;
    return ips[0] || primaryIPv4();
  }

  urls() {
    const ip = this.selectedIp();
    const port = this.config.port;
    const portPart = port === 80 ? '' : `:${port}`;
    return {
      primary: `http://${ip}${portPart}`,
      secure: this.ca ? `https://${ip}:${port}` : null,
      admin: `http://${ip}${portPart}/admin`,
      local: `http://localhost${portPart}`,
      localAdmin: `http://localhost${portPart}/admin`,
      hostname: this.config.mdns ? `http://${this.config.hostname}.local${portPart}` : null,
      all: this.currentIps.map((x) => ({ ...x, url: `http://${x.address}${portPart}` })),
    };
  }

  async qrDataUrl(text) {
    return QRCode.toDataURL(text || this.urls().primary, { margin: 1, width: 420, errorCorrectionLevel: 'M', color: { dark: '#0b0b0c', light: '#ffffff' } });
  }

  restartMdns() {
    if (this.mdns) this.mdns.stop();
    this.mdns = null;
    if (this.config.mdns) {
      this.mdns = new MdnsResponder({ hostname: this.config.hostname, getIp: () => this.selectedIp(), logger: this.logger });
      this.mdns.start();
    }
  }

  // ---- Status --------------------------------------------------------------
  onlineCount() { return this.online.size; }

  status() {
    const counts = this.repo ? this.repo.counts() : {};
    return {
      state: this.state,
      running: this.state === 'running',
      lastError: this.lastError,
      startedAt: this.startedAt,
      port: this.config ? this.config.port : null,
      config: this.config,
      urls: this.config ? this.urls() : null,
      online: this.onlineCount(),
      adminOnline: this.adminSockets.size,
      counts,
      adminConfigured: this.repo ? this.repo.isAdminConfigured() : false,
      license: this.license ? this.license.info() : null,
      demo: this.repo ? { active: this.repo.getSetting('demo_active') === '1', simulating: !!(this.demoSim && this.demoSim.running) } : null,
      mdnsActive: !!(this.mdns && this.mdns.active),
      tls: this.tlsInfo(),
      event: this.repo ? this.repo.getEvent() : null,
      database: this.db ? {
        file: this.dbFile,
        size: this.db.sizeOnDisk(),
        lastSavedAt: this.db.lastSavedAt,
        dirty: this.db.dirty,
        error: this.db.lastError,
        ok: !!this.db.db && !this.db.lastError,
        lastBackupAt: this.backups ? this.backups.lastBackupAt : null,
        backupCount: this.backups ? this.backups.list().length : 0,
      } : null,
      dataDir: this.dataDir,
      serverTime: Date.now(),
    };
  }

  emitStatus() {
    if (this._statusTimer || this.closed) return;
    this._statusTimer = setTimeout(() => {
      this._statusTimer = null;
      if (this.closed || !this.db || !this.db.db) return;
      const st = this.status();
      this.emit('status', st);
      if (this.io) this.io.of('/admin').emit('stats', st);
    }, 100);
  }

  // ---- HTTPS ---------------------------------------------------------------
  makeServerCert() {
    const ips = this.currentIps.map((x) => x.address);
    const dnsNames = this.config.mdns ? [`${this.config.hostname}.local`] : [];
    const sc = tlsCerts.createServerCert(this.ca, { ips, dnsNames });
    this.serverCert = { ips: sc.ips, dnsNames: sc.dnsNames, createdAt: Date.now() };
    const skipped = ips.filter((ip) => !sc.ips.includes(ip));
    if (skipped.length) this.logger.warn(`HTTPS gilt nicht für öffentliche Adresse(n): ${skipped.join(', ')}`);
    return sc;
  }

  refreshServerCert() {
    if (!this.ca || !this.secureServer) return;
    try {
      const sc = this.makeServerCert();
      this.secureServer.setSecureContext({ key: sc.key, cert: sc.cert + this.ca.certPem });
      this.logger.info(`HTTPS-Zertifikat erneuert für: ${sc.ips.join(', ')}`);
    } catch (e) { this.logger.error('HTTPS-Zertifikat konnte nicht erneuert werden: ' + e.message); }
  }

  tlsInfo() {
    if (!this.ca) return null;
    if (!this._tlsInfo) this._tlsInfo = { name: tlsCerts.caName(this.ca), fingerprint: tlsCerts.fingerprint(this.ca) };
    return { ...this._tlsInfo, active: !!this.secureServer, ips: this.serverCert ? this.serverCert.ips : [] };
  }

  // ---- HTTP-Server ---------------------------------------------------------
  buildApp() {
    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', false);
    app.use((req, res, next) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Frame-Options', 'DENY');
      // Die HTTP-Seite darf prüfen, ob die HTTPS-Variante desselben Servers vertraut wird
      const host = String(req.headers.host || '').toLowerCase();
      const secureSelf = /^[a-z0-9.\-]+(:\d{1,5})?$/.test(host) ? ` https://${host}` : '';
      res.setHeader('Content-Security-Policy',
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; worker-src 'self'; manifest-src 'self'; " +
        `connect-src 'self' ws: wss:${secureSelf}; script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'`);
      next();
    });
    app.use('/api', express.json({ limit: '200kb' }));
    app.use('/api', (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

    this.mountPublicRoutes(app);
    mountAdminRoutes(app, this);
    mountFeatureRoutes(app, this);

    app.use('/api', (req, res) => res.status(404).json({ error: 'Nicht gefunden' }));

    // CA-Zertifikat zum Installieren auf den Handys (DER-Format, von iOS und Android akzeptiert)
    app.get('/zertifikat/eventmanager-ca.crt', (req, res) => {
      if (!this.ca) return res.status(404).type('text').send('HTTPS ist nicht verfügbar');
      res.setHeader('Content-Type', 'application/x-x509-ca-cert');
      res.setHeader('Content-Disposition', 'attachment; filename="EventManager-Zertifikat.crt"');
      res.setHeader('Cache-Control', 'no-store');
      res.end(tlsCerts.caDer(this.ca));
    });

    // Statische Web-App (vollständig lokal, keine CDNs)
    app.use('/assets', express.static(path.join(this.publicDir, 'assets'), { immutable: true, maxAge: '365d', fallthrough: false }));
    app.use(express.static(this.publicDir, { index: false, maxAge: 0 }));
    app.get('*', (req, res) => {
      const index = path.join(this.publicDir, 'index.html');
      if (!fs.existsSync(index)) return res.status(500).send('Web-App nicht gebaut (npm run build:web)');
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(index);
    });

    // Zentrale Fehlerbehandlung
    // eslint-disable-next-line no-unused-vars
    app.use((err, req, res, next) => {
      const status = err.status || err.statusCode || 500;
      if (status >= 500) this.logger.error(`${req.method} ${req.path}: ${err.stack || err.message}`);
      if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Anfrage zu groß' });
      if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Ungültiges JSON' });
      res.status(status).json({ error: status >= 500 ? 'Interner Serverfehler' : err.message, reason: err.reason });
    });
    return app;
  }

  async start(port) {
    if (this.state === 'running' || this.state === 'starting') return this.status();
    if (port !== undefined && port !== this.config.port) this.updateConfig({ port });
    this.state = 'starting';
    this.lastError = null;
    this.emitStatus();
    const app = this.buildApp();
    const web = http.createServer(app);
    web.keepAliveTimeout = 30000;
    // HTTPS: TLS wird hier entschlüsselt, Anfragen laufen danach durch denselben
    // HTTP-Server (Express + Socket.IO) wie unverschlüsselte Verbindungen.
    let secure = null;
    if (this.ca) {
      try {
        const sc = this.makeServerCert();
        secure = https.createServer({ key: sc.key, cert: sc.cert + this.ca.certPem });
        secure.keepAliveTimeout = 30000;
        secure.on('request', (req, res) => web.emit('request', req, res));
        secure.on('upgrade', (req, sock, head) => web.emit('upgrade', req, sock, head));
        secure.on('tlsClientError', () => { /* z. B. Zertifikat (noch) nicht vertraut */ });
      } catch (e) { this.logger.error('HTTPS deaktiviert: ' + e.message); secure = null; }
    }
    // Ein Port für beide Protokolle: das erste Byte einer TLS-Verbindung ist 0x16.
    const server = net.createServer((sock) => {
      this.connections.add(sock);
      sock.on('close', () => this.connections.delete(sock));
      sock.on('error', () => { /* Verbindungsabbruch */ });
      sock.setTimeout(15000, () => sock.destroy());
      sock.once('data', (buf) => {
        sock.setTimeout(0);
        sock.pause();
        sock.unshift(buf);
        const target = buf[0] === 0x16 && secure ? secure : web;
        target.emit('connection', sock);
        process.nextTick(() => sock.resume());
      });
    });
    server.address = server.address.bind(server);
    this.io = new IOServer(web, {
      serveClient: false,
      pingInterval: 20000,
      pingTimeout: 25000,
      maxHttpBufferSize: 64 * 1024,
      connectionStateRecovery: { maxDisconnectionDuration: 5 * 60000, skipMiddlewares: false },
      cors: { origin: false },
    });
    this.setupRealtime(this.io);
    try {
      await new Promise((resolve, reject) => {
        const onErr = (e) => { server.off('listening', onOk); reject(e); };
        const onOk = () => { server.off('error', onErr); resolve(); };
        server.once('error', onErr);
        server.once('listening', onOk);
        server.listen(this.config.port, '0.0.0.0');
      });
    } catch (e) {
      this.state = 'error';
      this.lastError = e.code === 'EADDRINUSE'
        ? `Port ${this.config.port} ist bereits belegt. Bitte anderen Port wählen.`
        : (e.code === 'EACCES' ? `Keine Berechtigung für Port ${this.config.port}.` : e.message);
      this.logger.error('Serverstart fehlgeschlagen: ' + this.lastError);
      try { this.io.close(); } catch (_) { /* ignore */ }
      this.io = null;
      this.emitStatus();
      throw new Error(this.lastError);
    }
    server.on('error', (e) => this.logger.error('HTTP-Serverfehler: ' + e.message));
    this.httpServer = server;
    this.webServer = web;
    this.secureServer = secure;
    this.state = 'running';
    this.startedAt = Date.now();
    this.currentIps = listIPv4();
    this.restartMdns();
    const u = this.urls();
    this.logger.info(`Server gestartet auf 0.0.0.0:${this.config.port} – Teilnehmer-Adresse: ${u.primary}`);
    this.emitStatus();
    return this.status();
  }

  async stop() {
    if (this.state !== 'running') return this.status();
    this.state = 'stopping';
    this.emitStatus();
    this.logger.info('Server wird gestoppt …');
    if (this.mdns) { this.mdns.stop(); this.mdns = null; }
    const server = this.httpServer;
    await new Promise((resolve) => {
      try { this.io.close(); } catch (_) { /* ignore */ }
      server.close(() => resolve());
      // Offene Keep-Alive-Verbindungen schließen
      setTimeout(() => { for (const s of this.connections) s.destroy(); }, 300);
      setTimeout(resolve, 3000);
    });
    this.connections.clear();
    this.io = null;
    this.httpServer = null;
    this.webServer = null;
    this.secureServer = null;
    this.online.clear();
    this.adminSockets.clear();
    this.db.saveNow();
    this.state = 'stopped';
    this.startedAt = null;
    this.logger.info('Server gestoppt. Daten gespeichert.');
    this.emitStatus();
    return this.status();
  }

  async restart() {
    await this.stop();
    return this.start();
  }

  /** Vollständiges Herunterfahren (beim Beenden der Anwendung). */
  async shutdown() {
    try { await this.stop(); } catch (e) { this.logger.error(e.message); }
    clearInterval(this.ipWatch);
    clearInterval(this.revalidateTimer);
    this.closed = true;
    clearTimeout(this._statusTimer);
    this._statusTimer = null;
    if (this.backups) {
      try { this.backups.create('shutdown'); } catch (e) { this.logger.error('Abschlusssicherung fehlgeschlagen: ' + e.message); }
      this.backups.stop();
    }
    if (this.demoSim) this.demoSim.stop();
    for (const l of [this.joinLimiter, this.loginLimiter, this.chatLimiter, this.chatLimiterLong, this.shiftLimiter]) l.stop();
    if (this.db) this.db.close();
    this.logger.info('Event Manager beendet.');
  }

  // ---- Authentifizierung ---------------------------------------------------
  clientIp(req) {
    const a = (req.socket && req.socket.remoteAddress) || '';
    return a.replace(/^::ffff:/, '');
  }

  isLoopback(addr) {
    const a = String(addr || '').replace(/^::ffff:/, '');
    return a === '127.0.0.1' || a === '::1';
  }

  /** Prüft ein Teilnehmer-Token vollständig serverseitig. */
  checkParticipantToken(token) {
    if (!token || typeof token !== 'string' || token.length > 200) throw new sec.HttpError(401, 'Nicht angemeldet', 'unauthenticated');
    const p = this.repo.participantByTokenHash(sec.tokenHash(token));
    if (!p) throw new sec.HttpError(401, 'Sitzung unbekannt. Bitte erneut anmelden.', 'unknown');
    if (p.banned) throw new sec.HttpError(403, 'Du wurdest vom Administrator gesperrt.', 'banned');
    if (p.revoked) throw new sec.HttpError(401, 'Du wurdest abgemeldet. Bitte erneut anmelden.', 'revoked');
    if (!p.code_id || p.code_active === null || p.code_active === undefined) throw new sec.HttpError(401, 'Dein Veranstaltungscode existiert nicht mehr.', 'code_deleted');
    if (!p.code_active) throw new sec.HttpError(403, 'Dein Veranstaltungscode wurde deaktiviert.', 'code_inactive');
    return p;
  }

  participantPublic(p) {
    return { id: p.id, name: p.name, group: p.group_label, code: p.code, canRead: !!p.can_read, canWrite: !!p.can_write, canCheckin: !!p.can_checkin };
  }

  pdfBrand() { return { ...this.repo.getBranding(), trial: !this.license.info().licensed }; }

  /** Aktive Teilnehmer (je Gerät gezählt, ohne Demo-Crew) und Grenze laut Lizenz. */
  licenseUsage() {
    const info = this.license.info();
    const active = this.db.get(`SELECT COUNT(DISTINCT CASE WHEN device_id<>'' THEN device_id ELSE 'p' || id END) AS n
      FROM participants WHERE revoked=0 AND banned=0 AND device_id NOT LIKE 'demo-%'`).n;
    return { active, max: info.maxParticipants, trial: info.trial };
  }

  /** Datenbank ersetzen, Admin-Sitzungen bleiben gültig. */
  restoreKeepingSessions(fn) {
    const sessions = this.db.all('SELECT * FROM admin_sessions');
    fn();
    for (const x of sessions) {
      this.db.run('INSERT OR IGNORE INTO admin_sessions(token_hash,created_at,expires_at,ip) VALUES(?,?,?,?)', [x.token_hash, x.created_at, x.expires_at, x.ip]);
    }
  }

  touchParticipant(p, req) {
    const now = Date.now();
    if (now - p.last_seen > 60000) {
      this.db.run('UPDATE participants SET last_seen=?, ip=? WHERE id=?', [now, req ? this.clientIp(req) : p.ip, p.id]);
    }
  }

  requireParticipant() {
    return (req, res, next) => {
      try {
        const token = bearer(req);
        const p = this.checkParticipantToken(token);
        this.touchParticipant(p, req);
        req.participant = p;
        next();
      } catch (e) { next(e); }
    };
  }

  // ---- Öffentliche API -----------------------------------------------------
  mountPublicRoutes(app) {
    const r = express.Router();

    r.get('/info', (req, res) => {
      const ev = this.repo.getEvent();
      res.json({ eventName: ev.name, subtitle: ev.subtitle, timezone: ev.timezone, serverTime: Date.now(), adminConfigured: this.repo.isAdminConfigured() });
    });

    // Angaben zum HTTPS-Zertifikat (für die Einrichtung der Benachrichtigungen)
    r.get('/tls', (req, res) => {
      const t = this.tlsInfo();
      const host = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
      const covered = !!(this.serverCert && (this.serverCert.ips.includes(host) || this.serverCert.dnsNames.includes(host)));
      res.json({ available: !!(t && t.active) && covered, hostCovered: covered, secure: !!req.socket.encrypted, name: t ? t.name : null, fingerprint: t ? t.fingerprint : null, certUrl: '/zertifikat/eventmanager-ca.crt' });
    });

    r.post('/join', (req, res, next) => {
      try {
        const ip = this.clientIp(req);
        if (!this.joinLimiter.hit(ip)) throw new sec.HttpError(429, 'Zu viele Anmeldeversuche. Bitte kurz warten.');
        const name = sec.cleanText(req.body.name, { max: 40, required: true, field: 'Anzeigename' });
        if (name.length < 2) throw new sec.ValidationError('Der Anzeigename muss mindestens 2 Zeichen haben');
        const codeStr = sec.cleanText(req.body.code, { max: 40, required: true, field: 'Veranstaltungscode' });
        const deviceId = sec.cleanText(req.body.deviceId, { max: 80 }).replace(/[^A-Za-z0-9_-]/g, '');
        const code = this.repo.findCode(codeStr);
        if (!code) {
          this.logger.warn(`Ungültiger Veranstaltungscode von ${ip}`);
          throw new sec.HttpError(401, 'Unbekannter Veranstaltungscode', 'invalid_code');
        }
        if (!code.active) throw new sec.HttpError(403, 'Dieser Veranstaltungscode ist derzeit deaktiviert', 'code_inactive');
        if (this.repo.isDeviceBanned(deviceId)) throw new sec.HttpError(403, 'Dieses Gerät wurde vom Administrator gesperrt', 'banned');
        const usage = this.licenseUsage();
        const known = deviceId && this.db.get('SELECT 1 AS x FROM participants WHERE device_id=? AND revoked=0 AND banned=0', [deviceId]);
        if (usage.max && usage.active >= usage.max && !known) {
          this.logger.warn(`Anmeldung abgelehnt: Teilnehmergrenze ${usage.max} erreicht (${usage.trial ? 'Testversion' : 'Lizenz'})`);
          throw new sec.HttpError(403, usage.trial
            ? `Die Testversion erlaubt höchstens ${usage.max} Teilnehmer. Bitte wende dich an die Veranstaltungsleitung.`
            : `Die Lizenz erlaubt höchstens ${usage.max} Teilnehmer. Bitte wende dich an die Veranstaltungsleitung.`, 'license_limit');
        }
        const token = sec.randomToken();
        const now = Date.now();
        const { lastId } = this.db.run(`INSERT INTO participants(name,code_id,token_hash,device_id,user_agent,ip,created_at,last_seen)
          VALUES(?,?,?,?,?,?,?,?)`, [name, code.id, sec.tokenHash(token), deviceId, String(req.headers['user-agent'] || '').slice(0, 300), ip, now, now]);
        this.repo.log('participant.join', `${name} (${code.label})`);
        this.logger.info(`Teilnehmer angemeldet: ${name} [${code.code}] von ${ip}`);
        this.broadcastAdmin('activity', { ts: now, action: 'participant.join', detail: `${name} (${code.label})` });
        this.emitStatus();
        const p = this.repo.participantById(lastId);
        res.json({ token, me: this.participantPublic(p) });
      } catch (e) { next(e); }
    });

    r.get('/me', this.requireParticipant(), (req, res) => res.json({ me: this.participantPublic(req.participant) }));

    r.post('/logout', this.requireParticipant(), (req, res) => {
      this.db.run('UPDATE participants SET revoked=1 WHERE id=?', [req.participant.id]);
      this.disconnectParticipant(req.participant.id, 'logout');
      res.json({ ok: true });
    });

    r.get('/state', this.requireParticipant(), (req, res) => {
      res.json({
        event: this.repo.getEvent(),
        serverTime: Date.now(),
        schedule: this.repo.listSchedule(),
        contacts: this.repo.listContacts(),
        announcements: this.repo.listAnnouncements(),
        crew: this.repo.listCrew(),
        branding: this.repo.getBranding(),
        online: this.onlineCount(),
        me: this.participantPublic(req.participant),
      });
    });

    r.get('/messages', this.requireParticipant(), (req, res, next) => {
      try {
        if (!req.participant.can_read) throw new sec.HttpError(403, 'Keine Leseberechtigung für den Chat', 'no_read');
        const limit = sec.cleanInt(req.query.limit, { min: 1, max: 200, def: 50, field: 'limit' });
        if (req.query.after !== undefined) {
          const after = sec.cleanInt(req.query.after, { min: 0, field: 'after' });
          return res.json({ messages: this.repo.messagesAfter(after, limit) });
        }
        const before = req.query.before ? sec.cleanInt(req.query.before, { min: 1, field: 'before' }) : null;
        const messages = this.repo.messagesBefore(before, limit);
        res.json({ messages, hasMore: messages.length === limit });
      } catch (e) { next(e); }
    });

    r.post('/messages', this.requireParticipant(), (req, res, next) => {
      try {
        const msg = this.postMessage(req.participant, req.body || {});
        res.json({ message: msg });
      } catch (e) { next(e); }
    });

    // PDF-Export: für Teilnehmer und Admin
    const pdfAuth = (req, res, next) => {
      const token = bearer(req);
      if (token && this.checkAdminToken(token)) return next();
      return this.requireParticipant()(req, res, next);
    };
    const sendPdf = (res, buf, name) => {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
      res.send(buf);
    };
    const fileSafe = (s) => String(s).replace(/[^A-Za-z0-9ÄÖÜäöüß _-]/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'Event';

    r.get('/pdf/zeitplan', pdfAuth, async (req, res, next) => {
      try {
        const event = this.repo.getEvent();
        const day = req.query.day ? sec.cleanInt(req.query.day, { min: 1, max: Math.max(1, event.days.length), field: 'Tag' }) : null;
        const buf = await schedulePdf({ event, schedule: this.repo.listSchedule(), day, brand: this.pdfBrand() });
        sendPdf(res, buf, `Zeitplan-${fileSafe(event.name)}${day ? `-Tag${day}` : ''}.pdf`);
      } catch (e) { next(e); }
    });

    r.get('/pdf/aufbau-abbau', pdfAuth, async (req, res, next) => {
      try {
        const event = this.repo.getEvent();
        const phase = req.query.phase ? String(req.query.phase) : null;
        if (phase && !['setup', 'teardown'].includes(phase)) throw new sec.ValidationError('Ungültige Phase');
        const buf = await crewPdf({ event, tasks: this.repo.listCrew(), phase, brand: this.pdfBrand() });
        const label = phase === 'setup' ? 'Aufbauplan' : phase === 'teardown' ? 'Abbauplan' : 'Auf-und-Abbauplan';
        sendPdf(res, buf, `${label}-${fileSafe(event.name)}.pdf`);
      } catch (e) { next(e); }
    });

    app.use('/api', r);
  }

  // ---- Chat ----------------------------------------------------------------
  postMessage(p, { body, clientId }) {
    if (!p.can_read || !p.can_write) throw new sec.HttpError(403, 'Du hast keine Schreibberechtigung für den Chat', 'no_write');
    const text = sec.cleanText(body, { max: MAX_MESSAGE_LENGTH, multiline: true, required: true, field: 'Nachricht' });
    const cid = clientId ? String(clientId).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) : null;
    if (cid) {
      const existing = this.db.get('SELECT * FROM messages WHERE participant_id=? AND client_id=?', [p.id, cid]);
      if (existing) return mapMessage(existing); // Doppelte Zustellung nach Wiederverbindung
    }
    const key = 'p' + p.id;
    if (!this.chatLimiter.hit(key) || !this.chatLimiterLong.hit(key)) {
      throw new sec.HttpError(429, 'Zu viele Nachrichten in kurzer Zeit. Bitte kurz warten.', 'rate_limited');
    }
    const now = Date.now();
    const { lastId } = this.db.run(`INSERT INTO messages(participant_id,client_id,sender_name,sender_group,body,created_at)
      VALUES(?,?,?,?,?,?)`, [p.id, cid, p.name, p.group_label || '', text, now]);
    const msg = mapMessage(this.db.get('SELECT * FROM messages WHERE id=?', [lastId]));
    this.broadcastChat('chat:new', msg);
    this.emitStatus();
    return msg;
  }

  postAdminMessage(body, senderName) {
    const text = sec.cleanText(body, { max: MAX_MESSAGE_LENGTH, multiline: true, required: true, field: 'Nachricht' });
    const name = sec.cleanText(senderName || 'Veranstaltungsleitung', { max: 40, required: true, field: 'Absender' });
    const { lastId } = this.db.run(`INSERT INTO messages(participant_id,client_id,sender_name,sender_group,body,created_at)
      VALUES(NULL,NULL,?,?,?,?)`, [name, 'Admin', text, Date.now()]);
    const msg = mapMessage(this.db.get('SELECT * FROM messages WHERE id=?', [lastId]));
    this.broadcastChat('chat:new', msg);
    this.emitStatus();
    return msg;
  }

  broadcastChat(event, payload) {
    if (!this.io) return;
    this.io.to('readers').emit(event, payload);
    this.io.of('/admin').emit(event, payload);
  }

  broadcastContent(kind) {
    if (!this.io) return;
    this.io.emit('content:changed', { kind });
    this.io.of('/admin').emit('content:changed', { kind });
  }

  broadcastAdmin(event, payload) {
    if (this.io) this.io.of('/admin').emit(event, payload);
  }

  // ---- Echtzeit ------------------------------------------------------------
  setupRealtime(io) {
    io.use((socket, next) => {
      try {
        const p = this.checkParticipantToken(socket.handshake.auth && socket.handshake.auth.token);
        socket.data.pid = p.id;
        next();
      } catch (e) {
        const err = new Error(e.message);
        err.data = { reason: e.reason || 'unauthenticated', status: e.status };
        next(err);
      }
    });

    io.on('connection', (socket) => {
      let p;
      try { p = this.repo.participantById(socket.data.pid); } catch (_) { p = null; }
      if (!p) { socket.disconnect(true); return; }
      const pid = p.id;
      socket.join('p:' + pid);
      socket.join('code:' + p.code_id);
      if (p.can_read) socket.join('readers');
      socket.data.canRead = !!p.can_read;
      socket.data.canWrite = !!p.can_write;
      const set = this.online.get(pid) || new Set();
      const wasOffline = set.size === 0;
      set.add(socket.id);
      this.online.set(pid, set);
      this.db.run('UPDATE participants SET last_seen=?, ip=? WHERE id=?', [Date.now(), String(socket.handshake.address || '').replace(/^::ffff:/, ''), pid]);
      if (wasOffline) this.presenceChanged();

      const guard = (fn) => (...args) => {
        const ack = typeof args[args.length - 1] === 'function' ? args.pop() : () => {};
        try {
          const cur = this.checkParticipantToken(socket.handshake.auth.token);
          ack({ ok: true, ...fn(cur, ...args) });
        } catch (e) {
          ack({ ok: false, error: e.status && e.status < 500 ? e.message : 'Serverfehler', reason: e.reason });
          if (e.status === 401 || e.reason === 'banned' || e.reason === 'code_inactive') {
            socket.emit('session:revoked', { reason: e.reason, message: e.message });
            socket.disconnect(true);
          } else if (!e.status || e.status >= 500) {
            this.logger.error('Socket-Fehler: ' + (e.stack || e.message));
          }
        }
      };

      socket.on('chat:send', guard((cur, data) => ({ message: this.postMessage(cur, data || {}) })));

      socket.on('chat:sync', guard((cur, data) => {
        if (!cur.can_read) throw new sec.HttpError(403, 'Keine Leseberechtigung', 'no_read');
        const after = Number(data && data.afterId) || 0;
        const since = Number(data && data.since) || 0;
        return { messages: this.repo.messagesAfter(after, 500), deleted: since ? this.repo.deletedSince(since) : [], serverTime: Date.now() };
      }));

      socket.on('disconnect', () => {
        const s = this.online.get(pid);
        if (s) {
          s.delete(socket.id);
          if (s.size === 0) { this.online.delete(pid); this.presenceChanged(); }
        }
        try { this.db.run('UPDATE participants SET last_seen=? WHERE id=?', [Date.now(), pid]); } catch (_) { /* db evtl. geschlossen */ }
      });
    });

    // Admin-Namespace
    const adminNs = io.of('/admin');
    adminNs.use((socket, next) => {
      if (this.checkAdminToken(socket.handshake.auth && socket.handshake.auth.token)) return next();
      const err = new Error('Admin-Sitzung ungültig');
      err.data = { reason: 'admin_unauthenticated' };
      next(err);
    });
    adminNs.on('connection', (socket) => {
      this.adminSockets.add(socket);
      socket.emit('stats', this.status());
      socket.on('disconnect', () => this.adminSockets.delete(socket));
    });
  }

  presenceChanged() {
    if (!this.io) return;
    const n = this.onlineCount();
    this.io.emit('presence', { online: n });
    this.broadcastAdmin('presence', { online: n, ids: [...this.online.keys()] });
    this.emitStatus();
  }

  disconnectParticipant(pid, reason, message) {
    if (!this.io) return;
    this.io.to('p:' + pid).emit('session:revoked', { reason, message });
    this.io.in('p:' + pid).disconnectSockets(true);
  }

  /** Nach Änderungen an Codes: Berechtigungen der verbundenen Sockets neu bewerten. */
  revalidateSockets() {
    if (!this.io) return;
    for (const [, socket] of this.io.of('/').sockets) {
      try {
        const p = this.checkParticipantToken(socket.handshake.auth.token);
        if (p.can_read) socket.join('readers'); else socket.leave('readers');
        if (socket.data.canWrite !== undefined && (socket.data.canWrite !== !!p.can_write || socket.data.canRead !== !!p.can_read)) {
          socket.emit('me:changed', { me: this.participantPublic(p) });
        }
        socket.data.canWrite = !!p.can_write;
        socket.data.canRead = !!p.can_read;
      } catch (e) {
        socket.emit('session:revoked', { reason: e.reason, message: e.message });
        socket.disconnect(true);
      }
    }
  }

  notifyCodeChanged() {
    if (!this.io) return;
    for (const [, socket] of this.io.of('/').sockets) {
      try {
        const p = this.checkParticipantToken(socket.handshake.auth.token);
        if (p.can_read) socket.join('readers'); else socket.leave('readers');
        socket.emit('me:changed', { me: this.participantPublic(p) });
      } catch (e) {
        socket.emit('session:revoked', { reason: e.reason, message: e.message });
        socket.disconnect(true);
      }
    }
  }

  // ---- Admin-Sitzungen -----------------------------------------------------
  checkAdminToken(token) {
    if (!token || typeof token !== 'string' || token.length > 200) return false;
    const row = this.db.get('SELECT * FROM admin_sessions WHERE token_hash=?', [sec.tokenHash(token)]);
    if (!row) return false;
    if (row.expires_at < Date.now()) {
      this.db.run('DELETE FROM admin_sessions WHERE token_hash=?', [row.token_hash]);
      return false;
    }
    return true;
  }

  createAdminSession(ip) {
    const token = sec.randomToken();
    const now = Date.now();
    this.db.run('DELETE FROM admin_sessions WHERE expires_at<?', [now]);
    this.db.run('INSERT INTO admin_sessions(token_hash,created_at,expires_at,ip) VALUES(?,?,?,?)', [sec.tokenHash(token), now, now + 12 * 3600000, ip]);
    return token;
  }
}

function bearer(req) {
  const h = req.headers.authorization || '';
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return m ? m[1].trim() : null;
}

module.exports = { EventServer, bearer, MAX_MESSAGE_LENGTH };
