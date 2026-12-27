'use strict';
/**
 * EventManager.exe – Desktop-Start- und Verwaltungsoberfläche.
 * Bettet den Event-Manager-Server ein (kein separates Node.js nötig).
 */
const { app, BrowserWindow, ipcMain, shell, dialog, clipboard, powerMonitor, Menu, session } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');
const { EventServer } = require('../server');

const APP_NAME = 'Event Manager';

// Strikt offline: Chromium-Hintergrunddienste (Komponenten-Updates, Telemetrie,
// Safe-Browsing-Abfragen, Netzwerkvorhersage) abschalten – keine externen Verbindungen.
for (const sw of ['disable-background-networking', 'disable-component-update', 'disable-domain-reliability',
  'no-pings', 'disable-client-side-phishing-detection', 'disable-sync', 'metrics-recording-only', 'no-default-browser-check']) {
  app.commandLine.appendSwitch(sw);
}
app.commandLine.appendSwitch('disable-features', 'OptimizationHints,MediaRouter,DialMediaRouteProvider,AutofillServerCommunication,CertificateTransparencyComponentUpdater,NetworkTimeServiceQuerying,SafeBrowsing,Translate');
let mainWin = null;
let adminWin = null;
let srv = null;
let dataDirInfo = null;
let quitting = false;

// Nur eine Instanz (zwei Server auf demselben Port wären fehlerhaft)
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWin) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); }
  });
}

/** Beschreibbares Datenverzeichnis neben der EXE, sonst im Benutzerprofil. */
function resolveDataDir() {
  const candidates = [];
  if (process.env.EM_DATA_DIR) candidates.push({ dir: path.resolve(process.env.EM_DATA_DIR), reason: 'EM_DATA_DIR' });
  if (process.env.PORTABLE_EXECUTABLE_DIR) candidates.push({ dir: path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'EventManager_Data'), reason: 'neben der portablen EXE' });
  if (app.isPackaged) candidates.push({ dir: path.join(path.dirname(app.getPath('exe')), 'EventManager_Data'), reason: 'neben der EXE' });
  else candidates.push({ dir: path.join(__dirname, '..', 'EventManager_Data'), reason: 'Entwicklungsordner' });
  candidates.push({ dir: path.join(app.getPath('userData'), 'EventManager_Data'), reason: 'Benutzerprofil (Ordner der EXE ist schreibgeschützt)', fallback: true });

  for (const c of candidates) {
    try {
      fs.mkdirSync(c.dir, { recursive: true });
      const probe = path.join(c.dir, `.write-test-${process.pid}`);
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
      return c;
    } catch (_) { /* nächsten Kandidaten versuchen */ }
  }
  throw new Error('Kein beschreibbares Datenverzeichnis gefunden.');
}

function publicDir() {
  return path.join(__dirname, '..', 'web', 'dist');
}

