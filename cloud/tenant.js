'use strict';
/**
 * Startet den Event-Manager-Server eines Kunden (wird von hub.js als Kindprozess gestartet).
 * Der Server selbst ist unverändert derselbe wie in der Windows-Version.
 *
 * Umgebung:
 *   EM_TENANT_DATA   Datenordner des Kunden
 *   EM_TENANT_PORT   Port
 *   EM_SET_ADMIN     (optional) neuer Admin-Code, wird einmalig gesetzt
 */
process.env.EM_QUIET = '1';
const path = require('path');
const { EventServer } = require('../server');
const sec = require('../server/security');

(async () => {
  const dataDir = process.env.EM_TENANT_DATA;
  const port = Number(process.env.EM_TENANT_PORT);
  if (!dataDir || !port) throw new Error('EM_TENANT_DATA und EM_TENANT_PORT fehlen');
  const newCode = process.env.EM_SET_ADMIN;
  delete process.env.EM_SET_ADMIN;

  const srv = new EventServer({ dataDir, publicDir: path.join(__dirname, '..', 'web', 'dist') });
  await srv.init();
  if (newCode) {
    srv.repo.setSetting('admin_hash', sec.hashSecret(newCode));
    srv.repo.log('admin.setup', 'Admin-Code über die Kundenverwaltung gesetzt');
    srv.db.saveNow();
  }
  await srv.start(port);

  const report = () => {
    if (!process.send) return;
    const st = srv.status();
    process.send({
      type: 'status', running: st.running, online: st.online, adminOnline: st.adminOnline,
      event: st.event ? st.event.name : '', license: st.license, counts: st.counts,
      database: st.database ? { ok: st.database.ok, size: st.database.size, lastBackupAt: st.database.lastBackupAt } : null,
    });
  };
  report();
  const timer = setInterval(report, 5000);

  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    clearInterval(timer);
    try { await srv.shutdown(); } finally { process.exit(0); }
  };
  process.on('SIGINT', close);
  process.on('SIGTERM', close);
  process.on('disconnect', close);
})().catch((e) => {
  if (process.send) process.send({ type: 'error', message: e.message });
  console.error(e);
  process.exit(1);
});
