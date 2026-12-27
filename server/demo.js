'use strict';
/**
 * Demo-Modus für Vorführungen.
 *  - loadDemo: sichert den aktuellen Stand, leert die Inhalte und legt eine
 *    realistische Beispielveranstaltung rund um die aktuelle Uhrzeit an.
 *  - Live-Simulation: schreibt in Abständen Chat-Nachrichten und Check-ins der
 *    Demo-Crew, damit das Dashboard bei einer Präsentation „lebt“.
 *  - Beenden: der vorherige Stand wird aus der Sicherung wiederhergestellt.
 * Demo-Teilnehmer haben zufällige, nirgends gespeicherte Tokens und können sich
 * nicht anmelden; sie zählen nicht zur Lizenzgrenze.
 */
const sec = require('./security');
const { mapMessage, todayInTz } = require('./repo');

const pad = (n) => String(n).padStart(2, '0');
const hm = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

const PEOPLE = [
  ['Lena Hoffmann', 'ORGANISATION'],
  ['Jonas Weber', 'TECHNIKLEITUNG'],
  ['Sara König', 'TECHNIK'],
  ['Mia Becker', 'TECHNIK'],
  ['Tom Schulz', 'HELFER'],
  ['Ali Yilmaz', 'HELFER'],
  ['Nina Brandt', 'HELFER'],
  ['David Roth', 'TECHNIK'],
];

const CHAT_LINES = [
  ['Jonas Weber', 'Funkcheck Kanal 2 – alle Bühnenpositionen bitte melden.'],
  ['Sara König', 'Monitorweg 4 hat Brummen, ich tausche das Kabel.'],
  ['Lena Hoffmann', 'Einlass läuft ruhig, ca. 1.200 Gäste auf dem Gelände.'],
  ['Tom Schulz', 'Getränkestand 2 braucht Nachschub Wasser.'],
  ['Mia Becker', 'Lichtpult gesichert, Show-Datei geladen.'],
  ['Nina Brandt', 'Garderobe ist voll besetzt, alles gut.'],
  ['David Roth', 'Strom Bühne 2 stabil, Aggregat läuft bei 60 %.'],
  ['Ali Yilmaz', 'Parkplatz Nord ist voll, leite auf P2 um.'],
  ['Lena Hoffmann', 'Headliner ist angekommen, Backstage informiert.'],
  ['Jonas Weber', 'Changeover in 10 Minuten, alle auf Position.'],
];

