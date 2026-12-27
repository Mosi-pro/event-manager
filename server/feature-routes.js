'use strict';
/**
 * Erweiterungen: Schicht-Check-in & Arbeitszeiten, Vorfälle & Event-Bericht,
 * Branding, Lizenz, Demo-Modus, Vorlagen & Zeitplan-Import.
 */
const express = require('express');
const sec = require('./security');
const { mapShift, mapIncident } = require('./repo');
const { hoursPdf, reportPdf, totalsByPerson } = require('./pdf');
const { writeXlsx, readTable } = require('./xlsx');
const { seedDemo, clearContent } = require('./demo');
const { buildTemplate, validateTemplate, applyTemplate, parseScheduleRows } = require('./templates');

const fileSafe = (s) => String(s).replace(/[^A-Za-z0-9ÄÖÜäöüß _-]/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'Event';
const today = () => new Date().toISOString().slice(0, 10);

/** Ortszeit (YYYY-MM-DDTHH:MM in Zeitzone tz) → Unix-Millisekunden. */
function zonedEpoch(local, tz, field) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/.exec(String(local || '').trim());
  if (!m) throw new sec.ValidationError(`${field}: Datum und Uhrzeit erwartet`);
  const want = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let t = want;
  for (let i = 0; i < 3; i++) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    const seen = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
    t += want - seen;
  }
  return t;
}

