'use strict';
/** Datenzugriff (Repository) über der Datenbankschicht. */
const { cleanDate } = require('./security');

const DEFAULT_CODES = [
  { code: 'TECHNIK', label: 'Technik', description: 'Technik-Team', can_read: 1, can_write: 1 },
  { code: 'TECHNIKLEITUNG', label: 'Technikleitung', description: 'Technische Leitung', can_read: 1, can_write: 1 },
  { code: 'ORGANISATION', label: 'Organisation', description: 'Organisationsteam', can_read: 1, can_write: 1 },
  { code: 'HELFER', label: 'Helfer', description: 'Helferinnen und Helfer', can_read: 1, can_write: 0 },
  { code: 'GAST', label: 'Gast', description: 'Gäste', can_read: 1, can_write: 0, can_checkin: 0 },
];

function todayInTz(tz, offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  return parts; // YYYY-MM-DD
}

class Repo {
  constructor(db) { this.db = db; }

  // ---- Einstellungen -------------------------------------------------------
  getSetting(key, def = null) {
    const r = this.db.get('SELECT value FROM settings WHERE key=?', [key]);
    return r ? r.value : def;
  }

  setSetting(key, value) {
    this.db.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [key, value == null ? null : String(value)]);
  }

  seedDefaults() {
    if (this.getSetting('seeded') === '1') return;
    const now = Date.now();
    const tz = 'Europe/Berlin';
    this.db.transaction(() => {
      this.setSetting('event_name', 'Event Manager');
      this.setSetting('timezone', tz);
      this.setSetting('event_days', JSON.stringify([
        { date: todayInTz(tz, 0), label: 'Tag 1' },
        { date: todayInTz(tz, 1), label: 'Tag 2' },
      ]));
      for (const c of DEFAULT_CODES) {
        this.db.run('INSERT OR IGNORE INTO access_codes(code,label,description,can_read,can_write,can_checkin,active,created_at,updated_at) VALUES(?,?,?,?,?,?,1,?,?)',
          [c.code, c.label, c.description, c.can_read, c.can_write, c.can_checkin === 0 ? 0 : 1, now, now]);
      }
      this.setSetting('seeded', '1');
    });
  }

  getEvent() {
    let days = [];
    try { days = JSON.parse(this.getSetting('event_days', '[]')); } catch (_) { days = []; }
    days = Array.isArray(days) ? days.filter((d) => d && d.date).map((d, i) => {
      try { return { date: cleanDate(d.date), label: String(d.label || `Tag ${i + 1}`).slice(0, 40) }; } catch (_) { return null; }
    }).filter(Boolean) : [];
    return {
      name: this.getSetting('event_name', 'Event Manager'),
      subtitle: this.getSetting('event_subtitle', ''),
      timezone: this.getSetting('timezone', 'Europe/Berlin'),
      days,
    };
  }

  getBranding() {
    const color = this.getSetting('brand_color', '');
    return {
      color: /^#[0-9a-f]{6}$/i.test(color || '') ? color : '',
      company: this.getSetting('brand_company', '') || '',
      logo: this.getSetting('brand_logo', '') || '',
    };
  }

  // ---- Schichten -----------------------------------------------------------
  openShift(participantId) {
    const r = this.db.get('SELECT * FROM shifts WHERE participant_id=? AND check_out IS NULL ORDER BY id DESC LIMIT 1', [participantId]);
    return r ? mapShift(r) : null;
  }

  listShifts({ from, to } = {}) {
    const where = [];
    const params = [];
    if (from) { where.push('COALESCE(check_out, ?) >= ?'); params.push(Date.now(), from); }
    if (to) { where.push('check_in < ?'); params.push(to); }
    return this.db.all(`SELECT * FROM shifts ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY check_in DESC, id DESC`, params).map(mapShift);
  }

  listIncidents() {
    return this.db.all('SELECT * FROM incidents ORDER BY ts DESC, id DESC').map(mapIncident);
  }

  isAdminConfigured() { return !!this.getSetting('admin_hash'); }

  // ---- Zugangscodes --------------------------------------------------------
  listCodes() {
    return this.db.all(`SELECT c.*,
        (SELECT COUNT(*) FROM participants p WHERE p.code_id=c.id AND p.revoked=0 AND p.banned=0) AS participant_count
      FROM access_codes c ORDER BY c.label COLLATE NOCASE`).map(mapCode);
  }

  getCode(id) { const r = this.db.get('SELECT * FROM access_codes WHERE id=?', [id]); return r ? mapCode(r) : null; }

  findCode(code) { const r = this.db.get('SELECT * FROM access_codes WHERE code=? COLLATE NOCASE', [code]); return r ? mapCode(r) : null; }

  // ---- Teilnehmer ----------------------------------------------------------
  participantByTokenHash(h) {
    return this.db.get(`SELECT p.*, c.code AS code, c.label AS group_label, c.can_read, c.can_write, c.can_checkin, c.active AS code_active
      FROM participants p LEFT JOIN access_codes c ON c.id=p.code_id WHERE p.token_hash=?`, [h]);
  }

  participantById(id) {
    return this.db.get(`SELECT p.*, c.code AS code, c.label AS group_label, c.can_read, c.can_write, c.can_checkin, c.active AS code_active
      FROM participants p LEFT JOIN access_codes c ON c.id=p.code_id WHERE p.id=?`, [id]);
  }

  listParticipants() {
    return this.db.all(`SELECT p.id, p.name, p.code_id, p.created_at, p.last_seen, p.banned, p.revoked, p.ip, p.user_agent,
        c.code, c.label AS group_label, c.active AS code_active,
        (SELECT COUNT(*) FROM messages m WHERE m.participant_id=p.id AND m.deleted=0) AS message_count
      FROM participants p LEFT JOIN access_codes c ON c.id=p.code_id ORDER BY p.last_seen DESC`);
  }

  isDeviceBanned(deviceId) {
    if (!deviceId) return false;
    return !!this.db.get('SELECT 1 AS x FROM banned_devices WHERE device_id=?', [deviceId]);
  }

  // ---- Inhalte -------------------------------------------------------------
  listSchedule({ includeInactive = false } = {}) {
    return this.db.all(`SELECT * FROM schedule_items ${includeInactive ? '' : 'WHERE active=1'}
      ORDER BY day, start_time, sort_order, id`).map(mapSchedule);
  }

  listContacts({ includeInactive = false } = {}) {
    return this.db.all(`SELECT * FROM contacts ${includeInactive ? '' : 'WHERE active=1'} ORDER BY sort_order, id`).map(mapContact);
  }

  listAnnouncements({ includeUnpublished = false } = {}) {
    return this.db.all(`SELECT * FROM announcements ${includeUnpublished ? '' : 'WHERE published=1'}
      ORDER BY priority DESC, COALESCE(published_at, created_at) DESC`).map(mapAnnouncement);
  }

  // ---- Auf- und Abbau ------------------------------------------------------
  listCrew() {
    const tasks = this.db.all('SELECT * FROM crew_tasks ORDER BY date, start_time, sort_order, id');
    const assigns = this.db.all('SELECT * FROM crew_assignments ORDER BY id');
    const byTask = new Map();
    for (const a of assigns) {
      if (!byTask.has(a.task_id)) byTask.set(a.task_id, []);
      byTask.get(a.task_id).push({ id: a.id, participantId: a.participant_id, name: a.name });
    }
    return tasks.map((t) => mapCrewTask(t, byTask.get(t.id) || []));
  }

  getCrewTask(id) {
    const t = this.db.get('SELECT * FROM crew_tasks WHERE id=?', [id]);
    if (!t) return null;
    const a = this.db.all('SELECT * FROM crew_assignments WHERE task_id=? ORDER BY id', [id]);
    return mapCrewTask(t, a.map((x) => ({ id: x.id, participantId: x.participant_id, name: x.name })));
  }

  // ---- Nachrichten ---------------------------------------------------------
  messagesBefore(beforeId, limit, { includeDeleted = false } = {}) {
    const where = [];
    const params = [];
    if (!includeDeleted) where.push('deleted=0');
    if (beforeId) { where.push('id<?'); params.push(beforeId); }
    params.push(limit);
    const rows = this.db.all(`SELECT * FROM messages ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`, params);
    return rows.reverse().map(mapMessage);
  }

  messagesAfter(afterId, limit) {
    return this.db.all('SELECT * FROM messages WHERE id>? AND deleted=0 ORDER BY id ASC LIMIT ?', [afterId, limit]).map(mapMessage);
  }

  deletedSince(ts) {
    return this.db.all('SELECT id FROM messages WHERE deleted=1 AND deleted_at>=?', [ts]).map((r) => r.id);
  }

  log(action, detail = '') {
    this.db.run('INSERT INTO admin_log(ts,action,detail) VALUES(?,?,?)', [Date.now(), action, String(detail).slice(0, 500)]);
    // Protokoll begrenzen
    this.db.run('DELETE FROM admin_log WHERE id < (SELECT COALESCE(MAX(id),0) - 5000 FROM admin_log)');
  }

  counts() {
    const g = (sql) => this.db.get(sql).n;
    return {
      participants: g('SELECT COUNT(*) AS n FROM participants WHERE revoked=0 AND banned=0'),
      participantsTotal: g('SELECT COUNT(*) AS n FROM participants'),
      messages: g('SELECT COUNT(*) AS n FROM messages WHERE deleted=0'),
      codesActive: g('SELECT COUNT(*) AS n FROM access_codes WHERE active=1'),
      codesTotal: g('SELECT COUNT(*) AS n FROM access_codes'),
      schedule: g('SELECT COUNT(*) AS n FROM schedule_items'),
      contacts: g('SELECT COUNT(*) AS n FROM contacts'),
      announcements: g('SELECT COUNT(*) AS n FROM announcements WHERE published=1'),
      checkedIn: g('SELECT COUNT(*) AS n FROM shifts WHERE check_out IS NULL'),
    };
  }
}