function createMainWindow() {
  mainWin = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 980,
    minHeight: 660,
    title: APP_NAME,
    backgroundColor: '#0a0a0b',
    autoHideMenuBar: true,
    show: false,
    icon: path.join(__dirname, 'ui', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  mainWin.setMenuBarVisibility(false);
  mainWin.loadFile(path.join(__dirname, 'ui', 'index.html'));
  mainWin.once('ready-to-show', () => mainWin.show());
  mainWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWin.webContents.on('will-navigate', (e) => e.preventDefault());
  mainWin.on('close', async (e) => {
    if (quitting) return;
    if (srv && srv.state === 'running') {
      e.preventDefault();
      const { response } = await dialog.showMessageBox(mainWin, {
        type: 'question',
        buttons: ['Server stoppen und beenden', 'Abbrechen'],
        defaultId: 1,
        cancelId: 1,
        title: APP_NAME,
        message: 'Der Event-Server läuft noch.',
        detail: 'Beim Beenden wird der Server sauber heruntergefahren. Teilnehmer verlieren die Verbindung, bis du ihn wieder startest. Alle Daten bleiben gespeichert.',
      });
      if (response === 0) app.quit();
    }
  });
  mainWin.on('closed', () => { mainWin = null; });
}

function openAdminWindow() {
  if (!srv || srv.state !== 'running') throw new Error('Bitte zuerst den Server starten.');
  const url = `http://localhost:${srv.config.port}/admin`;
  if (adminWin && !adminWin.isDestroyed()) {
    adminWin.loadURL(url);
    adminWin.focus();
    return;
  }
  adminWin = new BrowserWindow({
    width: 1360,
    height: 880,
    title: `${APP_NAME} – Admin`,
    backgroundColor: '#0a0a0b',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'ui', 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  adminWin.setMenuBarVisibility(false);
  const origin = `http://localhost:${srv.config.port}`;
  adminWin.webContents.setWindowOpenHandler(({ url: u }) => {
    if (u.startsWith(origin) || /^http:\/\/localhost:\d+\//.test(u)) {
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: '#0a0a0b', webPreferences: { sandbox: true, contextIsolation: true, spellcheck: false } } };
    }
    return { action: 'deny' };
  });
  adminWin.webContents.on('will-navigate', (e, u) => {
    // Nach Portwechsel leitet die Seite auf localhost:<neuer Port> bzw. die IP um
    if (!/^http:\/\/(localhost|127\.0\.0\.1|\d+\.\d+\.\d+\.\d+):\d+\//.test(u)) e.preventDefault();
  });
  adminWin.loadURL(url);
  adminWin.on('closed', () => { adminWin = null; });
}

function send(channel, payload) {
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send(channel, payload);
}

// ---- Windows-Firewall ------------------------------------------------------
function ruleName(port) { return `Event Manager (TCP ${port})`; }

function checkFirewall() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve({ supported: false });
    const port = srv.config.port;
    execFile('netsh', ['advfirewall', 'firewall', 'show', 'rule', `name=${ruleName(port)}`], { windowsHide: true }, (err, stdout) => {
      resolve({ supported: true, port, present: !err && /Event Manager/i.test(String(stdout)) });
    });
  });
}

function addFirewallRule() {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') return reject(new Error('Nur unter Windows verfügbar'));
    const port = srv.config.port;
    const exe = app.getPath('exe');
    const script = path.join(os.tmpdir(), `eventmanager-firewall-${Date.now()}.cmd`);
    const lines = [
      '@echo off',
      `netsh advfirewall firewall delete rule name="${ruleName(port)}" >nul 2>&1`,
      `netsh advfirewall firewall add rule name="${ruleName(port)}" dir=in action=allow protocol=TCP localport=${port} profile=any`,
      'netsh advfirewall firewall delete rule name="Event Manager (mDNS)" >nul 2>&1',
      'netsh advfirewall firewall add rule name="Event Manager (mDNS)" dir=in action=allow protocol=UDP localport=5353 profile=any',
      'netsh advfirewall firewall delete rule name="Event Manager (Programm)" >nul 2>&1',
      `netsh advfirewall firewall add rule name="Event Manager (Programm)" dir=in action=allow program="${exe}" profile=any`,
    ];
    fs.writeFileSync(script, lines.join('\r\n'));
    const ps = `Start-Process -FilePath 'cmd.exe' -ArgumentList '/c','"${script.replace(/'/g, "''")}"' -Verb RunAs -Wait -WindowStyle Hidden`;
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true }, async (err) => {
      try { fs.unlinkSync(script); } catch (_) { /* ignore */ }
      if (err) return reject(new Error('Die Freigabe wurde abgebrochen oder abgelehnt (Administratorrechte erforderlich).'));
      const st = await checkFirewall();
      if (st.present) {
        srv.logger.info(`Windows-Firewall-Regel für Port ${port} eingerichtet`);
        resolve(st);
      } else reject(new Error('Die Firewall-Regel konnte nicht bestätigt werden.'));
    });
  });
}

// ---- IPC -------------------------------------------------------------------
function handle(channel, fn) {
  ipcMain.handle(channel, async (e, ...args) => {
    try { return { ok: true, data: await fn(...args) }; } catch (err) { return { ok: false, error: err.message }; }
  });
}

