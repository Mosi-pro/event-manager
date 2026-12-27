'use strict';
/**
 * Geräte-Vorschau für die Entwicklung:  npm run iphone
 *
 * Startet einen eigenen Event-Manager-Server (eigener Datenordner, Port 3100),
 * den Vite-Entwicklungsserver mit Live-Reload und öffnet ein Fenster mit
 * iPhone- und Android-Rahmen, in denen die echte Teilnehmer-App läuft.
 *
 * Optionen (nach  npm run iphone --  angeben):
 *   --browser          im Standardbrowser statt im eigenen Fenster öffnen
 *   --no-open          nichts öffnen, nur Adresse ausgeben
 *   --no-demo          keine Beispieldaten anlegen
 *   --reset            Vorschau-Daten löschen und neu anlegen
 *   --port <n>         Port des Event-Servers (Standard 3100)
 *   --web-port <n>     Port der Vorschau (Standard 5180)
 *   --admin-code <c>   Admin-Code des Vorschau-Servers (Standard vorschau-1234)
 */
process.env.VITE_CONFIG_NATIVE_IGNORE_WARNING = 'true';
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { EventServer } = require('../server/index');
const { seedDemo } = require('./preview-demo');

const has = (n) => process.argv.includes(n);
const arg = (n, def) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : def; };

const ROOT = path.join(__dirname, '..');
const dataDir = path.join(ROOT, 'EventManager_Data_Preview');
const port = Number(arg('--port', 3100));
const webPort = Number(arg('--web-port', 5180));
const adminCode = arg('--admin-code', 'vorschau-1234');

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).unref();
}

(async () => {
  if (has('--reset')) fs.rmSync(dataDir, { recursive: true, force: true });
  const fresh = !fs.existsSync(dataDir);

  const srv = new EventServer({ dataDir, publicDir: path.join(ROOT, 'web', 'dist') });
  await srv.init();
  if (!srv.isAdminConfigured()) srv.setupAdmin(adminCode);
  await srv.start(port);
  if (fresh && !has('--no-demo')) {
    try { await seedDemo(`http://127.0.0.1:${port}`, adminCode); console.log('  Beispieldaten angelegt.'); }
    catch (e) { console.warn('  Beispieldaten konnten nicht angelegt werden: ' + e.message); }
  }

  const { createServer } = await import('vite');
  const target = `http://127.0.0.1:${port}`;
  const vite = await createServer({
    configFile: path.join(ROOT, 'web', 'vite.config.js'),
    server: {
      host: '127.0.0.1',
      port: webPort,
      strictPort: true,
      // jedes Gerät läuft unter dN.localhost (eigener Speicher = eigene Anmeldung)
      allowedHosts: ['.localhost'],
      proxy: { '/api': target, '/socket.io': { target, ws: true } },
    },
  });
  await vite.listen();
  const url = `http://localhost:${webPort}/preview.html`;

  console.log(`
  Geräte-Vorschau:   ${url}
  Admin-Bereich:     http://localhost:${webPort}/admin   (Code: ${adminCode})
  Event-Server:      ${target}   (Daten: EventManager_Data_Preview)

  Beenden mit Strg+C.
`);

  let win = null;
  if (!has('--no-open')) {
    if (has('--browser')) openBrowser(url);
    else {
      const electron = require('electron');
      // Electron verweigert den Start als root (nur Linux-Container) ohne --no-sandbox
      const extra = process.getuid && process.getuid() === 0 ? ['--no-sandbox'] : [];
      win = spawn(electron, [...extra, path.join(__dirname, 'device-preview-window.js'), url], { stdio: 'inherit' });
      win.on('exit', () => close());
    }
  }

  let closing = false;
  async function close() {
    if (closing) return;
    closing = true;
    if (win && win.exitCode === null) win.kill();
    await vite.close().catch(() => {});
    await srv.shutdown().catch(() => {});
    process.exit(0);
  }
  process.on('SIGINT', close);
  process.on('SIGTERM', close);
})().catch((e) => { console.error(e); process.exit(1); });