function mapCode(r) {
  return {
    id: r.id, code: r.code, label: r.label, description: r.description,
    canRead: !!r.can_read, canWrite: !!r.can_write, canCheckin: r.can_checkin === undefined ? true : !!r.can_checkin, active: !!r.active,
    createdAt: r.created_at, updatedAt: r.updated_at,
    participantCount: r.participant_count != null ? r.participant_count : undefined,
  };
}

function mapSchedule(r) {
  return {
    id: r.id, day: r.day, start: r.start_time, end: r.end_time, title: r.title, description: r.description,
    location: r.location, responsible: r.responsible, category: r.category, active: !!r.active, sortOrder: r.sort_order,
  };
}

function mapContact(r) {
  return { id: r.id, name: r.name, role: r.role, description: r.description, phone: r.phone, email: r.email, active: !!r.active, sortOrder: r.sort_order };
}

function mapAnnouncement(r) {
  return {
    id: r.id, title: r.title, body: r.body, category: r.category, priority: r.priority, published: !!r.published,
    publishedAt: r.published_at, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

function mapCrewTask(r, assignees) {
  return {
    id: r.id, phase: r.phase, date: r.date, start: r.start_time, end: r.end_time, title: r.title,
    description: r.description, location: r.location, needed: r.needed, assignees,
  };
}

function mapShift(r) {
  const end = r.check_out || Date.now();
  return {
    id: r.id, participantId: r.participant_id, name: r.name, group: r.group_label, checkIn: r.check_in, checkOut: r.check_out,
    open: !r.check_out, minutes: Math.max(0, Math.round((end - r.check_in) / 60000)), note: r.note, source: r.source,
  };
}

function mapIncident(r) {
  return { id: r.id, ts: r.ts, title: r.title, body: r.body, severity: r.severity, location: r.location };
}

function mapMessage(r) {
  return {
    id: r.id, pid: r.participant_id, name: r.sender_name, group: r.sender_group, body: r.body, ts: r.created_at,
    deleted: !!r.deleted, clientId: r.client_id || undefined,
  };
}

module.exports = { Repo, mapShift, mapIncident, mapCrewTask, mapCode, mapSchedule, mapContact, mapAnnouncement, mapMessage, todayInTz };