function registerIpc() {
  handle('status', () => ({ ...srv.status(), dataDirInfo, platform: process.platform, version: app.getVersion() }));
  handle('start', async (port) => {
    if (port !== undefined && port !== null && port !== '') srv.updateConfig({ port: Number(port) });
    return srv.start();
  });
  handle('stop', () => srv.stop());
  handle('setup-admin', (code) => { srv.setupAdmin(code); return true; });
  handle('update-config', (patch) => srv.updateConfig(patch || {}).config);
  handle('qr', (text) => srv.qrDataUrl(text));
  handle('logs', () => srv.logger.recent(300));
  handle('open-admin', () => openAdminWindow());
  handle('open-browser', (url) => {
    if (!/^http:\/\/[a-z0-9.\-]+(:\d+)?(\/.*)?$/i.test(String(url))) throw new Error('Ungültige Adresse');
    return shell.openExternal(url);
  });
  handle('open-data-dir', (sub) => {
    const allowed = { '': '', database: 'database', backups: 'backups', config: 'config', logs: 'logs' };
    const target = path.join(srv.dataDir, allowed[sub || ''] || '');
    return shell.openPath(target);
  });
  handle('copy', (text) => { clipboard.writeText(String(text)); return true; });
  handle('open-manual', async () => {
    const file = app.isPackaged ? path.join(process.resourcesPath, 'Handbuch.pdf') : path.join(__dirname, '..', 'docs', 'Handbuch.pdf');
    const err = await shell.openPath(file);
    if (err) throw new Error('Handbuch konnte nicht geöffnet werden: ' + err);
    return true;
  });
  handle('backup-now', () => srv.backups.create('manual'));
  handle('firewall-status', () => checkFirewall());
  handle('firewall-add', () => addFirewallRule());
}

// ---- Lebenszyklus ------------------------------------------------------------
async function boot() {
  Menu.setApplicationMenu(null);
  try {
    dataDirInfo = resolveDataDir();
    srv = new EventServer({ dataDir: dataDirInfo.dir, publicDir: publicDir() });
    await srv.init();
    if (dataDirInfo.fallback) srv.logger.warn(`Ordner der EXE ist nicht beschreibbar. Daten liegen in: ${dataDirInfo.dir}`);
  } catch (e) {
    dialog.showErrorBox(APP_NAME, `Der Event Manager konnte nicht initialisiert werden:\n\n${e.message}`);
    app.exit(1);
    return;
  }
  srv.on('status', (st) => send('status', { ...st, dataDirInfo, platform: process.platform, version: app.getVersion() }));
  srv.logger.on('entry', (entry) => send('log', entry));
  registerIpc();
  createMainWindow();

  if (srv.config.autoStart) {
    srv.start().catch((e) => srv.logger.error('Automatischer Start fehlgeschlagen: ' + e.message));
  }

  // Beim Herunterfahren/Abmelden von Windows sofort speichern
  powerMonitor.on('shutdown', () => { try { srv.db.saveNow(); } catch (_) { /* ignore */ } });
  powerMonitor.on('suspend', () => { try { srv.db.saveNow(); } catch (_) { /* ignore */ } });
}

app.on('session-end', () => { try { if (srv) srv.db.saveNow(); } catch (_) { /* ignore */ } });

app.on('before-quit', (e) => {
  if (quitting || !srv) return;
  e.preventDefault();
  quitting = true;
  srv.shutdown().catch(() => {}).finally(() => app.exit(0));
});

app.on('window-all-closed', () => app.quit());

process.on('uncaughtException', (e) => {
  try { if (srv) srv.logger.error('Unerwarteter Fehler: ' + (e.stack || e.message)); } catch (_) { /* ignore */ }
});

// Rechtschreibprüfung aus: sonst lädt Chromium Wörterbücher aus dem Internet
// (redirector.gvt1.com) – die Anwendung soll keinerlei externe Verbindungen aufbauen.
function disableSpellcheck() {
  try {
    session.defaultSession.setSpellCheckerEnabled(false);
    session.defaultSession.setSpellCheckerLanguages([]);
    session.defaultSession.setSpellCheckerDictionaryDownloadURL('http://127.0.0.1:9/');
  } catch (_) { /* ignore */ }
}

if (gotLock) app.whenReady().then(() => { disableSpellcheck(); return boot(); });
