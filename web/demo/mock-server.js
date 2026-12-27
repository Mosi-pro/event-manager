/**
 * Simulierter Event-Server für die Website-Demo.
 * Läuft komplett im Browser (im Rahmen-Fenster) und beantwortet dieselben
 * API-Aufrufe und Socket-Ereignisse wie der echte Server – mit Beispieldaten.
 * Die App selbst (web/src) bleibt unverändert.
 */
import FIX from './fixtures.json';

const TZ = 'Europe/Berlin';
const START_H = 20; const START_M = 3; // Uhrzeit, mit der die Demo beginnt
const NA = 'In der Online-Demo nicht verfügbar – in der Vollversion funktioniert das.';

const clone = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
const pad = (n) => String(n).padStart(2, '0');
const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
const fromMin = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

function berlinParts(ts) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, h: Number(p.hour) % 24, m: Number(p.minute), s: Number(p.second) };
}
const addDays = (date, n) => { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dayDiff = (a, b) => Math.round((new Date(a + 'T12:00:00Z') - new Date(b + 'T12:00:00Z')) / 86400000);

export function createDemoServer() {
  // ---- Uhr: Die Demo zeigt immer einen Abend um 20:03 Uhr (Berliner Zeit) ----
  const real = Date.now();
  const bp = berlinParts(real);
  const offset = ((START_H * 60 + START_M) * 60 - (bp.h * 3600 + bp.m * 60 + bp.s)) * 1000;
  const now = () => Date.now() + offset;
  const today = bp.date;

  // ---- Beispieldaten: Zeitstempel und Daten auf „heute“ umrechnen ----
  const recNow = FIX['/api/state'].serverTime;
  const recDay1 = FIX['/api/state'].event.days[0].date;
  const t0 = now();
  const shiftDays = dayDiff(today, recDay1);
  const rebase = (obj) => JSON.parse(JSON.stringify(obj)
    .replace(/192\.0\.2\.2:3983/g, '192.168.1.20:3000')
    .replace(/:3983/g, ':3000'), (k, v) => {
    if (typeof v === 'number' && v > 1.6e12 && v < 2.2e12) return t0 - (recNow - v);
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return addDays(v, shiftDays);
    return v;
  });
  const F = rebase(FIX);

  const event = { ...F['/api/state'].event };
  let nextId = 1000;
  const id = () => ++nextId;

  const S = {
    schedule: [
      [1, '17:00', '17:30', 'Crew-Briefing', 'Ablauf, Funkkanäle, Notfallwege', 'Backstage-Zelt', 'Produktion', 'Ablauf'],
      [1, '18:30', '19:30', 'Einlass', 'Taschenkontrolle an allen Eingängen', 'Haupteingang', 'Security', 'Einlass'],
      [1, '19:30', '20:30', 'Support-Act', '', 'Hauptbühne', 'Stage Management', 'Show'],
      [1, '20:30', '21:00', 'Umbau', 'Backline Headliner, Linecheck', 'Hauptbühne', 'Bühnentechnik', 'Technik'],
      [1, '21:00', '22:30', 'Headliner', 'Pyro-Freigabe durch Technische Leitung', 'Hauptbühne', 'Licht & Ton', 'Show'],
      [1, '22:45', '23:00', 'Feuerwerk', '', 'Gelände', 'Pyro-Team', 'Show'],
      [1, '23:00', '23:45', 'Auslass', 'Wege freihalten, Shuttle-Busse ab 23:15', 'Haupteingang', 'Security', 'Einlass'],
      [2, '09:00', '10:00', 'Crew-Frühstück', '', 'Catering', 'Catering', 'Ablauf'],
      [2, '10:00', '14:00', 'Abbau Hauptbühne', 'Backline zuerst, dann Licht', 'Hauptbühne', 'Bühnentechnik', 'Technik'],
    ].map(([day, start, end, title, description, location, responsible, category], i) => ({ id: i + 1, day, start, end, title, description, location, responsible, category, active: true, sortOrder: 0 })),
    announcements: F['/api/admin/announcements'].announcements,
    messages: F['/api/admin/messages?limit=100'].messages.slice().sort((a, b) => a.id - b.id),
    shifts: F['/api/admin/shifts'].shifts,
    contacts: F['/api/state'].contacts,
    crew: F['/api/state'].crew,
    incidents: F['/api/admin/incidents'].incidents,
    activity: F['/api/admin/overview'].activity.filter((a) => !/^demo\./.test(a.action) && a.action !== 'admin.login'),
    stationKey: 'demo' + Math.random().toString(36).slice(2, 14),
  };
  const ME = { id: 9, name: 'Mia Becker', group: 'Technik', code: 'TECHNIK', canRead: true, canWrite: true, canCheckin: true };
  const ONLINE = 37;
  // Mias frühere Schicht aus den Beispieldaten gehört zu ihr und ist abgeschlossen – sie checkt in der Demo frisch ein
  S.shifts.forEach((x) => { if (x.name === ME.name) { x.participantId = ME.id; if (!x.checkOut) x.checkOut = x.checkIn + 2.5 * 3600000; } });

  // ---- Socket-Verbindungen ----
  const sockets = new Set();
  const deliver = (s, ev, data) => setTimeout(() => { if (s.connected) (s._h[ev] || []).slice().forEach((fn) => fn(clone(data))); }, 0);
  const emit = (nsp, ev, data) => sockets.forEach((s) => { if (s.nsp === nsp) deliver(s, ev, data); });
  const emitAll = (ev, data) => { emit('/', ev, data); emit('/admin', ev, data); };
  const listeners = new Set();
  const notifyShell = (type, data) => listeners.forEach((fn) => fn(type, data));

  // ---- Hilfen ----
  const sortedSchedule = () => S.schedule.slice().sort((a, b) => a.day - b.day || toMin(a.start) - toMin(b.start) || a.sortOrder - b.sortOrder || a.id - b.id);
  const publishedAnns = () => S.announcements.filter((a) => a.published).sort((a, b) => b.priority - a.priority || b.publishedAt - a.publishedAt);
  const visibleMsgs = () => S.messages.filter((m) => !m.deleted);
  const mapShift = (s) => ({ ...s, open: !s.checkOut, minutes: Math.max(0, Math.round(((s.checkOut || now()) - s.checkIn) / 60000)) });
  const shiftsOf = (pid) => S.shifts.filter((s) => s.participantId === pid).map(mapShift).sort((a, b) => b.checkIn - a.checkIn);
  const myShifts = () => { const l = shiftsOf(ME.id); return { enabled: true, open: l.find((s) => s.open) || null, recent: l.slice(0, 8), totalMinutes: l.reduce((a, s) => a + s.minutes, 0) }; };
  const audit = (action, detail) => { S.activity.unshift({ ts: now(), action, detail }); S.activity = S.activity.slice(0, 40); };
  const counts = () => ({
    participants: F['/api/admin/participants'].participants.length, participantsTotal: F['/api/admin/participants'].participants.length,
    messages: visibleMsgs().length, codesActive: 5, codesTotal: 5, schedule: S.schedule.length, contacts: S.contacts.length,
    announcements: S.announcements.filter((a) => a.published).length, checkedIn: S.shifts.filter((s) => !s.checkOut).length,
  });
  const status = () => ({
    ...F['/api/admin/overview'].status,
    online: ONLINE, adminOnline: 1, counts: counts(), event,
    license: { licensed: true, trial: false, licensee: 'Open Air Events GmbH', edition: 'Pro', expires: null, issued: null, id: 'DEMO', maxParticipants: null, error: null, expired: false },
    demo: { active: false, simulating: false },
    serverTime: now(),
  });
  const pushStats = () => emit('/admin', 'stats', status());
  const contentChanged = (kind) => { emitAll('content:changed', { kind }); pushStats(); };
  const series = () => {
    const step = 30 * 60000; const end = Math.floor(now() / step) * step;
    return Array.from({ length: 24 }, (_, i) => { const t = end - (23 - i) * step; return { t, n: visibleMsgs().filter((m) => m.ts >= t && m.ts < t + step).length }; });
  };
  const newMessage = (pid, name, group, body) => {
    const m = { id: id(), pid, name, group, body, ts: now(), deleted: false };
    S.messages.push(m);
    emitAll('chat:new', m);
    pushStats();
    return m;
  };
  const err = (status, error, reason) => ({ status, data: { error, reason } });
  const ok = (data) => ({ status: 200, data });

  // ---- REST-API ----
  function handle(method, url, body) {
    const u = new URL(url, 'http://demo');
    const p = u.pathname; const q = u.searchParams;
    let m;
    // Teilnehmer
    if (p === '/api/state') return ok({ event, serverTime: now(), schedule: sortedSchedule().filter((s) => s.active), contacts: S.contacts, announcements: publishedAnns(), crew: S.crew, branding: F['/api/branding'], online: ONLINE, me: ME });
    if (p === '/api/me') return ok({ me: ME });
    if (p === '/api/info') return ok({ ...F['/api/info'], serverTime: now() });
    if (p === '/api/branding') return ok({ ...F['/api/branding'], trial: false });
    if (p === '/api/tls') return ok(F['/api/tls']);
    if (p === '/api/join' && method === 'POST') return ok({ token: 'demo-participant', me: { ...ME, name: (body && body.name) || ME.name } });
    if (p === '/api/logout') return ok({ ok: true });
    if (p === '/api/messages') {
      let l = visibleMsgs(); const before = Number(q.get('before')) || 0;
      if (before) l = l.filter((x) => x.id < before);
      const lim = Number(q.get('limit')) || 60;
      return ok({ messages: l.slice(-lim), hasMore: l.length > lim });
    }
    if (p === '/api/shift') return ok(myShifts());
    if (p === '/api/shift/checkin' && method === 'POST') {
      if (!body || body.key !== S.stationKey) return err(403, 'Dieser QR-Code ist nicht (mehr) gültig. Bitte den aktuellen Code an der Check-in-Station scannen.', 'bad_station');
      const open = S.shifts.find((s) => s.participantId === ME.id && !s.checkOut);
      let action;
      if (open) { open.checkOut = now(); action = 'checkout'; } else { S.shifts.unshift({ id: id(), participantId: ME.id, name: ME.name, group: ME.group, checkIn: now(), checkOut: null, note: '', source: 'qr' }); action = 'checkin'; }
      audit(action === 'checkin' ? 'shift.checkin' : 'shift.checkout', ME.name);
      emit('/admin', 'shifts:changed', {}); emit('/', 'shift:changed', {}); pushStats();
      notifyShell('shift', action);
      return ok({ ...myShifts(), action });
    }
    if (p === '/api/shift/checkout' && method === 'POST') {
      const open = S.shifts.find((s) => s.participantId === ME.id && !s.checkOut);
      if (!open) return err(409, 'Du bist nicht eingecheckt.');
      open.checkOut = now(); audit('shift.checkout', ME.name);
      emit('/admin', 'shifts:changed', {}); emit('/', 'shift:changed', {}); pushStats();
      return ok({ ...myShifts(), action: 'checkout' });
    }

    // Admin
    if (!p.startsWith('/api/admin')) return err(404, 'Nicht gefunden');
    const a = p.slice('/api/admin'.length);
    if (a === '/status') return ok({ configured: true, localSetupAllowed: false });
    if (a === '/login' || a === '/setup') return ok({ token: 'demo-admin' });
    if (a === '/logout') return ok({ ok: true });
    if (a === '/overview') return ok({ status: status(), activity: S.activity.slice(0, 12), series: series(), joinSeries: F['/api/admin/overview'].joinSeries, onlineIds: F['/api/admin/participants'].participants.map((x) => x.id) });
    if (a === '/qr') return ok(F['/api/admin/qr']);

    // Zeitplan
    if (a === '/schedule' && method === 'GET') return ok({ schedule: sortedSchedule(), event });
    if ((m = /^\/schedule\/(\d+)\/shift$/.exec(a)) && method === 'POST') {
      const it = S.schedule.find((x) => x.id === +m[1]); if (!it) return err(404, 'Programmpunkt nicht gefunden');
      const d = Number(body && body.minutes) || 0;
      const s = toMin(it.start) + d; const e = toMin(it.end) + d;
      if (s < 0 || e > 23 * 60 + 59) return err(400, 'Verschiebung würde den Tag verlassen');
      it.start = fromMin(s); it.end = fromMin(e);
      audit('schedule.shift', `${it.title}: ${d > 0 ? '+' : ''}${d} min`);
      contentChanged('schedule'); notifyShell('schedule', it);
      return ok({ item: it });
    }
    if ((m = /^\/schedule\/(\d+)\/move$/.exec(a))) return ok({ ok: true });
    if ((m = /^\/schedule\/(\d+)$/.exec(a))) {
      const it = S.schedule.find((x) => x.id === +m[1]); if (!it) return err(404, 'Programmpunkt nicht gefunden');
      if (method === 'DELETE') { S.schedule = S.schedule.filter((x) => x !== it); audit('schedule.delete', it.title); contentChanged('schedule'); return ok({ ok: true }); }
      if (method === 'PUT') { Object.assign(it, body || {}); audit('schedule.update', it.title); contentChanged('schedule'); return ok({ item: it }); }
    }
    if (a === '/schedule' && method === 'POST') { const it = { id: id(), active: true, sortOrder: 0, description: '', location: '', responsible: '', category: '', ...body }; S.schedule.push(it); audit('schedule.create', it.title); contentChanged('schedule'); return ok({ item: it }); }

    // Ankündigungen
    if (a === '/announcements' && method === 'GET') return ok({ announcements: S.announcements.slice().sort((x, y) => y.priority - x.priority || (y.publishedAt || y.createdAt) - (x.publishedAt || x.createdAt)) });
    if (a === '/announcements' && method === 'POST') {
      const t = now();
      const ann = { id: id(), title: String(body.title || '').trim() || 'Ankündigung', body: body.body || '', category: body.category || 'important', priority: Number(body.priority) || 0, published: !!body.published, publishedAt: body.published ? t : null, createdAt: t, updatedAt: t };
      if (!String(body.title || '').trim()) return err(400, 'Titel: Pflichtfeld');
      S.announcements.unshift(ann);
      audit('announcement.create', ann.title);
      contentChanged('announcements');
      if (ann.published) { emit('/', 'announcement:new', ann); notifyShell('announcement', ann); }
      return ok({ announcement: ann });
    }
    if ((m = /^\/announcements\/(\d+)$/.exec(a))) {
      const ann = S.announcements.find((x) => x.id === +m[1]); if (!ann) return err(404, 'Ankündigung nicht gefunden');
      if (method === 'DELETE') { S.announcements = S.announcements.filter((x) => x !== ann); audit('announcement.delete', ann.title); contentChanged('announcements'); return ok({ ok: true }); }
      if (method === 'PUT') {
        const was = ann.published;
        Object.assign(ann, body || {}, { updatedAt: now() });
        if (ann.published && !was) { ann.publishedAt = now(); emit('/', 'announcement:new', ann); notifyShell('announcement', ann); }
        audit('announcement.update', ann.title); contentChanged('announcements');
        return ok({ announcement: ann });
      }
    }

    // Nachrichten
    if (a === '/messages' && method === 'GET') {
      const qq = (q.get('q') || '').toLowerCase();
      let l = S.messages.slice().reverse();
      if (qq) l = l.filter((x) => (x.body + ' ' + x.name).toLowerCase().includes(qq));
      return ok({ messages: l.slice(0, Number(q.get('limit')) || 100), hasMore: false });
    }
    if (a === '/messages' && method === 'POST') {
      const text = String(body && body.body || '').trim(); if (!text) return err(400, 'Nachricht: Pflichtfeld');
      const msg = newMessage(null, (body.sender || 'Veranstaltungsleitung').trim(), 'Admin', text);
      audit('message.admin', text.slice(0, 60));
      notifyShell('adminMessage', msg);
      return ok({ message: msg });
    }
    if ((m = /^\/messages\/(\d+)(\/restore)?$/.exec(a))) {
      const msg = S.messages.find((x) => x.id === +m[1]); if (!msg) return err(404, 'Nachricht nicht gefunden');
      if (m[2]) { msg.deleted = false; emitAll('chat:restored', msg); } else { msg.deleted = true; emitAll('chat:deleted', { id: msg.id }); }
      pushStats(); return ok({ ok: true });
    }

    // Schichten
    if (a === '/shifts' && method === 'GET') {
      const all = S.shifts.map(mapShift).sort((x, y) => y.checkIn - x.checkIn);
      const tot = {};
      all.forEach((s) => { const k = s.name; tot[k] = tot[k] || { name: s.name, group: s.group, minutes: 0, count: 0, open: false }; tot[k].minutes += s.minutes; tot[k].count++; if (s.open) tot[k].open = true; });
      return ok({ shifts: all, totals: Object.values(tot).sort((x, y) => x.name.localeCompare(y.name)), openCount: all.filter((s) => s.open).length, stationUrl: `http://192.168.1.20:3000/checkin?k=${S.stationKey}` });
    }
    if (a === '/shifts/station') return ok({ ...F['/api/admin/shifts/station'], url: `http://192.168.1.20:3000/checkin?k=${S.stationKey}` });
    if (a === '/shifts/station/rotate') return err(403, NA);
    if ((m = /^\/shifts\/(\d+)\/checkout$/.exec(a))) { const s = S.shifts.find((x) => x.id === +m[1]); if (s && !s.checkOut) s.checkOut = now(); emit('/admin', 'shifts:changed', {}); emit('/', 'shift:changed', {}); pushStats(); return ok({ ok: true }); }
    if (a === '/shifts/checkout-all') { S.shifts.forEach((s) => { if (!s.checkOut) s.checkOut = now(); }); emit('/admin', 'shifts:changed', {}); emit('/', 'shift:changed', {}); pushStats(); return ok({ ok: true }); }

    // Nur lesend vorhandene Bereiche
    const RO = { '/codes': '/api/admin/codes', '/participants': '/api/admin/participants', '/crew': '/api/admin/crew', '/contacts': '/api/admin/contacts', '/settings': '/api/admin/settings', '/logs': '/api/admin/logs', '/backups': '/api/admin/backups', '/templates': '/api/admin/templates' };
    if (RO[a] && method === 'GET') {
      if (a === '/contacts') return ok({ contacts: S.contacts });
      if (a === '/settings') return ok({ ...F[RO[a]], event });
      return ok(F[RO[a]]);
    }
    if (a === '/incidents' && method === 'GET') return ok({ incidents: S.incidents });
    if (a === '/license') return method === 'GET' ? ok({ license: status().license, usage: { active: ONLINE, max: null, trial: false } }) : err(403, NA);
    if (a === '/demo') return ok({ active: false, backup: null, simulating: false });
    return err(403, NA);
  }

  // ---- Socket-Nachbildung ----
  function connect(nsp) {
    const s = {
      nsp, connected: false, _h: {}, id: 'demo' + Math.random().toString(36).slice(2),
      io: { on() {}, off() {} },
      on(ev, fn) { (this._h[ev] = this._h[ev] || []).push(fn); return this; },
      off(ev, fn) { if (this._h[ev]) this._h[ev] = fn ? this._h[ev].filter((f) => f !== fn) : []; return this; },
      removeAllListeners() { this._h = {}; return this; },
      emit(ev, data, ack) { setTimeout(() => clientEmit(this, ev, data, ack), 60); return this; },
      timeout() { const self = this; return { emit(ev, data, ack) { self.emit(ev, data, ack ? (res) => ack(null, res) : undefined); return self; } }; },
      connect() { if (this.connected) return this; this.connected = true; sockets.add(this); setTimeout(() => { deliver(this, 'connect'); if (nsp === '/admin') deliver(this, 'stats', status()); else deliver(this, 'presence', { online: ONLINE }); }, 30); return this; },
      disconnect() { this.connected = false; sockets.delete(this); return this; },
      close() { return this.disconnect(); },
    };
    return s.connect();
  }
  function clientEmit(s, ev, data, ack) {
    if (ev === 'chat:send') {
      const text = String(data && data.body || '').trim();
      if (!text) { if (ack) ack({ ok: false, error: 'Nachricht: Pflichtfeld' }); return; }
      const msg = newMessage(ME.id, ME.name, ME.group, text);
      audit('message', `${ME.name}: ${text.slice(0, 40)}`);
      notifyShell('phoneMessage', msg);
      if (ack) ack({ ok: true, message: clone(msg) });
    } else if (ev === 'chat:sync') {
      const after = Number(data && data.afterId) || 0;
      if (ack) ack({ ok: true, messages: clone(visibleMsgs().filter((x) => x.id > after)), deleted: [], serverTime: now() });
    }
  }
  setInterval(pushStats, 10000);

  return {
    now, today, event, stationKey: () => S.stationKey,
    async request(method, url, body) { await new Promise((r) => setTimeout(r, 70 + Math.random() * 90)); return clone(handle(method, url, body)); },
    connect,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Antwort aus der Crew (für die Vorführung) */
    crewSays(name, group, text) { return newMessage(2, name, group, text); },
  };
}