function mountFeatureRoutes(app, srv) {
  const db = srv.db;
  const repo = srv.repo;
  const pub = express.Router();
  const r = express.Router();

  const wrap = (fn) => (req, res, next) => {
    try {
      const out = fn(req, res);
      if (out && typeof out.then === 'function') out.then((v) => { if (v !== undefined && !res.headersSent) res.json(v); }).catch(next);
      else if (out !== undefined && !res.headersSent) res.json(out);
    } catch (e) { next(e); }
  };
  const idParam = (req) => sec.cleanInt(req.params.id, { min: 1, field: 'ID' });
  const audit = (action, detail) => { repo.log(action, detail); srv.broadcastAdmin('activity', { ts: Date.now(), action, detail }); };
  const brand = () => ({ ...repo.getBranding(), trial: !srv.license.info().licensed });
  const send = (res, buf, type, name) => {
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(buf);
  };

  // =====================================================================
  // Schicht-Check-in (Teilnehmer)
  // =====================================================================
  const stationKey = () => {
    let k = repo.getSetting('checkin_key');
    if (!k) { k = sec.randomToken().slice(0, 24); repo.setSetting('checkin_key', k); }
    return k;
  };
  const stationUrl = (base) => `${base || srv.urls().primary}/checkin?k=${encodeURIComponent(stationKey())}`;

  const shiftChanged = (pid, detail) => {
    srv.broadcastAdmin('shifts:changed', {});
    if (pid && srv.io) srv.io.to('p:' + pid).emit('shift:changed', { shift: repo.openShift(pid) });
    if (detail) audit(detail[0], detail[1]);
    srv.emitStatus();
  };

  const myShifts = (p) => {
    const list = db.all('SELECT * FROM shifts WHERE participant_id=? ORDER BY check_in DESC LIMIT 20', [p.id]).map(mapShift);
    return { enabled: !!p.can_checkin, open: list.find((s) => s.open) || null, recent: list.slice(0, 8), totalMinutes: list.reduce((a, s) => a + s.minutes, 0) };
  };

  pub.get('/shift', srv.requireParticipant(), wrap((req) => myShifts(req.participant)));

  pub.post('/shift/checkin', srv.requireParticipant(), wrap((req) => {
    const p = req.participant;
    if (!srv.shiftLimiter.hit('p' + p.id)) throw new sec.HttpError(429, 'Bitte kurz warten und erneut scannen.');
    if (!p.can_checkin) throw new sec.HttpError(403, 'Für deine Gruppe ist keine Zeiterfassung vorgesehen.', 'no_checkin');
    const key = String((req.body && req.body.key) || '');
    const expected = stationKey();
    if (!key || key.length !== expected.length || !require('crypto').timingSafeEqual(Buffer.from(key), Buffer.from(expected))) {
      throw new sec.HttpError(403, 'Dieser QR-Code ist nicht (mehr) gültig. Bitte den aktuellen Code an der Check-in-Station scannen.', 'bad_station');
    }
    const now = Date.now();
    const open = repo.openShift(p.id);
    let action;
    if (open) {
      if (now - open.checkIn < 60000) return { ...myShifts(p), action: 'none', message: 'Du bist bereits eingecheckt.' };
      db.run('UPDATE shifts SET check_out=?, updated_at=? WHERE id=?', [now, now, open.id]);
      action = 'checkout';
    } else {
      db.run('INSERT INTO shifts(participant_id,name,group_label,check_in,check_out,note,source,created_at,updated_at) VALUES(?,?,?,?,NULL,?,?,?,?)',
        [p.id, p.name, p.group_label || '', now, '', 'qr', now, now]);
      action = 'checkin';
    }
    shiftChanged(p.id, [action === 'checkin' ? 'shift.checkin' : 'shift.checkout', p.name]);
    return { ...myShifts(p), action };
  }));

  pub.post('/shift/checkout', srv.requireParticipant(), wrap((req) => {
    const p = req.participant;
    const open = repo.openShift(p.id);
    if (!open) throw new sec.HttpError(409, 'Du bist nicht eingecheckt.');
    const now = Date.now();
    db.run('UPDATE shifts SET check_out=?, updated_at=? WHERE id=?', [now, now, open.id]);
    shiftChanged(p.id, ['shift.checkout', p.name]);
    return { ...myShifts(p), action: 'checkout' };
  }));

  // Branding ist öffentlich (Login-Seite zeigt Logo/Farbe)
  pub.get('/branding', (req, res) => {
    const b = repo.getBranding();
    const lic = srv.license.info();
    res.json({ ...b, trial: lic.trial, licensee: lic.licensee });
  });

  app.use('/api', pub);

  // =====================================================================
  // Admin
  // =====================================================================
  r.use((req, res, next) => {
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
    if (!m || !srv.checkAdminToken(m[1].trim())) return next(new sec.HttpError(401, 'Admin-Anmeldung erforderlich', 'admin_unauthenticated'));
    next();
  });

  // ---- Schichten ------------------------------------------------------------
  const rangeOf = (q) => {
    const tz = repo.getEvent().timezone;
    const from = q.from ? zonedEpoch(`${sec.cleanDate(q.from, 'Von')}T00:00`, tz, 'Von') : null;
    const to = q.to ? zonedEpoch(`${sec.cleanDate(q.to, 'Bis')}T00:00`, tz, 'Bis') + 86400000 : null;
    return { from, to };
  };

  r.get('/shifts', wrap((req) => {
    const shifts = repo.listShifts(rangeOf(req.query));
    return { shifts, totals: totalsByPerson(shifts), openCount: shifts.filter((s) => s.open).length, stationUrl: stationUrl() };
  }));

  r.get('/shifts/station', wrap(async (req) => {
    const u = srv.urls();
    const base = req.query.target === 'hostname' && u.hostname ? u.hostname : u.primary;
    const url = stationUrl(base);
    return { url, dataUrl: await srv.qrDataUrl(url) };
  }));

  r.post('/shifts/station/rotate', wrap(() => {
    repo.setSetting('checkin_key', sec.randomToken().slice(0, 24));
    audit('shift.station_rotate', 'Neuer Check-in-QR-Code erzeugt');
    srv.broadcastAdmin('shifts:changed', {});
    return { ok: true };
  }));

  const shiftInput = (b, cur = {}) => {
    const tz = repo.getEvent().timezone;
    const checkIn = b.checkIn !== undefined ? zonedEpoch(b.checkIn, tz, 'Check-in') : cur.checkIn;
    let checkOut = cur.checkOut || null;
    if (b.checkOut !== undefined) checkOut = b.checkOut ? zonedEpoch(b.checkOut, tz, 'Check-out') : null;
    if (!checkIn) throw new sec.ValidationError('Check-in-Zeit fehlt');
    if (checkOut && checkOut <= checkIn) throw new sec.ValidationError('Check-out muss nach dem Check-in liegen');
    if (checkOut && checkOut - checkIn > 24 * 3600000) throw new sec.ValidationError('Eine Schicht darf höchstens 24 Stunden dauern');
    if (checkIn > Date.now() + 5 * 60000) throw new sec.ValidationError('Check-in liegt in der Zukunft');
    return { checkIn, checkOut, note: b.note !== undefined ? sec.cleanText(b.note, { max: 200, field: 'Notiz' }) : (cur.note || '') };
  };

  r.post('/shifts', wrap((req) => {
    const b = req.body || {};
    let pid = null;
    let name;
    let group = '';
    if (b.participantId) {
      pid = sec.cleanInt(b.participantId, { min: 1, field: 'Teilnehmer' });
      const p = repo.participantById(pid);
      if (!p) throw new sec.HttpError(404, 'Teilnehmer nicht gefunden');
      name = p.name; group = p.group_label || '';
      if (!b.checkOut && repo.openShift(pid)) throw new sec.HttpError(409, `${p.name} ist bereits eingecheckt`);
    } else {
      name = sec.cleanText(b.name, { max: 60, required: true, field: 'Name' });
      group = sec.cleanText(b.group, { max: 40, field: 'Gruppe' });
    }
    const v = shiftInput(b.checkIn ? b : { ...b, checkIn: undefined }, { checkIn: b.checkIn ? undefined : Date.now() });
    const now = Date.now();
    const { lastId } = db.run('INSERT INTO shifts(participant_id,name,group_label,check_in,check_out,note,source,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
      [pid, name, group, v.checkIn, v.checkOut, v.note, 'admin', now, now]);
    shiftChanged(pid, ['shift.manual', `${name} (manuell erfasst)`]);
    return { shift: mapShift(db.get('SELECT * FROM shifts WHERE id=?', [lastId])) };
  }));

  r.put('/shifts/:id', wrap((req) => {
    const id = idParam(req);
    const row = db.get('SELECT * FROM shifts WHERE id=?', [id]);
    if (!row) throw new sec.HttpError(404, 'Schicht nicht gefunden');
    const cur = mapShift(row);
    const v = shiftInput(req.body || {}, cur);
    if (!v.checkOut && cur.participantId) {
      const other = repo.openShift(cur.participantId);
      if (other && other.id !== id) throw new sec.HttpError(409, `${cur.name} hat bereits eine offene Schicht`);
    }
    db.run("UPDATE shifts SET check_in=?, check_out=?, note=?, source=CASE WHEN source='qr' THEN 'qr-edit' ELSE source END, updated_at=? WHERE id=?",
      [v.checkIn, v.checkOut, v.note, Date.now(), id]);
    shiftChanged(cur.participantId, ['shift.edit', cur.name]);
    return { shift: mapShift(db.get('SELECT * FROM shifts WHERE id=?', [id])) };
  }));

  r.post('/shifts/:id/checkout', wrap((req) => {
    const id = idParam(req);
    const row = db.get('SELECT * FROM shifts WHERE id=?', [id]);
    if (!row) throw new sec.HttpError(404, 'Schicht nicht gefunden');
    if (row.check_out) return { shift: mapShift(row) };
    const now = Date.now();
    db.run("UPDATE shifts SET check_out=?, source=CASE WHEN source='qr' THEN 'qr-edit' ELSE source END, updated_at=? WHERE id=?", [now, now, id]);
    shiftChanged(row.participant_id, ['shift.checkout', `${row.name} (durch Admin)`]);
    return { shift: mapShift(db.get('SELECT * FROM shifts WHERE id=?', [id])) };
  }));

  r.post('/shifts/checkout-all', wrap(() => {
    const open = db.all('SELECT id, participant_id FROM shifts WHERE check_out IS NULL');
    const now = Date.now();
    db.run("UPDATE shifts SET check_out=?, source=CASE WHEN source='qr' THEN 'qr-edit' ELSE source END, updated_at=? WHERE check_out IS NULL", [now, now]);
    for (const s of open) if (s.participant_id && srv.io) srv.io.to('p:' + s.participant_id).emit('shift:changed', { shift: null });
    shiftChanged(null, ['shift.checkout_all', `${open.length} Schicht(en) beendet`]);
    return { ok: true, count: open.length };
  }));

  r.delete('/shifts/:id', wrap((req) => {
    const id = idParam(req);
    const row = db.get('SELECT * FROM shifts WHERE id=?', [id]);
    if (!row) throw new sec.HttpError(404, 'Schicht nicht gefunden');
    db.run('DELETE FROM shifts WHERE id=?', [id]);
    shiftChanged(row.participant_id, ['shift.delete', row.name]);
    return { ok: true };
  }));

  const SOURCE = { qr: 'QR', 'qr-edit': 'QR, geändert', admin: 'manuell' };
  r.get('/export/arbeitszeiten.xlsx', wrap((req, res) => {
    const ev = repo.getEvent();
    const tz = ev.timezone;
    const shifts = repo.listShifts(rangeOf(req.query)).sort((a, b) => a.checkIn - b.checkIn);
    const d = (ts) => new Intl.DateTimeFormat('de-DE', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(ts));
    const t = (ts) => new Intl.DateTimeFormat('de-DE', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(new Date(ts));
    const totals = totalsByPerson(shifts);
    const sum = totals.reduce((a, x) => a + x.minutes, 0);
    const buf = writeXlsx([
      {
        name: 'Summen',
        columns: [{ header: 'Name', width: 28 }, { header: 'Gruppe', width: 18 }, { header: 'Schichten', width: 11 }, { header: 'Stunden', width: 11, type: 'hours' }, { header: 'Hinweis', width: 22 }],
        rows: [...totals.map((x) => [x.name, x.group, x.count, x.minutes / 60, x.open ? 'noch eingecheckt' : '']),
          Object.assign(['Gesamt', '', totals.reduce((a, x) => a + x.count, 0), sum / 60, ''], { bold: true })],
      },
      {
        name: 'Schichten',
        columns: [{ header: 'Name', width: 26 }, { header: 'Gruppe', width: 16 }, { header: 'Datum', width: 12 }, { header: 'Check-in', width: 10 }, { header: 'Check-out', width: 12 },
          { header: 'Stunden', width: 10, type: 'hours' }, { header: 'Erfassung', width: 14 }, { header: 'Notiz', width: 30 }],
        rows: shifts.map((s) => [s.name, s.group, d(s.checkIn), t(s.checkIn), s.checkOut ? (d(s.checkOut) !== d(s.checkIn) ? `${d(s.checkOut)} ${t(s.checkOut)}` : t(s.checkOut)) : 'offen',
          s.minutes / 60, SOURCE[s.source] || s.source, s.note]),
      },
    ]);
    send(res, buf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `Arbeitszeiten-${fileSafe(ev.name)}.xlsx`);
  }));

  r.get('/export/arbeitszeiten.csv', wrap((req, res) => {
    const ev = repo.getEvent();
    const tz = ev.timezone;
    const fmt = new Intl.DateTimeFormat('de-DE', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' });
    const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const lines = ['Name;Gruppe;Check-in;Check-out;Stunden;Erfassung;Notiz'];
    for (const s of repo.listShifts(rangeOf(req.query)).sort((a, b) => a.checkIn - b.checkIn)) {
      lines.push([s.name, s.group, fmt.format(new Date(s.checkIn)), s.checkOut ? fmt.format(new Date(s.checkOut)) : 'offen',
        (s.minutes / 60).toFixed(2).replace('.', ','), SOURCE[s.source] || s.source, s.note].map(esc).join(';'));
    }
    send(res, '\uFEFF' + lines.join('\r\n'), 'text/csv; charset=utf-8', `Arbeitszeiten-${fileSafe(ev.name)}.csv`);
  }));

  r.get('/pdf/arbeitszeiten', wrap(async (req, res) => {
    const ev = repo.getEvent();
    const buf = await hoursPdf({ event: ev, shifts: repo.listShifts(rangeOf(req.query)), brand: brand() });
    send(res, buf, 'application/pdf', `Arbeitszeiten-${fileSafe(ev.name)}.pdf`);
  }));

  // ---- Vorfälle & Bericht -----------------------------------------------------
  const incidentInput = (b, cur = {}) => {
    const tz = repo.getEvent().timezone;
    return {
      ts: b.time ? zonedEpoch(b.time, tz, 'Zeitpunkt') : (cur.ts || Date.now()),
      title: sec.cleanText(b.title !== undefined ? b.title : cur.title, { max: 120, required: true, field: 'Titel' }),
      body: sec.cleanText(b.body !== undefined ? b.body : cur.body, { max: 3000, multiline: true, field: 'Beschreibung' }),
      severity: sec.cleanInt(b.severity !== undefined ? b.severity : cur.severity, { min: 0, max: 2, def: 0, field: 'Schwere' }),
      location: sec.cleanText(b.location !== undefined ? b.location : cur.location, { max: 120, field: 'Ort' }),
    };
  };

  r.get('/incidents', wrap(() => ({ incidents: repo.listIncidents() })));

  r.post('/incidents', wrap((req) => {
    const v = incidentInput(req.body || {});
    const { lastId } = db.run('INSERT INTO incidents(ts,title,body,severity,location,created_at) VALUES(?,?,?,?,?,?)', [v.ts, v.title, v.body, v.severity, v.location, Date.now()]);
    audit('incident.create', v.title);
    srv.broadcastAdmin('incidents:changed', {});
    return { incident: mapIncident(db.get('SELECT * FROM incidents WHERE id=?', [lastId])) };
  }));

  r.put('/incidents/:id', wrap((req) => {
    const id = idParam(req);
    const row = db.get('SELECT * FROM incidents WHERE id=?', [id]);
    if (!row) throw new sec.HttpError(404, 'Vorfall nicht gefunden');
    const v = incidentInput(req.body || {}, mapIncident(row));
    db.run('UPDATE incidents SET ts=?, title=?, body=?, severity=?, location=? WHERE id=?', [v.ts, v.title, v.body, v.severity, v.location, id]);
    audit('incident.update', v.title);
    srv.broadcastAdmin('incidents:changed', {});
    return { incident: mapIncident(db.get('SELECT * FROM incidents WHERE id=?', [id])) };
  }));

  r.delete('/incidents/:id', wrap((req) => {
    const id = idParam(req);
    const row = db.get('SELECT * FROM incidents WHERE id=?', [id]);
    if (!row) throw new sec.HttpError(404, 'Vorfall nicht gefunden');
    db.run('DELETE FROM incidents WHERE id=?', [id]);
    audit('incident.delete', row.title);
    srv.broadcastAdmin('incidents:changed', {});
    return { ok: true };
  }));

  r.get('/pdf/bericht', wrap(async (req, res) => {
    const ev = repo.getEvent();
    const c = repo.counts();
    const byGroup = db.all(`SELECT COALESCE(c.label, 'Ohne Gruppe') AS grp, COUNT(*) AS n,
        (SELECT COUNT(*) FROM messages m WHERE m.deleted=0 AND m.participant_id IN (SELECT id FROM participants p2 WHERE p2.code_id IS p.code_id)) AS msgs
      FROM participants p LEFT JOIN access_codes c ON c.id=p.code_id GROUP BY p.code_id ORDER BY n DESC`).map((g) => ({ group: g.grp, participants: g.n, messages: g.msgs }));
    const changes = db.all("SELECT ts, action, detail FROM admin_log WHERE action IN ('schedule.shift','schedule.delete') OR (action='schedule.update' AND detail LIKE '%(deaktiviert)%') ORDER BY ts")
      .map((x) => ({ ts: x.ts, text: x.action === 'schedule.shift' ? `Verschoben: ${x.detail}` : x.action === 'schedule.delete' ? `Gestrichen: ${x.detail}` : `Deaktiviert: ${x.detail.replace(' (deaktiviert)', '')}` }));
    const buf = await reportPdf({
      event: ev,
      stats: { ...c, byGroup },
      announcements: repo.listAnnouncements(),
      incidents: repo.listIncidents(),
      shifts: repo.listShifts(),
      schedule: repo.listSchedule(),
      crew: repo.listCrew(),
      changes,
      brand: brand(),
    });
    audit('report.pdf', 'Event-Bericht erstellt');
    send(res, buf, 'application/pdf', `Event-Bericht-${fileSafe(ev.name)}.pdf`);
  }));

  // ---- Branding ----------------------------------------------------------------
  r.put('/settings/branding', wrap((req) => {
    const b = req.body || {};
    const color = String(b.color || '').trim();
    if (color && !/^#[0-9a-f]{6}$/i.test(color)) throw new sec.ValidationError('Farbe im Format #RRGGBB angeben');
    repo.setSetting('brand_color', color.toLowerCase());
    repo.setSetting('brand_company', sec.cleanText(b.company, { max: 80, field: 'Firmenname' }));
    audit('settings.branding', `Farbe ${color || 'Standard'}${b.company ? ', ' + b.company : ''}`);
    srv.broadcastContent('branding');
    return { branding: repo.getBranding() };
  }));

  r.post('/settings/branding/logo', express.raw({ type: 'application/octet-stream', limit: '450kb' }), wrap((req) => {
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length < 50) throw new sec.ValidationError('Keine Bilddatei empfangen');
    let type = null;
    if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) type = 'png';
    else if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) type = 'jpeg';
    if (!type) throw new sec.ValidationError('Bitte ein PNG- oder JPG-Bild verwenden (max. 400 KB)');
    if (buf.length > 400 * 1024) throw new sec.ValidationError('Das Logo ist zu groß (max. 400 KB)');
    repo.setSetting('brand_logo', `data:image/${type};base64,${buf.toString('base64')}`);
    audit('settings.branding', 'Logo hochgeladen');
    srv.broadcastContent('branding');
    return { branding: repo.getBranding() };
  }));

  r.delete('/settings/branding/logo', wrap(() => {
    repo.setSetting('brand_logo', '');
    audit('settings.branding', 'Logo entfernt');
    srv.broadcastContent('branding');
    return { branding: repo.getBranding() };
  }));

  // ---- Lizenz ------------------------------------------------------------------
  r.get('/license', wrap(() => ({ license: srv.license.info(), usage: srv.licenseUsage() })));

  r.post('/license', wrap((req) => {
    try { srv.license.install(req.body && req.body.key); } catch (e) { throw new sec.ValidationError(e.message); }
    const info = srv.license.info();
    audit('license.install', `${info.licensee} (Nr. ${info.id})`);
    srv.emitStatus();
    return { license: info, usage: srv.licenseUsage() };
  }));

  r.delete('/license', wrap(() => {
    srv.license.remove();
    audit('license.remove', 'Lizenz entfernt – Testversion');
    srv.emitStatus();
    return { license: srv.license.info(), usage: srv.licenseUsage() };
  }));

  // ---- Demo-Modus -----------------------------------------------------------------
  const demoState = () => ({ active: repo.getSetting('demo_active') === '1', backup: repo.getSetting('demo_backup') || null, simulating: srv.demoSim.running });

  r.get('/demo', wrap(() => demoState()));

  r.post('/demo/load', wrap(() => {
    let backup = null;
    if (repo.getSetting('demo_active') !== '1') backup = srv.backups.create('pre-demo').name;
    const keep = repo.getSetting('demo_backup');
    db.transaction(() => {
      clearContent(db);
      seedDemo(srv);
      repo.setSetting('demo_active', '1');
      repo.setSetting('demo_backup', backup || keep || '');
    });
    srv.notifyCodeChanged();
    srv.broadcastContent('all');
    srv.broadcastAdmin('shifts:changed', {});
    audit('demo.load', 'Demodaten geladen');
    srv.emitStatus();
    return demoState();
  }));

  r.post('/demo/simulate', wrap((req) => {
    if (repo.getSetting('demo_active') !== '1') throw new sec.HttpError(409, 'Die Live-Simulation ist nur im Demo-Modus verfügbar');
    if (req.body && req.body.on) srv.demoSim.start(); else srv.demoSim.stop();
    return demoState();
  }));

  r.post('/demo/end', wrap((req) => {
    srv.demoSim.stop();
    const name = repo.getSetting('demo_backup');
    const restore = !(req.body && req.body.keep);
    if (restore && name) {
      srv.restoreKeepingSessions(() => srv.backups.restore(name));
      audit('demo.end', `Demo beendet, Stand von vorher wiederhergestellt (${name})`);
    } else {
      db.transaction(() => {
        clearContent(db);
        repo.setSetting('demo_active', '');
        repo.setSetting('demo_backup', '');
      });
      audit('demo.end', 'Demo beendet, Inhalte geleert');
    }
    srv.notifyCodeChanged();
    srv.broadcastContent('all');
    srv.emitStatus();
    return demoState();
  }));

  // ---- Vorlagen ---------------------------------------------------------------------
  const listTemplates = () => db.all('SELECT id, name, created_at, length(data) AS size FROM templates ORDER BY created_at DESC')
    .map((t) => ({ id: t.id, name: t.name, createdAt: t.created_at, size: t.size }));
  const loadTemplate = (id) => {
    const row = db.get('SELECT * FROM templates WHERE id=?', [id]);
    if (!row) throw new sec.HttpError(404, 'Vorlage nicht gefunden');
    return JSON.parse(row.data);
  };
  const summary = (t) => ({ days: t.event.days.length, schedule: t.schedule.length, contacts: t.contacts.length, crew: t.crew.length, announcements: t.announcements.length, codes: t.codes.length });

  r.get('/templates', wrap(() => ({ templates: listTemplates().map((t) => ({ ...t, summary: summary(loadTemplate(t.id)) })) })));

  r.post('/templates', wrap((req) => {
    const name = sec.cleanText(req.body && req.body.name, { max: 80, required: true, field: 'Vorlagenname' });
    if (db.get('SELECT COUNT(*) AS n FROM templates').n >= 100) throw new sec.ValidationError('Maximal 100 Vorlagen');
    const tpl = validateTemplate(buildTemplate(repo, name));
    const { lastId } = db.run('INSERT INTO templates(name,data,created_at) VALUES(?,?,?)', [name, JSON.stringify(tpl), Date.now()]);
    audit('template.save', name);
    return { id: lastId, templates: listTemplates() };
  }));

  r.post('/templates/upload', express.raw({ type: 'application/octet-stream', limit: '3mb' }), wrap((req) => {
    let parsed;
    try { parsed = JSON.parse(req.body.toString('utf8')); } catch (_) { throw new sec.ValidationError('Die Datei ist keine gültige Vorlage (JSON)'); }
    const tpl = validateTemplate(parsed);
    const { lastId } = db.run('INSERT INTO templates(name,data,created_at) VALUES(?,?,?)', [tpl.name, JSON.stringify(tpl), Date.now()]);
    audit('template.upload', tpl.name);
    return { id: lastId, templates: listTemplates() };
  }));

  r.get('/templates/:id/download', wrap((req, res) => {
    const tpl = loadTemplate(idParam(req));
    send(res, JSON.stringify(tpl, null, 2), 'application/json', `Vorlage-${fileSafe(tpl.name)}.emvorlage.json`);
  }));

  r.post('/templates/:id/apply', wrap((req) => {
    const tpl = validateTemplate(loadTemplate(idParam(req)));
    const b = req.body || {};
    const backup = srv.backups.create('pre-template').name;
    srv.demoSim.stop();
    applyTemplate(srv, tpl, b.startDate, { branding: b.branding !== false });
    repo.setSetting('demo_active', '');
    repo.setSetting('demo_backup', '');
    srv.notifyCodeChanged();
    srv.broadcastContent('all');
    audit('template.apply', `${tpl.name} ab ${b.startDate} (Sicherung: ${backup})`);
    srv.emitStatus();
    return { ok: true, backup, event: repo.getEvent() };
  }));

  r.delete('/templates/:id', wrap((req) => {
    const id = idParam(req);
    const t = loadTemplate(id);
    db.run('DELETE FROM templates WHERE id=?', [id]);
    audit('template.delete', t.name);
    return { templates: listTemplates() };
  }));

  // ---- Zeitplan-Import --------------------------------------------------------------
  r.post('/import/schedule', express.raw({ type: 'application/octet-stream', limit: '8mb' }), wrap((req) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new sec.ValidationError('Keine Datei empfangen');
    let rows;
    try { rows = readTable(req.body); } catch (e) { throw new sec.ValidationError(e.message); }
    const event = repo.getEvent();
    const parsed = parseScheduleRows(rows, event);
    const commit = req.query.commit === '1';
    const mode = req.query.mode === 'replace' ? 'replace' : 'append';
    if (!commit) return { ...parsed, mode, committed: false };
    if (!parsed.items.length) throw new sec.ValidationError('Keine gültigen Programmpunkte zum Importieren');
    const now = Date.now();
    db.transaction(() => {
      if (mode === 'replace') db.run('DELETE FROM schedule_items');
      parsed.items.forEach((s, i) => db.run(`INSERT INTO schedule_items(day,start_time,end_time,title,description,location,responsible,category,active,sort_order,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,1,?,?,?)`, [s.day, s.start, s.end, s.title, s.description, s.location, s.responsible, s.category, i, now, now]));
    });
    audit('schedule.import', `${parsed.items.length} Programmpunkte importiert (${mode === 'replace' ? 'ersetzt' : 'ergänzt'})${parsed.errors.length ? `, ${parsed.errors.length} Zeile(n) übersprungen` : ''}`);
    srv.broadcastContent('schedule');
    return { ...parsed, mode, committed: true, imported: parsed.items.length };
  }));

  r.get('/import/zeitplan-vorlage.xlsx', wrap((req, res) => {
    const ev = repo.getEvent();
    const d0 = ev.days[0] ? ev.days[0].date.split('-').reverse().join('.') : '';
    const buf = writeXlsx([{
      name: 'Zeitplan',
      columns: [{ header: 'Tag', width: 12 }, { header: 'Start', width: 9 }, { header: 'Ende', width: 9 }, { header: 'Titel', width: 32 }, { header: 'Ort', width: 18 },
        { header: 'Verantwortlich', width: 20 }, { header: 'Kategorie', width: 14 }, { header: 'Beschreibung', width: 40 }],
      rows: [
        [1, '10:00', '11:00', 'Crew-Briefing', 'Backstage', 'Produktion', 'Ablauf', 'Beispielzeile – überschreiben oder löschen'],
        [1, '18:00', '19:30', 'Einlass', 'Haupteingang', 'Security', 'Ablauf', 'Tag als Nummer (1, 2 …) oder Datum'],
        [d0 || 1, '20:00', '21:30', 'Headliner', 'Hauptbühne', 'Stage Management', 'Show', 'Uhrzeiten als HH:MM'],
      ],
    }]);
    send(res, buf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Zeitplan-Importvorlage.xlsx');
  }));

  app.use('/api/admin', r);
}

module.exports = { mountFeatureRoutes, zonedEpoch };
