'use strict';
const fs = require('fs');
const path = require('path');

const NAME_RE = /^eventmanager-\d{8}-\d{6}(?:-\d+)?-(auto|manual|startup|pre-restore|pre-demo|pre-template|shutdown)\.sqlite$/;

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

class BackupManager {
  constructor({ dir, db, logger, keepAuto = 48 }) {
    this.dir = dir;
    this.db = db;
    this.logger = logger;
    this.keepAuto = keepAuto;
    this.timer = null;
    this.lastBackupAt = null;
    fs.mkdirSync(dir, { recursive: true });
  }

  create(kind = 'manual') {
    const buf = this.db.exportBuffer();
    let name = `eventmanager-${stamp()}-${kind}.sqlite`;
    let i = 1;
    while (fs.existsSync(path.join(this.dir, name))) name = `eventmanager-${stamp()}-${i++}-${kind}.sqlite`;
    const tmp = path.join(this.dir, name + '.tmp');
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, path.join(this.dir, name));
    this.lastBackupAt = Date.now();
    this.logger.info(`Sicherung erstellt: ${name}`);
    if (kind === 'auto' || kind === 'startup' || kind === 'shutdown') this.prune();
    return this.info(name);
  }

  prune() {
    const autos = this.list().filter((b) => !['manual', 'pre-restore', 'pre-demo', 'pre-template'].includes(b.kind));
    for (const b of autos.slice(this.keepAuto)) {
      try { fs.unlinkSync(path.join(this.dir, b.name)); } catch (_) { /* ignore */ }
    }
  }

  info(name) {
    const st = fs.statSync(path.join(this.dir, name));
    const m = NAME_RE.exec(name);
    return { name, size: st.size, createdAt: st.mtimeMs, kind: m ? m[1] : 'unknown' };
  }

  list() {
    let files = [];
    try { files = fs.readdirSync(this.dir); } catch (_) { return []; }
    return files.filter((f) => NAME_RE.test(f)).map((f) => this.info(f)).sort((a, b) => b.createdAt - a.createdAt);
  }

  resolve(name) {
    if (!NAME_RE.test(String(name))) throw Object.assign(new Error('Ungültiger Sicherungsname'), { status: 400 });
    const p = path.join(this.dir, name);
    if (!fs.existsSync(p)) throw Object.assign(new Error('Sicherung nicht gefunden'), { status: 404 });
    return p;
  }

  remove(name) { fs.unlinkSync(this.resolve(name)); }

  restoreFromBuffer(buf) {
    this.db.validateBuffer(buf);
    this.create('pre-restore');
    this.db.replaceWith(buf);
    this.logger.warn('Datenbank wurde aus einer Sicherung wiederhergestellt');
  }

  restore(name) { this.restoreFromBuffer(fs.readFileSync(this.resolve(name))); }

  schedule(minutes) {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (!minutes || minutes <= 0) return;
    this.timer = setInterval(() => {
      try { this.create('auto'); } catch (e) { this.logger.error('Automatische Sicherung fehlgeschlagen: ' + e.message); }
    }, minutes * 60000);
    if (this.timer.unref) this.timer.unref();
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
}

module.exports = { BackupManager };
