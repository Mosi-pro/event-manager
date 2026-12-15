'use strict';
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

/** Schreibt Protokolle in Tagesdateien unter logs/ und hält die letzten Zeilen im Speicher. */
class Logger extends EventEmitter {
  constructor(dir) {
    super();
    this.dir = dir;
    this.buffer = [];
    this.max = 500;
    if (dir) fs.mkdirSync(dir, { recursive: true });
  }

  _write(level, msg) {
    const ts = new Date();
    const entry = { ts: ts.getTime(), level, msg: String(msg) };
    this.buffer.push(entry);
    if (this.buffer.length > this.max) this.buffer.shift();
    const line = `${ts.toISOString()} [${level.toUpperCase()}] ${entry.msg}\n`;
    if (this.dir) {
      const day = ts.toISOString().slice(0, 10);
      try { fs.appendFileSync(path.join(this.dir, `server-${day}.log`), line); } catch (_) { /* ignore */ }
    }
    if (process.env.EM_QUIET !== '1') process.stdout.write(line);
    this.emit('entry', entry);
  }

  info(m) { this._write('info', m); }
  warn(m) { this._write('warn', m); }
  error(m) { this._write('error', m); }
  recent(n = 200) { return this.buffer.slice(-n); }
}

module.exports = { Logger };
