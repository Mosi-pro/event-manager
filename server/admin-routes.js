'use strict';
const express = require('express');
const fs = require('fs');
const sec = require('./security');
const { mapSchedule, mapContact, mapAnnouncement, mapMessage } = require('./repo');

const ANNOUNCEMENT_CATEGORIES = ['important', 'program', 'organisation', 'technical', 'info'];

function mountAdminRoutes(app, srv) {
  const r = express.Router();
  const db = srv.db;
  const repo = srv.repo;

  const auth = (req, res, next) => {
    const h = req.headers.authorization || '';
    const m = /^Bearer\s+(.+)$/i.exec(h);
    if (!m || !srv.checkAdminToken(m[1].trim())) return next(new sec.HttpError(401, 'Admin-Anmeldung erforderlich', 'admin_unauthenticated'));
    req.adminToken = m[1].trim();
    next();
  };

  const audit = (action, detail) => {
    repo.log(action, detail);
    srv.broadcastAdmin('activity', { ts: Date.now(), action, detail });
  };

  const wrap = (fn) => (req, res, next) => {
    try {
      const out = fn(req, res);
      if (out && typeof out.then === 'function') out.then((v) => { if (v !== undefined && !res.headersSent) res.json(v); }).catch(next);
      else if (out !== undefined && !res.headersSent) res.json(out);
    } catch (e) { next(e); }
  };

  const idParam = (req) => sec.cleanInt(req.params.id, { min: 1, field: 'ID' });
  const must = (row, what = 'Eintrag') => { if (!row) throw new sec.HttpError(404, `${what} nicht gefunden`); return row; };

  // ---- Anmeldung -----------------------------------------------------------
  r.get('/status', wrap((req) => ({
    configured: repo.isAdminConfigured(),
    localSetupAllowed: !repo.isAdminConfigured() && srv.isLoopback(req.socket.remoteAddress),
  })));

  r.post('/setup', wrap((req) => {
    if (!srv.isLoopback(req.socket.remoteAddress)) {
      throw new sec.HttpError(403, 'Die Ersteinrichtung ist nur direkt am Server-Laptop (Desktop-Anwendung oder localhost) möglich');
    }
    srv.setupAdmin(req.body && req.body.code);
    return { ok: true, token: srv.createAdminSession(srv.clientIp(req)) };
  }));

  r.post('/login', wrap((req) => {
    const ip = srv.clientIp(req);
    if (!srv.loginLimiter.hit(ip)) {
      throw new sec.HttpError(429, `Zu viele Anmeldeversuche. Bitte in ${Math.ceil(srv.loginLimiter.retryAfter(ip) / 60000)} Minute(n) erneut versuchen.`);
    }
    if (!repo.isAdminConfigured()) throw new sec.HttpError(409, 'Admin-Code noch nicht eingerichtet. Bitte die Ersteinrichtung in der Desktop-Anwendung durchführen.', 'not_configured');
    const code = String((req.body && req.body.code) || '');
    if (!code || code.length > 128 || !sec.verifySecret(code, repo.getSetting('admin_hash'))) {
      srv.logger.warn(`Fehlgeschlagene Admin-Anmeldung von ${ip}`);
      audit('admin.login_failed', ip);
      throw new sec.HttpError(401, 'Falscher Admin-Code');
    }
    audit('admin.login', ip);
    return { token: srv.createAdminSession(ip) };
  }));

  r.post('/logout', auth, wrap((req) => {
    db.run('DELETE FROM admin_sessions WHERE token_hash=?', [sec.tokenHash(req.adminToken)]);
    return { ok: true };
  }));

  // Alles darunter erfordert eine Admin-Sitzung
  r.use(auth);

  // ---- Übersicht -----------------------------------------------------------
  r.get('/overview', wrap(() => {
    const st = srv.status();
    const activity = db.all('SELECT ts, action, detail FROM admin_log ORDER BY id DESC LIMIT 25');
    // Nachrichtenaktivität der letzten 12 Stunden in 30-Minuten-Intervallen
    const bucket = 30 * 60000;
    const now = Date.now();
    const start = Math.floor((now - 12 * 3600000) / bucket) * bucket;
    const rows = db.all('SELECT (created_at/?)*? AS b, COUNT(*) AS n FROM messages WHERE created_at>=? AND deleted=0 GROUP BY b', [bucket, bucket, start]);
    const map = new Map(rows.map((x) => [x.b, x.n]));
    const series = [];
    for (let t = start; t <= now; t += bucket) series.push({ t, n: map.get(t) || 0 });
    const joins = db.all('SELECT (created_at/?)*? AS b, COUNT(*) AS n FROM participants WHERE created_at>=? GROUP BY b', [bucket, bucket, start]);
    const jmap = new Map(joins.map((x) => [x.b, x.n]));
    return { status: st, activity, series, joinSeries: series.map((s) => ({ t: s.t, n: jmap.get(s.t) || 0 })), onlineIds: [...srv.online.keys()] };
  }));

  r.get('/qr', wrap(async (req) => {
    const u = srv.urls();
    const target = req.query.target === 'hostname' && u.hostname ? u.hostname : u.primary;
    return { url: target, dataUrl: await srv.qrDataUrl(target) };
  }));

  // ---- Zugangscodes --------------------------------------------------------
  const codeInput = (b, partial = false) => {
    const out = {};
    if (!partial || b.code !== undefined) out.code = sec.cleanCode(b.code);
    if (!partial || b.label !== undefined) out.label = sec.cleanText(b.label, { max: 40, required: true, field: 'Gruppenname' });
    if (!partial || b.description !== undefined) out.description = sec.cleanText(b.description, { max: 200, field: 'Beschreibung' });
    if (!partial || b.canRead !== undefined) out.can_read = sec.cleanBool(b.canRead);
    if (!partial || b.canWrite !== undefined) out.can_write = sec.cleanBool(b.canWrite);
    if (!partial || b.canCheckin !== undefined) out.can_checkin = b.canCheckin === undefined ? 1 : sec.cleanBool(b.canCheckin);
    if (!partial || b.active !== undefined) out.active = b.active === undefined ? 1 : sec.cleanBool(b.active);
    if (out.can_write && out.can_read === 0) throw new sec.ValidationError('Schreibrecht setzt Leserecht voraus');
    return out;
  };

  r.get('/codes', wrap(() => ({ codes: repo.listCodes() })));

  r.post('/codes', wrap((req) => {
    const c = codeInput(req.body || {});
    if (repo.findCode(c.code)) throw new sec.HttpError(409, 'Dieser Code existiert bereits');
    const now = Date.now();
    const { lastId } = db.run('INSERT INTO access_codes(code,label,description,can_read,can_write,can_checkin,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
      [c.code, c.label, c.description, c.can_read, c.can_write, c.can_checkin, c.active, now, now]);
    audit('code.create', `${c.code} (${c.label})`);
    srv.emitStatus();
    return { code: repo.getCode(lastId) };
  }));

  r.put('/codes/:id', wrap((req) => {
    const id = idParam(req);
    const cur = must(repo.getCode(id), 'Code');
    const c = codeInput({ ...{ code: cur.code, label: cur.label, description: cur.description, canRead: cur.canRead, canWrite: cur.canWrite, canCheckin: cur.canCheckin, active: cur.active }, ...(req.body || {}) });
    const dup = repo.findCode(c.code);
    if (dup && dup.id !== id) throw new sec.HttpError(409, 'Dieser Code existiert bereits');
    db.run('UPDATE access_codes SET code=?, label=?, description=?, can_read=?, can_write=?, can_checkin=?, active=?, updated_at=? WHERE id=?',
      [c.code, c.label, c.description, c.can_read, c.can_write, c.can_checkin, c.active, Date.now(), id]);
    // Gruppennamen in bestehenden Nachrichten bleiben historisch erhalten.
    audit('code.update', `${c.code}: lesen=${c.can_read ? 'ja' : 'nein'}, schreiben=${c.can_write ? 'ja' : 'nein'}, aktiv=${c.active ? 'ja' : 'nein'}`);
    srv.notifyCodeChanged();
    srv.emitStatus();
    return { code: repo.getCode(id) };
  }));

  r.delete('/codes/:id', wrap((req) => {
    const id = idParam(req);
    const cur = must(repo.getCode(id), 'Code');
    db.transaction(() => {
      db.run('UPDATE participants SET revoked=1, code_id=NULL WHERE code_id=?', [id]);
      db.run('DELETE FROM access_codes WHERE id=?', [id]);
    });
    audit('code.delete', cur.code);
    srv.notifyCodeChanged();
    srv.emitStatus();
    return { ok: true };
  }));

  r.get('/codes/:id/participants', wrap((req) => {
    const id = idParam(req);
    must(repo.getCode(id), 'Code');
    const list = repo.listParticipants().filter((p) => p.code_id === id).map((p) => ({ ...publicParticipant(p), online: srv.online.has(p.id) }));
    return { participants: list };
  }));

  // ---- Teilnehmer ----------------------------------------------------------
  function publicParticipant(p) {
    return {
      id: p.id, name: p.name, code: p.code, group: p.group_label, codeId: p.code_id, createdAt: p.created_at, lastSeen: p.last_seen,
      banned: !!p.banned, revoked: !!p.revoked, ip: p.ip, userAgent: p.user_agent, messageCount: p.message_count,
    };
  }

  r.get('/participants', wrap(() => ({
    participants: repo.listParticipants().map((p) => ({ ...publicParticipant(p), online: srv.online.has(p.id) })),
  })));

  r.post('/participants/:id/ban', wrap((req) => {
    const id = idParam(req);
    const p = must(repo.participantById(id), 'Teilnehmer');
    db.transaction(() => {
      db.run('UPDATE participants SET banned=1 WHERE id=?', [id]);
      if (p.device_id) db.run('INSERT OR IGNORE INTO banned_devices(device_id,created_at) VALUES(?,?)', [p.device_id, Date.now()]);
    });
    srv.disconnectParticipant(id, 'banned', 'Du wurdest vom Administrator gesperrt.');
    audit('participant.ban', p.name);
    srv.emitStatus();
    return { ok: true };
  }));

  r.post('/participants/:id/unban', wrap((req) => {
    const id = idParam(req);
    const p = must(repo.participantById(id), 'Teilnehmer');
    db.transaction(() => {
      db.run('UPDATE participants SET banned=0 WHERE id=?', [id]);
      if (p.device_id) db.run('DELETE FROM banned_devices WHERE device_id=?', [p.device_id]);
    });
    audit('participant.unban', p.name);
    srv.emitStatus();
    return { ok: true };
  }));

  r.post('/participants/:id/logout', wrap((req) => {
    const id = idParam(req);
    const p = must(repo.participantById(id), 'Teilnehmer');
    db.run('UPDATE participants SET revoked=1 WHERE id=?', [id]);
    srv.disconnectParticipant(id, 'revoked', 'Du wurdest vom Administrator abgemeldet.');
    audit('participant.logout', p.name);
    srv.emitStatus();
    return { ok: true };
  }));

  r.delete('/participants/:id', wrap((req) => {
    const id = idParam(req);
    const p = must(repo.participantById(id), 'Teilnehmer');
    if (!p.revoked && !p.banned) throw new sec.ValidationError('Nur abgemeldete oder gesperrte Teilnehmer können entfernt werden');
    srv.disconnectParticipant(id, 'revoked');
    db.transaction(() => {
      // Auf-/Abbau-Zuweisungen bleiben als freier Name erhalten
      db.run('UPDATE crew_assignments SET participant_id=NULL WHERE participant_id=?', [id]);
      db.run('DELETE FROM participants WHERE id=?', [id]);
    });
    audit('participant.delete', p.name);
    srv.emitStatus();
    return { ok: true };
  }));

  // ---- Nachrichten ---------------------------------------------------------
  r.get('/messages', wrap((req) => {
    const limit = sec.cleanInt(req.query.limit, { min: 1, max: 500, def: 100, field: 'limit' });
    const before = req.query.before ? sec.cleanInt(req.query.before, { min: 1, field: 'before' }) : null;
    const q = sec.cleanText(req.query.q, { max: 100 });
    const pid = req.query.participant ? sec.cleanInt(req.query.participant, { min: 1 }) : null;
    const where = [];
    const params = [];
    if (before) { where.push('id<?'); params.push(before); }
    if (q) { where.push('(body LIKE ? OR sender_name LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
    if (pid) { where.push('participant_id=?'); params.push(pid); }
    params.push(limit);
    const rows = db.all(`SELECT * FROM messages ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`, params);
    return { messages: rows.map(mapMessage), hasMore: rows.length === limit };
  }));

  r.post('/messages', wrap((req) => {
    const msg = srv.postAdminMessage(req.body && req.body.body, req.body && req.body.sender);
    audit('message.admin', msg.body.slice(0, 80));
    return { message: msg };
  }));

  r.delete('/messages/:id', wrap((req) => {
    const id = idParam(req);
    const m = must(db.get('SELECT * FROM messages WHERE id=?', [id]), 'Nachricht');
    db.run('UPDATE messages SET deleted=1, deleted_at=? WHERE id=?', [Date.now(), id]);
    srv.broadcastChat('chat:deleted', { id });
    audit('message.delete', `#${id} von ${m.sender_name}`);
    srv.emitStatus();
    return { ok: true };
  }));

  r.post('/messages/:id/restore', wrap((req) => {
    const id = idParam(req);
    const m = must(db.get('SELECT * FROM messages WHERE id=?', [id]), 'Nachricht');
    db.run('UPDATE messages SET deleted=0, deleted_at=NULL WHERE id=?', [id]);
    srv.broadcastChat('chat:restored', mapMessage({ ...m, deleted: 0 }));
    audit('message.restore', `#${id} von ${m.sender_name}`);
    srv.emitStatus();
    return { ok: true };
  }));

  r.post('/participants/:id/purge-messages', wrap((req) => {
    const id = idParam(req);
    const p = must(repo.participantById(id), 'Teilnehmer');
    const ids = db.all('SELECT id FROM messages WHERE participant_id=? AND deleted=0', [id]).map((x) => x.id);
    db.run('UPDATE messages SET deleted=1, deleted_at=? WHERE participant_id=? AND deleted=0', [Date.now(), id]);
    for (const mid of ids) srv.broadcastChat('chat:deleted', { id: mid });
    audit('message.purge', `${ids.length} Nachrichten von ${p.name}`);
    srv.emitStatus();
    return { ok: true, count: ids.length };
  }));

  // ---- Zeitplan ------------------------------------------------------------
  const scheduleInput = (b) => {
    const event = repo.getEvent();
    const out = {
      day: sec.cleanInt(b.day, { min: 1, max: Math.max(1, event.days.length), field: 'Veranstaltungstag' }),
      start: sec.cleanTime(b.start, 'Startzeit'),
      end: sec.cleanTime(b.end, 'Endzeit'),
      title: sec.cleanText(b.title, { max: 120, required: true, field: 'Titel' }),
      description: sec.cleanText(b.description, { max: 2000, multiline: true, field: 'Beschreibung' }),
      location: sec.cleanText(b.location, { max: 120, field: 'Ort' }),
      responsible: sec.cleanText(b.responsible, { max: 120, field: 'Verantwortlich' }),
      category: sec.cleanText(b.category, { max: 40, field: 'Kategorie' }),
      active: b.active === undefined ? 1 : sec.cleanBool(b.active),
    };
    if (out.end <= out.start) throw new sec.ValidationError('Die Endzeit muss nach der Startzeit liegen');
    return out;
  };

  r.get('/schedule', wrap(() => ({ schedule: repo.listSchedule({ includeInactive: true }), event: repo.getEvent() })));

  r.post('/schedule', wrap((req) => {
    const s = scheduleInput(req.body || {});
    const now = Date.now();
    const { lastId } = db.run(`INSERT INTO schedule_items(day,start_time,end_time,title,description,location,responsible,category,active,sort_order,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, [s.day, s.start, s.end, s.title, s.description, s.location, s.responsible, s.category, s.active, now % 1e9, now, now]);
    audit('schedule.create', `Tag ${s.day} ${s.start} ${s.title}`);
    srv.broadcastContent('schedule');
    return { item: mapSchedule(db.get('SELECT * FROM schedule_items WHERE id=?', [lastId])) };
  }));

  r.put('/schedule/:id', wrap((req) => {
    const id = idParam(req);
    const cur = mapSchedule(must(db.get('SELECT * FROM schedule_items WHERE id=?', [id]), 'Programmpunkt'));
    const s = scheduleInput({ ...cur, ...(req.body || {}) });
    db.run(`UPDATE schedule_items SET day=?, start_time=?, end_time=?, title=?, description=?, location=?, responsible=?, category=?, active=?, updated_at=? WHERE id=?`,
      [s.day, s.start, s.end, s.title, s.description, s.location, s.responsible, s.category, s.active, Date.now(), id]);
    audit('schedule.update', `Tag ${s.day} ${s.start} ${s.title}${s.active ? '' : ' (deaktiviert)'}`);
    srv.broadcastContent('schedule');
    return { item: mapSchedule(db.get('SELECT * FROM schedule_items WHERE id=?', [id])) };
  }));

  /** Programmpunkt zeitlich verschieben (z. B. +15 Minuten Verzögerung). */
  r.post('/schedule/:id/shift', wrap((req) => {
    const id = idParam(req);
    const cur = mapSchedule(must(db.get('SELECT * FROM schedule_items WHERE id=?', [id]), 'Programmpunkt'));
    const minutes = sec.cleanInt(req.body && req.body.minutes, { min: -720, max: 720, field: 'Minuten' });
    const shift = (t) => {
      const [h, m] = t.split(':').map(Number);
      const total = h * 60 + m + minutes;
      if (total < 0 || total > 23 * 60 + 59) throw new sec.ValidationError('Verschiebung würde den Tag verlassen');
      return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
    };
    const start = shift(cur.start);
    const end = shift(cur.end);
    db.run('UPDATE schedule_items SET start_time=?, end_time=?, updated_at=? WHERE id=?', [start, end, Date.now(), id]);
    audit('schedule.shift', `${cur.title}: ${minutes > 0 ? '+' : ''}${minutes} min`);
    srv.broadcastContent('schedule');
    return { item: mapSchedule(db.get('SELECT * FROM schedule_items WHERE id=?', [id])) };
  }));

  /** Reihenfolge innerhalb gleicher Startzeit (oder allgemein) ändern. */
  r.post('/schedule/:id/move', wrap((req) => {
    const id = idParam(req);
    const cur = must(db.get('SELECT * FROM schedule_items WHERE id=?', [id]), 'Programmpunkt');
    const dir = req.body && req.body.direction === 'up' ? -1 : 1;
    const list = db.all('SELECT * FROM schedule_items WHERE day=? ORDER BY start_time, sort_order, id', [cur.day]);
    const idx = list.findIndex((x) => x.id === id);
    const other = list[idx + dir];
    if (!other) return { ok: true };
    db.transaction(() => {
      list.forEach((x, i) => db.run('UPDATE schedule_items SET sort_order=? WHERE id=?', [i, x.id]));
      db.run('UPDATE schedule_items SET sort_order=? WHERE id=?', [idx + dir, id]);
      db.run('UPDATE schedule_items SET sort_order=? WHERE id=?', [idx, other.id]);
      if (other.start_time !== cur.start_time) {
        // Beim Verschieben über eine andere Startzeit hinweg die Zeiten tauschen
        db.run('UPDATE schedule_items SET start_time=?, end_time=? WHERE id=?', [other.start_time, other.end_time, id]);
        db.run('UPDATE schedule_items SET start_time=?, end_time=? WHERE id=?', [cur.start_time, cur.end_time, other.id]);
      }
    });
    audit('schedule.move', `${cur.title} ${dir < 0 ? 'nach oben' : 'nach unten'}`);
    srv.broadcastContent('schedule');
    return { ok: true };
  }));

  r.delete('/schedule/:id', wrap((req) => {
    const id = idParam(req);
    const cur = must(db.get('SELECT * FROM schedule_items WHERE id=?', [id]), 'Programmpunkt');
    db.run('DELETE FROM schedule_items WHERE id=?', [id]);
    audit('schedule.delete', cur.title);
    srv.broadcastContent('schedule');
    return { ok: true };
  }));

  // ---- Auf- und Abbau ------------------------------------------------------
  const crewInput = (b) => {
    const phase = String(b.phase || '');
    if (!['setup', 'teardown'].includes(phase)) throw new sec.ValidationError('Phase muss Aufbau oder Abbau sein');
    const out = {
      phase,
      date: sec.cleanDate(b.date, 'Datum'),
      start: sec.cleanTime(b.start, 'Startzeit'),
      end: sec.cleanTime(b.end, 'Endzeit'),
      title: sec.cleanText(b.title, { max: 120, required: true, field: 'Aufgabe' }),
      description: sec.cleanText(b.description, { max: 2000, multiline: true, field: 'Beschreibung' }),
      location: sec.cleanText(b.location, { max: 120, field: 'Ort' }),
      needed: sec.cleanInt(b.needed, { min: 0, max: 500, def: 0, field: 'Benötigte Personen' }),
    };
    if (out.end <= out.start) throw new sec.ValidationError('Die Endzeit muss nach der Startzeit liegen');
    const list = b.assignees === undefined ? null : b.assignees;
    if (list !== null) {
      if (!Array.isArray(list) || list.length > 100) throw new sec.ValidationError('Ungültige Zuweisungen');
      const seen = new Set();
      out.assignees = [];
      for (const a of list) {
        let pid = null;
        let name;
        if (a && a.participantId) {
          pid = sec.cleanInt(a.participantId, { min: 1, field: 'Teilnehmer' });
          const p = repo.participantById(pid);
          if (!p) throw new sec.ValidationError('Teilnehmer nicht gefunden');
          name = p.name;
        } else {
          name = sec.cleanText(a && a.name, { max: 60, required: true, field: 'Name' });
        }
        const key = pid ? `p${pid}` : `n${name.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.assignees.push({ participantId: pid, name });
      }
    }
    return out;
  };

  const saveAssignees = (taskId, assignees) => {
    const before = new Set(db.all('SELECT participant_id FROM crew_assignments WHERE task_id=? AND participant_id IS NOT NULL', [taskId]).map((x) => x.participant_id));
    db.run('DELETE FROM crew_assignments WHERE task_id=?', [taskId]);
    const now = Date.now();
    for (const a of assignees) db.run('INSERT INTO crew_assignments(task_id,participant_id,name,created_at) VALUES(?,?,?,?)', [taskId, a.participantId, a.name, now]);
    return assignees.filter((a) => a.participantId && !before.has(a.participantId)).map((a) => a.participantId);
  };

  const notifyAssigned = (pids, task) => {
    if (!srv.io) return;
    for (const pid of pids) srv.io.to('p:' + pid).emit('crew:assigned', { id: task.id, title: task.title, phase: task.phase, date: task.date, start: task.start });
  };

  r.get('/crew', wrap(() => ({ tasks: repo.listCrew(), event: repo.getEvent() })));

  r.post('/crew', wrap((req) => {
    const t = crewInput(req.body || {});
    const now = Date.now();
    let newly = [];
    const id = db.transaction(() => {
      const { lastId } = db.run(`INSERT INTO crew_tasks(phase,date,start_time,end_time,title,description,location,needed,sort_order,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`, [t.phase, t.date, t.start, t.end, t.title, t.description, t.location, t.needed, 0, now, now]);
      if (t.assignees) newly = saveAssignees(lastId, t.assignees);
      return lastId;
    });
    const task = repo.getCrewTask(id);
    audit('crew.create', `${t.phase === 'setup' ? 'Aufbau' : 'Abbau'} ${t.date} ${t.start} ${t.title} (${task.assignees.length} Pers.)`);
    srv.broadcastContent('crew');
    notifyAssigned(newly, task);
    return { task };
  }));

  r.put('/crew/:id', wrap((req) => {
    const id = idParam(req);
    const cur = must(repo.getCrewTask(id), 'Aufgabe');
    const t = crewInput({ ...cur, assignees: undefined, ...(req.body || {}) });
    let newly = [];
    db.transaction(() => {
      db.run(`UPDATE crew_tasks SET phase=?, date=?, start_time=?, end_time=?, title=?, description=?, location=?, needed=?, updated_at=? WHERE id=?`,
        [t.phase, t.date, t.start, t.end, t.title, t.description, t.location, t.needed, Date.now(), id]);
      if (t.assignees) newly = saveAssignees(id, t.assignees);
    });
    const task = repo.getCrewTask(id);
    audit('crew.update', `${t.title} (${task.assignees.length} Pers.)`);
    srv.broadcastContent('crew');
    notifyAssigned(newly, task);
    return { task };
  }));

  r.delete('/crew/:id', wrap((req) => {
    const id = idParam(req);
    const cur = must(repo.getCrewTask(id), 'Aufgabe');
    db.transaction(() => {
      db.run('DELETE FROM crew_assignments WHERE task_id=?', [id]);
      db.run('DELETE FROM crew_tasks WHERE id=?', [id]);
    });
    audit('crew.delete', cur.title);
    srv.broadcastContent('crew');
    return { ok: true };
  }));

  // ---- Ansprechpartner -----------------------------------------------------
  const contactInput = (b) => {
    const email = sec.cleanText(b.email, { max: 120, field: 'E-Mail' });
    if (email && !/^[^\s@]+@[^\s@]+$/.test(email)) throw new sec.ValidationError('E-Mail-Adresse ist ungültig');
    const phone = sec.cleanText(b.phone, { max: 40, field: 'Telefon' });
    if (phone && !/^[+0-9 ()\/\-]{3,40}$/.test(phone)) throw new sec.ValidationError('Telefonnummer: nur Ziffern, +, Leerzeichen, ( ) / -');
    return {
      name: sec.cleanText(b.name, { max: 80, required: true, field: 'Name' }),
      role: sec.cleanText(b.role, { max: 80, field: 'Zuständigkeit' }),
      description: sec.cleanText(b.description, { max: 500, multiline: true, field: 'Beschreibung' }),
      phone, email,
      active: b.active === undefined ? 1 : sec.cleanBool(b.active),
    };
  };

  r.get('/contacts', wrap(() => ({ contacts: repo.listContacts({ includeInactive: true }) })));

  r.post('/contacts', wrap((req) => {
    const c = contactInput(req.body || {});
    const now = Date.now();
    const max = db.get('SELECT COALESCE(MAX(sort_order),0) AS m FROM contacts').m;
    const { lastId } = db.run('INSERT INTO contacts(name,role,description,phone,email,active,sort_order,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
      [c.name, c.role, c.description, c.phone, c.email, c.active, max + 1, now, now]);
    audit('contact.create', `${c.name} (${c.role})`);
    srv.broadcastContent('contacts');
    return { contact: mapContact(db.get('SELECT * FROM contacts WHERE id=?', [lastId])) };
  }));

  r.put('/contacts/:id', wrap((req) => {
    const id = idParam(req);
    const cur = mapContact(must(db.get('SELECT * FROM contacts WHERE id=?', [id]), 'Ansprechpartner'));
    const c = contactInput({ ...cur, ...(req.body || {}) });
    db.run('UPDATE contacts SET name=?, role=?, description=?, phone=?, email=?, active=?, updated_at=? WHERE id=?',
      [c.name, c.role, c.description, c.phone, c.email, c.active, Date.now(), id]);
    audit('contact.update', c.name);
    srv.broadcastContent('contacts');
    return { contact: mapContact(db.get('SELECT * FROM contacts WHERE id=?', [id])) };
  }));

  r.post('/contacts/:id/move', wrap((req) => {
    const id = idParam(req);
    const list = db.all('SELECT id FROM contacts ORDER BY sort_order, id');
    const idx = list.findIndex((x) => x.id === id);
    if (idx < 0) throw new sec.HttpError(404, 'Ansprechpartner nicht gefunden');
    const j = idx + (req.body && req.body.direction === 'up' ? -1 : 1);
    if (j < 0 || j >= list.length) return { ok: true };
    [list[idx], list[j]] = [list[j], list[idx]];
    db.transaction(() => list.forEach((x, i) => db.run('UPDATE contacts SET sort_order=? WHERE id=?', [i + 1, x.id])));
    srv.broadcastContent('contacts');
    return { ok: true };
  }));

  r.delete('/contacts/:id', wrap((req) => {
    const id = idParam(req);
    const cur = must(db.get('SELECT * FROM contacts WHERE id=?', [id]), 'Ansprechpartner');
    db.run('DELETE FROM contacts WHERE id=?', [id]);
    audit('contact.delete', cur.name);
    srv.broadcastContent('contacts');
    return { ok: true };
  }));

  // ---- Ankündigungen -------------------------------------------------------
  const annInput = (b) => {
    const category = String(b.category || 'info');
    if (!ANNOUNCEMENT_CATEGORIES.includes(category)) throw new sec.ValidationError('Ungültige Kategorie');
    return {
      title: sec.cleanText(b.title, { max: 120, required: true, field: 'Titel' }),
      body: sec.cleanText(b.body, { max: 3000, multiline: true, field: 'Text' }),
      category,
      priority: sec.cleanInt(b.priority, { min: 0, max: 2, def: 0, field: 'Priorität' }),
      published: sec.cleanBool(b.published),
    };
  };

  r.get('/announcements', wrap(() => ({ announcements: repo.listAnnouncements({ includeUnpublished: true }) })));

  r.post('/announcements', wrap((req) => {
    const a = annInput(req.body || {});
    const now = Date.now();
    const { lastId } = db.run('INSERT INTO announcements(title,body,category,priority,published,published_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',
      [a.title, a.body, a.category, a.priority, a.published, a.published ? now : null, now, now]);
    const ann = mapAnnouncement(db.get('SELECT * FROM announcements WHERE id=?', [lastId]));
    audit('announcement.create', `${a.title}${a.published ? ' (veröffentlicht)' : ' (Entwurf)'}`);
    srv.broadcastContent('announcements');
    if (a.published && srv.io) srv.io.emit('announcement:new', ann);
    return { announcement: ann };
  }));

  r.put('/announcements/:id', wrap((req) => {
    const id = idParam(req);
    const cur = mapAnnouncement(must(db.get('SELECT * FROM announcements WHERE id=?', [id]), 'Ankündigung'));
    const a = annInput({ ...cur, ...(req.body || {}) });
    const now = Date.now();
    const publishedAt = a.published ? (cur.published ? cur.publishedAt : now) : null;
    db.run('UPDATE announcements SET title=?, body=?, category=?, priority=?, published=?, published_at=?, updated_at=? WHERE id=?',
      [a.title, a.body, a.category, a.priority, a.published, publishedAt, now, id]);
    const ann = mapAnnouncement(db.get('SELECT * FROM announcements WHERE id=?', [id]));
    audit(a.published && !cur.published ? 'announcement.publish' : (!a.published && cur.published ? 'announcement.unpublish' : 'announcement.update'), a.title);
    srv.broadcastContent('announcements');
    if (a.published && !cur.published && srv.io) srv.io.emit('announcement:new', ann);
    return { announcement: ann };
  }));

  r.delete('/announcements/:id', wrap((req) => {
    const id = idParam(req);
    const cur = must(db.get('SELECT * FROM announcements WHERE id=?', [id]), 'Ankündigung');
    db.run('DELETE FROM announcements WHERE id=?', [id]);
    audit('announcement.delete', cur.title);
    srv.broadcastContent('announcements');
    return { ok: true };
  }));

  // ---- Einstellungen -------------------------------------------------------
  r.get('/settings', wrap(() => ({
    event: repo.getEvent(),
    config: srv.config,
    urls: srv.urls(),
    dataDir: srv.dataDir,
    timezones: typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['Europe/Berlin'],
  })));

  r.put('/settings/event', wrap((req) => {
    const b = req.body || {};
    const name = sec.cleanText(b.name, { max: 80, required: true, field: 'Veranstaltungsname' });
    const subtitle = sec.cleanText(b.subtitle, { max: 120, field: 'Untertitel' });
    const tz = String(b.timezone || 'Europe/Berlin');
    try { new Intl.DateTimeFormat('de-DE', { timeZone: tz }); } catch (_) { throw new sec.ValidationError('Unbekannte Zeitzone'); }
    if (!Array.isArray(b.days) || b.days.length < 1 || b.days.length > 14) throw new sec.ValidationError('Es werden 1 bis 14 Veranstaltungstage benötigt');
    const days = b.days.map((d, i) => ({
      date: sec.cleanDate(d && d.date, `Datum Tag ${i + 1}`),
      label: sec.cleanText(d && d.label, { max: 40, field: `Bezeichnung Tag ${i + 1}` }) || `Tag ${i + 1}`,
    }));
    const oldCount = repo.getEvent().days.length;
    if (days.length < oldCount) {
      const orphan = db.get('SELECT COUNT(*) AS n FROM schedule_items WHERE day>?', [days.length]).n;
      if (orphan > 0) throw new sec.ValidationError(`Es gibt noch ${orphan} Programmpunkt(e) an entfernten Tagen. Bitte zuerst verschieben oder löschen.`);
    }
    db.transaction(() => {
      repo.setSetting('event_name', name);
      repo.setSetting('event_subtitle', subtitle);
      repo.setSetting('timezone', tz);
      repo.setSetting('event_days', JSON.stringify(days));
    });
    audit('settings.event', `${name}, ${days.length} Tag(e), ${tz}`);
    srv.broadcastContent('event');
    srv.emitStatus();
    return { event: repo.getEvent() };
  }));

  r.put('/settings/server', wrap((req) => {
    const b = req.body || {};
    const { config, portChanged } = srv.updateConfig({
      port: b.port, hostname: b.hostname, mdns: b.mdns, preferredIp: b.preferredIp,
      backupIntervalMinutes: b.backupIntervalMinutes, backupKeep: b.backupKeep,
    });
    audit('settings.server', `Port ${config.port}, Host ${config.hostname}.local, Sicherung alle ${config.backupIntervalMinutes} min`);
    if (portChanged) {
      srv.logger.warn(`Port geändert auf ${config.port}. Server wird neu gestartet …`);
      setTimeout(() => srv.restart().catch((e) => srv.logger.error('Neustart fehlgeschlagen: ' + e.message)), 800);
    }
    return { config, portChanged, urls: srv.urls() };
  }));

  r.post('/settings/admin-code', wrap((req) => {
    const b = req.body || {};
    srv.changeAdminCode(b.current, b.next);
    return { ok: true };
  }));

  // ---- Datenbank & Sicherungen ---------------------------------------------
  r.get('/backups', wrap(() => ({ backups: srv.backups.list(), database: srv.status().database, interval: srv.config.backupIntervalMinutes })));

  r.post('/backups', wrap(() => {
    const b = srv.backups.create('manual');
    audit('backup.create', b.name);
    srv.emitStatus();
    return { backup: b };
  }));

  r.get('/backups/:name/download', (req, res, next) => {
    try {
      const p = srv.backups.resolve(req.params.name);
      res.download(p, req.params.name);
    } catch (e) { next(e); }
  });

  r.post('/backups/:name/restore', wrap((req) => {
    withSessionsKept(() => srv.backups.restore(req.params.name));
    afterRestore(`Wiederhergestellt aus ${req.params.name}`);
    return { ok: true };
  }));

  r.delete('/backups/:name', wrap((req) => {
    srv.backups.remove(req.params.name);
    audit('backup.delete', req.params.name);
    return { ok: true };
  }));

  r.post('/restore-upload', express.raw({ type: 'application/octet-stream', limit: '512mb' }), wrap((req) => {
    if (!Buffer.isBuffer(req.body) || req.body.length < 100) throw new sec.ValidationError('Keine gültige Datei empfangen');
    if (req.body.slice(0, 15).toString('latin1') !== 'SQLite format 3') throw new sec.ValidationError('Die Datei ist keine SQLite-Datenbank');
    try { withSessionsKept(() => srv.backups.restoreFromBuffer(req.body)); } catch (e) { throw new sec.ValidationError('Wiederherstellung abgelehnt: ' + e.message); }
    afterRestore('Wiederhergestellt aus hochgeladener Datei');
    return { ok: true };
  }));

  /** Admin-Sitzungen bleiben nach einer Wiederherstellung gültig. */
  function withSessionsKept(fn) {
    if (srv.demoSim) srv.demoSim.stop();
    srv.restoreKeepingSessions(fn);
  }

  function afterRestore(detail) {
    srv.repo.log('backup.restore', detail);
    srv.broadcastContent('all');
    // Alle Verbindungen neu prüfen: Sitzungen aus der wiederhergestellten DB gelten
    srv.notifyCodeChanged();
    srv.emitStatus();
  }

  r.get('/export/database', (req, res) => {
    const buf = srv.db.exportBuffer();
    res.setHeader('Content-Type', 'application/vnd.sqlite3');
    res.setHeader('Content-Disposition', `attachment; filename="eventmanager-export-${new Date().toISOString().slice(0, 10)}.sqlite"`);
    res.send(buf);
  });

  r.get('/export/messages.csv', (req, res) => {
    const rows = db.all('SELECT * FROM messages ORDER BY id');
    const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const tz = repo.getEvent().timezone;
    const fmt = new Intl.DateTimeFormat('de-DE', { timeZone: tz, dateStyle: 'short', timeStyle: 'medium' });
    const lines = ['ID;Zeit;Absender;Gruppe;Nachricht;Gelöscht'];
    for (const m of rows) lines.push([m.id, fmt.format(new Date(m.created_at)), m.sender_name, m.sender_group, m.body, m.deleted ? 'ja' : 'nein'].map(esc).join(';'));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="chat-export-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send('﻿' + lines.join('\r\n'));
  });

  r.get('/export/data.json', (req, res) => {
    const data = {
      exportedAt: new Date().toISOString(),
      event: repo.getEvent(),
      codes: repo.listCodes(),
      participants: repo.listParticipants().map((p) => ({ id: p.id, name: p.name, group: p.group_label, createdAt: p.created_at, banned: !!p.banned })),
      schedule: repo.listSchedule({ includeInactive: true }),
      contacts: repo.listContacts({ includeInactive: true }),
      crew: repo.listCrew(),
      announcements: repo.listAnnouncements({ includeUnpublished: true }),
      messages: db.all('SELECT * FROM messages ORDER BY id').map(mapMessage),
      shifts: repo.listShifts(),
      incidents: repo.listIncidents(),
    };
    res.setHeader('Content-Disposition', `attachment; filename="eventmanager-export-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json(data);
  });

  r.get('/logs', wrap(() => ({ logs: srv.logger.recent(300) })));

  r.get('/log-files', wrap(() => {
    const files = fs.readdirSync(srv.paths.logs).filter((f) => /^server-\d{4}-\d{2}-\d{2}\.log$/.test(f)).sort().reverse();
    return { files };
  }));

  app.use('/api/admin', r);
}

module.exports = { mountAdminRoutes };
