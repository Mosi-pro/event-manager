'use strict';
/**
 * Startet den Event-Manager-Server ohne Desktop-Oberfläche (für Entwicklung und Tests).
 *   node server/standalone.js [--data <Verzeichnis>] [--port <Port>] [--admin-code <Code>]
 */
const path = require('path');
const { EventServer } = require('./index');

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : undefined;
}

(async () => {
  const dataDir = path.resolve(arg('--data') || path.join(__dirname, '..', 'EventManager_Data'));
  const srv = new EventServer({ dataDir, publicDir: path.join(__dirname, '..', 'web', 'dist') });
  await srv.init();
  const adminCode = arg('--admin-code');
  if (adminCode && !srv.isAdminConfigured()) srv.setupAdmin(adminCode);
  const port = arg('--port');
  await srv.start(port ? Number(port) : undefined);
  const st = srv.status();
  console.log(`\n  Event Manager läuft:  ${st.urls.primary}\n  Admin-Bereich:        ${st.urls.admin}\n`);
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    await srv.shutdown();
    process.exit(0);
  };
  process.on('SIGINT', close);
  process.on('SIGTERM', close);
})().catch((e) => { console.error(e); process.exit(1); });
