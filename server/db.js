'use strict';
/**
 * SQLite-Datenbankschicht.
 *
 * Verwendet sql.js (SQLite, kompiliert nach WebAssembly). Dadurch gibt es keine
 * nativen Node-Module, die für Windows/Electron separat kompiliert werden müssten.
 * Die Datenbank liegt im Speicher und wird nach jeder Änderung (gebündelt) atomar
 * auf die Festplatte geschrieben: erst in eine temporäre Datei, dann per rename.
 * Ein Absturz während des Schreibens kann die Datenbankdatei daher nicht beschädigen.
 */
const fs = require('fs');
const path = require('path');

const SCHEMA_VERSION = 2;

/** Spalten, die in späteren Versionen hinzugekommen sind (Tabelle, Spalte, Definition). */
const ADDED_COLUMNS = [
  ['access_codes', 'can_checkin', 'INTEGER NOT NULL DEFAULT 1'],
];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE TABLE IF NOT EXISTS access_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE COLLATE NOCASE,
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  can_read INTEGER NOT NULL DEFAULT 1,
  can_write INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS participants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  code_id INTEGER,
  token_hash TEXT NOT NULL UNIQUE,
  device_id TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  banned INTEGER NOT NULL DEFAULT 0,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_participants_code ON participants(code_id);
CREATE TABLE IF NOT EXISTS banned_devices (
  device_id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS schedule_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day INTEGER NOT NULL DEFAULT 1,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  responsible TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'info',
  priority INTEGER NOT NULL DEFAULT 0,
  published INTEGER NOT NULL DEFAULT 0,
  published_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  participant_id INTEGER,
  client_id TEXT,
  sender_name TEXT NOT NULL,
  sender_group TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  deleted_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_client ON messages(participant_id, client_id);
CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at);
CREATE TABLE IF NOT EXISTS crew_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phase TEXT NOT NULL DEFAULT 'setup',
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  needed INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_crew_tasks_date ON crew_tasks(date, start_time);
CREATE TABLE IF NOT EXISTS crew_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES crew_tasks(id) ON DELETE CASCADE,
  participant_id INTEGER,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_crew_assign_task ON crew_assignments(task_id);
CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ip TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  participant_id INTEGER,
  name TEXT NOT NULL,
  group_label TEXT NOT NULL DEFAULT '',
  check_in INTEGER NOT NULL,
  check_out INTEGER,
  note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'qr',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shifts_participant ON shifts(participant_id, check_out);
CREATE INDEX IF NOT EXISTS idx_shifts_in ON shifts(check_in);
CREATE TABLE IF NOT EXISTS incidents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  severity INTEGER NOT NULL DEFAULT 0,
  location TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);
`;

const REQUIRED_TABLES = ['settings', 'access_codes', 'participants', 'schedule_items', 'contacts', 'announcements', 'messages'];

class Database {
  constructor({ file, logger }) {
    this.file = file;
    this.logger = logger || console;
    this.SQL = null;
    this.db = null;
    this.dirty = false;
    this.saveTimer = null;
    this.lastSavedAt = null;
    this.lastError = null;
    this.periodic = null;
  }

  async open() {
    const initSqlJs = require('sql.js');
    const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm');
    const wasmBinary = fs.readFileSync(wasmPath);
    this.SQL = await initSqlJs({ wasmBinary });
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    if (fs.existsSync(this.file)) {
      const buf = fs.readFileSync(this.file);
      this.db = new this.SQL.Database(new Uint8Array(buf));
      this.logger.info(`Datenbank geladen: ${this.file} (${buf.length} Bytes)`);
    } else {
      this.db = new this.SQL.Database();
      this.logger.info(`Neue Datenbank angelegt: ${this.file}`);
    }
    this._prepare();
    this.saveNow();
    // Sicherheitsnetz: alle 10 s speichern, falls etwas ungespeichert ist.
    this.periodic = setInterval(() => { if (this.dirty) this.saveNow(); }, 10000);
    if (this.periodic.unref) this.periodic.unref();
  }

  _prepare() {
    this.db.run('PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA);
    for (const [table, col, def] of ADDED_COLUMNS) {
      const cols = this.all(`PRAGMA table_info(${table})`).map((c) => c.name);
      if (!cols.includes(col)) this.db.run(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
    }
    this.db.run("INSERT OR REPLACE INTO settings(key,value) VALUES('schema_version', ?)", [String(SCHEMA_VERSION)]);
  }

  /** Führt eine schreibende Anweisung aus. Gibt { changes, lastId } zurück. */
  run(sql, params = []) {
    this.db.run(sql, params);
    const changes = this.db.getRowsModified();
    const lastId = this.get('SELECT last_insert_rowid() AS id').id;
    this.markDirty();
    return { changes, lastId };
  }

  all(sql, params = []) {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      return rows;
    } finally {
      stmt.free();
    }
  }

  get(sql, params = []) {
    const rows = this.all(sql, params);
    return rows[0] || null;
  }

  transaction(fn) {
    this.db.exec('BEGIN');
    try {
      const r = fn();
      this.db.exec('COMMIT');
      this.markDirty();
      return r;
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch (_) { /* ignore */ }
      throw e;
    }
  }

  markDirty() {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => { this.saveTimer = null; this.saveNow(); }, 400);
  }

  /** Synchrones, atomares Speichern. */
  saveNow() {
    if (!this.db) return;
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    try {
      const data = this.db.export();
      // export() beendet laufende Transaktionen nicht, setzt aber PRAGMAs zurück
      this.db.run('PRAGMA foreign_keys = ON;');
      const tmp = this.file + '.tmp';
      const fd = fs.openSync(tmp, 'w');
      try {
        fs.writeSync(fd, data);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, this.file);
      this.dirty = false;
      this.lastSavedAt = Date.now();
      this.lastError = null;
    } catch (e) {
      this.lastError = e.message;
      this.logger.error('Fehler beim Speichern der Datenbank: ' + e.message);
    }
  }

  exportBuffer() {
    const data = this.db.export();
    this.db.run('PRAGMA foreign_keys = ON;');
    return Buffer.from(data);
  }

  /** Prüft, ob ein Puffer eine gültige Event-Manager-Datenbank ist. */
  validateBuffer(buf) {
    let test;
    try {
      test = new this.SQL.Database(new Uint8Array(buf));
      const res = test.exec("SELECT name FROM sqlite_master WHERE type='table'");
      const names = res.length ? res[0].values.map((r) => r[0]) : [];
      const missing = REQUIRED_TABLES.filter((t) => !names.includes(t));
      if (missing.length) throw new Error('Fehlende Tabellen: ' + missing.join(', '));
      const ic = test.exec('PRAGMA integrity_check');
      if (!ic.length || ic[0].values[0][0] !== 'ok') throw new Error('Integritätsprüfung fehlgeschlagen');
      return true;
    } finally {
      if (test) test.close();
    }
  }

  /** Ersetzt die laufende Datenbank durch den Inhalt eines Puffers. */
  replaceWith(buf) {
    this.validateBuffer(buf);
    const next = new this.SQL.Database(new Uint8Array(buf));
    const old = this.db;
    this.db = next;
    this._prepare();
    old.close();
    this.saveNow();
  }

  sizeOnDisk() {
    try { return fs.statSync(this.file).size; } catch (_) { return 0; }
  }

  close() {
    if (this.periodic) clearInterval(this.periodic);
    this.periodic = null;
    if (this.db) {
      this.saveNow();
      this.db.close();
      this.db = null;
    }
  }
}

module.exports = { Database };