function nowMinutes(tz) {
  const parts = new Intl.DateTimeFormat('de-DE', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  return Number(parts.find((p) => p.type === 'hour').value) * 60 + Number(parts.find((p) => p.type === 'minute').value);
}

/** Leert alle Veranstaltungsinhalte (Codes, Admin-Code, Branding und Vorlagen bleiben). */
function clearContent(db) {
  for (const t of ['messages', 'crew_assignments', 'crew_tasks', 'schedule_items', 'contacts', 'announcements', 'shifts', 'incidents', 'banned_devices']) db.run(`DELETE FROM ${t}`);
  db.run('UPDATE participants SET revoked=1');
  db.run('DELETE FROM participants WHERE device_id LIKE ?', ['demo-%']);
}

function seedDemo(srv) {
  const { db, repo } = srv;
  const tz = repo.getEvent().timezone || 'Europe/Berlin';
  const now = Date.now();
  const today = todayInTz(tz, 0);
  const tomorrow = todayInTz(tz, 1);
  const yesterday = todayInTz(tz, -1);
  const cur = Math.max(0, Math.min(Math.floor((nowMinutes(tz) - 35) / 15) * 15, 24 * 60 - 120));
  const s0 = Math.max(0, cur - 300);

  repo.setSetting('event_name', 'Open Air 2026');
  repo.setSetting('event_subtitle', 'Crew · Technik · Staff');
  repo.setSetting('event_days', JSON.stringify([{ date: today, label: 'Tag 1' }, { date: tomorrow, label: 'Tag 2' }]));

  const ins = (day, s, e, title, location, responsible, category, description = '') => db.run(
    `INSERT INTO schedule_items(day,start_time,end_time,title,description,location,responsible,category,active,sort_order,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,1,0,?,?)`, [day, s, e, title, description, location, responsible, category, now, now]);
  const items = [
    [s0, s0 + 60, 'Crew-Briefing', 'Backstage-Zelt', 'Produktion', 'Ablauf', 'Ablauf, Funkkanäle, Notfallwege'],
    [s0 + 60, s0 + 150, 'Linecheck alle Bühnen', 'Hauptbühne', 'Ton', 'Technik', ''],
    [s0 + 150, s0 + 200, 'Einlass', 'Haupteingang', 'Security', 'Ablauf', ''],
    [s0 + 200, cur, 'Support-Act', 'Hauptbühne', 'Stage Management', 'Show', ''],
    [cur, cur + 75, 'Headliner', 'Hauptbühne', 'Licht & Ton', 'Show', 'Pyro-Freigabe durch Technische Leitung'],
    [cur + 75, cur + 105, 'Umbau & Feuerwerk', 'Gelände', 'Pyro-Team', 'Show', ''],
    [cur + 105, cur + 120, 'Auslass', 'Haupteingang', 'Security', 'Ablauf', ''],
  ].filter((x) => x[0] < x[1] && x[1] <= 24 * 60 - 1);
  for (const [s, e, ...rest] of items) ins(1, hm(s), hm(e), ...rest);
  ins(2, '09:00', '10:00', 'Crew-Frühstück', 'Catering', 'Produktion', 'Ablauf');
  ins(2, '14:00', '16:00', 'Linecheck', 'Hauptbühne', 'Ton', 'Technik');
  ins(2, '18:00', '19:30', 'Sunset Session', 'Hauptbühne', 'Stage Management', 'Show');
  ins(2, '20:30', '22:30', 'Abschlussshow', 'Hauptbühne', 'Licht & Ton', 'Show');

  [
    ['Lena Hoffmann', 'Produktionsleitung', '+49 151 2345678', 'Ablauf, Freigaben, Notfälle'],
    ['Jonas Weber', 'Technische Leitung', '+49 160 9876543', 'Licht, Ton, Strom'],
    ['Sanitätsdienst', 'Erste Hilfe', '+49 170 1112223', 'Zelt am Haupteingang'],
    ['Security-Leitung', 'Sicherheit', '+49 171 4445556', 'Einlass, Gelände, Evakuierung'],
  ].forEach(([name, role, phone, description], i) => db.run(
    'INSERT INTO contacts(name,role,description,phone,email,active,sort_order,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?,?)',
    [name, role, description, phone, '', i + 1, now, now]));

  const ann = (title, body, category, priority, ago) => db.run(
    'INSERT INTO announcements(title,body,category,priority,published,published_at,created_at,updated_at) VALUES(?,?,?,?,1,?,?,?)',
    [title, body, category, priority, now - ago, now - ago, now - ago]);
  ann('Catering ab 18 Uhr', 'Warmes Essen für die Crew im Backstage-Zelt.', 'organisation', 0, 3 * 3600000);
  ann('Headliner startet pünktlich', 'Alle Positionen 15 Minuten vorher besetzen. Funkkanal 2 für die Bühne.', 'program', 2, 40 * 60000);

  // Demo-Crew (nicht anmeldbar)
  const codes = new Map(repo.listCodes().map((c) => [c.code.toUpperCase(), c]));
  const ids = {};
  PEOPLE.forEach(([name, code], i) => {
    const c = codes.get(code) || [...codes.values()][0];
    const { lastId } = db.run(`INSERT INTO participants(name,code_id,token_hash,device_id,user_agent,ip,created_at,last_seen)
      VALUES(?,?,?,?,?,?,?,?)`, [name, c ? c.id : null, sec.tokenHash(sec.randomToken()), `demo-${i}`, 'Demo', '', now - (5 - (i % 5)) * 3600000, now - i * 120000]);
    ids[name] = { id: lastId, group: c ? c.label : '' };
  });

  const msgs = [
    ['Lena Hoffmann', 'Einlass ist offen, die Schlange ist kurz.', 95],
    ['Jonas Weber', 'Strom auf Bühne 2 ist wieder stabil.', 70],
    ['Sara König', 'FOH steht, Linecheck erledigt.', 52],
    ['Tom Schulz', 'Bar 1 ist aufgefüllt.', 31],
    ['Jonas Weber', 'Headliner in 10 Minuten – alle auf Position!', 12],
  ];
  for (const [name, body, ago] of msgs) {
    db.run('INSERT INTO messages(participant_id,client_id,sender_name,sender_group,body,created_at) VALUES(?,?,?,?,?,?)',
      [ids[name].id, null, name, ids[name].group, body, now - ago * 60000]);
  }

  // Auf- und Abbau
  const task = (phase, date, s, e, title, location, needed, people, description = '') => {
    const { lastId } = db.run(`INSERT INTO crew_tasks(phase,date,start_time,end_time,title,description,location,needed,sort_order,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,0,?,?)`, [phase, date, s, e, title, description, location, needed, now, now]);
    for (const n of people) db.run('INSERT INTO crew_assignments(task_id,participant_id,name,created_at) VALUES(?,?,?,?)', [lastId, ids[n] ? ids[n].id : null, n, now]);
  };
  task('setup', yesterday, '08:00', '12:00', 'Traversen & Rigging', 'Hauptbühne', 4, ['Sara König', 'Mia Becker', 'David Roth'], 'Traversen nach Plan, Motoren prüfen');
  task('setup', yesterday, '13:00', '17:00', 'Bühnenboden & Backline', 'Hauptbühne', 3, ['Tom Schulz', 'Ali Yilmaz', 'Nina Brandt']);
  task('setup', today, '08:00', '10:00', 'Zäune & Beschilderung', 'Gelände', 4, ['Ali Yilmaz', 'Nina Brandt']);
  task('teardown', tomorrow, '22:30', '23:59', 'Abbau Hauptbühne', 'Hauptbühne', 8, ['Mia Becker', 'Tom Schulz', 'Sara König']);

  // Schichten: gestern abgeschlossen, heute teils noch eingecheckt
  const yIn = (h) => Date.parse(`${yesterday}T${pad(h)}:00:00`) || now - 86400000;
  const shift = (name, inTs, outTs) => db.run(
    'INSERT INTO shifts(participant_id,name,group_label,check_in,check_out,note,source,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
    [ids[name].id, name, ids[name].group, inTs, outTs, '', 'qr', inTs, outTs || inTs]);
  shift('Sara König', yIn(8), yIn(12) + 15 * 60000);
  shift('Mia Becker', yIn(8), yIn(12));
  shift('David Roth', yIn(8) + 20 * 60000, yIn(12));
  shift('Tom Schulz', yIn(13), yIn(17) + 30 * 60000);
  shift('Ali Yilmaz', yIn(13), yIn(17));
  shift('Nina Brandt', yIn(13), yIn(16) + 45 * 60000);
  shift('Ali Yilmaz', now - 5.5 * 3600000, now - 3 * 3600000);
  for (const [n, h] of [['Sara König', 4.2], ['Mia Becker', 3.8], ['Jonas Weber', 5], ['Tom Schulz', 2.5], ['Nina Brandt', 2]]) shift(n, now - h * 3600000, null);

  db.run('INSERT INTO incidents(ts,title,body,severity,location,created_at) VALUES(?,?,?,?,?,?)',
    [now - 2.2 * 3600000, 'Kreislaufprobleme Gast', 'Gast am Getränkestand 2 vom Sanitätsdienst versorgt, keine Weiterbehandlung nötig.', 1, 'Getränkestand 2', now]);
  db.run('INSERT INTO incidents(ts,title,body,severity,location,created_at) VALUES(?,?,?,?,?,?)',
    [now - 75 * 60000, 'Kurzer Stromausfall Bühne 2', 'Sicherung ausgelöst, nach 4 Minuten wiederhergestellt. Ursache: Überlast Backline.', 0, 'Bühne 2', now]);
  return ids;
}

class DemoSimulation {
  constructor(srv) { this.srv = srv; this.timer = null; this.i = 0; }

  get running() { return !!this.timer; }

  start(intervalMs = 20000) {
    this.stop();
    this.timer = setInterval(() => { try { this.tick(); } catch (e) { this.srv.logger.error('Demo-Simulation: ' + e.message); } }, intervalMs);
    if (this.timer.unref) this.timer.unref();
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  tick() {
    const { db, repo } = this.srv;
    const demo = db.all("SELECT p.id, p.name, c.label AS grp FROM participants p LEFT JOIN access_codes c ON c.id=p.code_id WHERE p.device_id LIKE 'demo-%'");
    if (!demo.length) { this.stop(); return; }
    const byName = new Map(demo.map((d) => [d.name, d]));
    const now = Date.now();
    this.i += 1;
    if (this.i % 3 === 0) {
      // Check-in oder Check-out einer zufälligen Person
      const p = demo[Math.floor(Math.random() * demo.length)];
      const open = repo.openShift(p.id);
      if (open) db.run('UPDATE shifts SET check_out=?, updated_at=? WHERE id=?', [now, now, open.id]);
      else db.run('INSERT INTO shifts(participant_id,name,group_label,check_in,check_out,note,source,created_at,updated_at) VALUES(?,?,?,?,NULL,?,?,?,?)', [p.id, p.name, p.grp || '', now, '', 'qr', now, now]);
      this.srv.broadcastAdmin('shifts:changed', {});
      this.srv.broadcastAdmin('activity', { ts: now, action: open ? 'shift.checkout' : 'shift.checkin', detail: p.name });
      this.srv.emitStatus();
      return;
    }
    const [name, body] = CHAT_LINES[(this.i + Math.floor(Math.random() * 3)) % CHAT_LINES.length];
    const p = byName.get(name) || demo[0];
    db.run('UPDATE participants SET last_seen=? WHERE id=?', [now, p.id]);
    const { lastId } = db.run('INSERT INTO messages(participant_id,client_id,sender_name,sender_group,body,created_at) VALUES(?,?,?,?,?,?)', [p.id, null, p.name, p.grp || '', body, now]);
    this.srv.broadcastChat('chat:new', mapMessage(db.get('SELECT * FROM messages WHERE id=?', [lastId])));
    this.srv.emitStatus();
  }
}

module.exports = { seedDemo, clearContent, DemoSimulation, PEOPLE };
