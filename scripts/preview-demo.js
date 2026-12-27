'use strict';
/**
 * Füllt einen frischen Vorschau-Server mit Beispieldaten (nur für npm run iphone).
 * Der Zeitplan wird um die aktuelle Uhrzeit herum angelegt, damit "Jetzt läuft" etwas zeigt.
 */
const pad = (n) => String(n).padStart(2, '0');
const hm = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

async function seedDemo(base, adminCode) {
  const j = async (p, o = {}) => {
    const r = await fetch(base + p, {
      method: o.method || 'GET',
      headers: { 'content-type': 'application/json', ...(o.token ? { authorization: 'Bearer ' + o.token } : {}) },
      body: o.body ? JSON.stringify(o.body) : undefined,
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${p}: ${d.error || r.status}`);
    return d;
  };
  const { token } = await j('/api/admin/login', { method: 'POST', body: { code: adminCode } });
  const A = (p, method, body) => j('/api/admin' + p, { method, body, token });

  const tz = 'Europe/Berlin';
  const fmt = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);
  const today = fmt(new Date());
  const tomorrow = fmt(new Date(Date.now() + 864e5));
  const yesterday = fmt(new Date(Date.now() - 864e5));
  await A('/settings/event', 'PUT', { name: 'Open Air 2026', subtitle: 'Crew · Technik · Staff', timezone: tz, days: [{ date: today, label: 'Tag 1' }, { date: tomorrow, label: 'Tag 2' }] });

  const parts = new Intl.DateTimeFormat('de-DE', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const nowMin = Number(parts.find((p) => p.type === 'hour').value) * 60 + Number(parts.find((p) => p.type === 'minute').value);
  const cur = Math.max(0, Math.min(Math.floor((nowMin - 35) / 15) * 15, 24 * 60 - 120));
  const s0 = Math.max(0, cur - 300);
  const items = [
    [s0, s0 + 60, 'Crew-Briefing', 'Backstage-Zelt', 'Produktion', 'Ablauf'],
    [s0 + 60, s0 + 150, 'Linecheck alle Bühnen', 'Hauptbühne', 'Ton', 'Technik'],
    [s0 + 150, s0 + 200, 'Einlass', 'Haupteingang', 'Security', 'Ablauf'],
    [s0 + 200, cur, 'Support-Act', 'Hauptbühne', 'Stage Management', 'Show'],
    [cur, cur + 75, 'Headliner', 'Hauptbühne', 'Licht & Ton', 'Show'],
    [cur + 75, cur + 105, 'Umbau & Feuerwerk', 'Gelände', 'Pyro-Team', 'Show'],
  ].filter((x) => x[0] < x[1] && x[1] <= 24 * 60);
  for (const [s, e, title, location, responsible, category] of items) {
    await A('/schedule', 'POST', { day: 1, start: hm(s), end: hm(e), title, location, responsible, category });
  }
  for (const [s, e, title, location] of [['09:00', '10:00', 'Crew-Frühstück', 'Catering'], ['18:00', '19:30', 'Sunset Session', 'Hauptbühne'], ['20:30', '22:30', 'Abschlussshow', 'Hauptbühne']]) {
    await A('/schedule', 'POST', { day: 2, start: s, end: e, title, location });
  }
  for (const c of [
    { name: 'Lena Hoffmann', role: 'Produktionsleitung', phone: '+49 151 2345678', description: 'Ablauf, Freigaben, Notfälle' },
    { name: 'Jonas Weber', role: 'Technische Leitung', phone: '+49 160 9876543', description: 'Licht, Ton, Strom' },
    { name: 'Sanitätsdienst', role: 'Erste Hilfe', phone: '+49 170 1112223', description: 'Zelt am Haupteingang' },
  ]) await A('/contacts', 'POST', { ...c, active: true });
  await A('/announcements', 'POST', { title: 'Headliner startet pünktlich', body: 'Alle Positionen 15 Minuten vorher besetzen. Funkkanal 2 für die Bühne.', category: 'program', priority: 2, published: true });
  await A('/announcements', 'POST', { title: 'Catering ab 18 Uhr', body: 'Warmes Essen für die Crew im Backstage-Zelt.', category: 'organisation', published: true });

  // Ein paar Chat-Nachrichten, damit der Chat nicht leer ist
  const people = [['Lena Hoffmann', 'ORGANISATION'], ['Jonas Weber', 'TECHNIKLEITUNG'], ['Sara König', 'TECHNIK']];
  const tok = {};
  for (const [i, [name, code]] of people.entries()) tok[name] = await j('/api/join', { method: 'POST', body: { name, code, deviceId: 'demo' + i } });
  const say = (n, body) => j('/api/messages', { method: 'POST', token: tok[n].token, body: { body, clientId: Math.random().toString(36).slice(2) } });
  await say('Lena Hoffmann', 'Einlass ist offen, die Schlange ist kurz.');
  await say('Jonas Weber', 'Strom auf Bühne 2 ist wieder stabil.');
  await say('Sara König', 'FOH steht, Linecheck erledigt.');
  await say('Jonas Weber', 'Headliner in 10 Minuten – alle auf Position!');

  await A('/crew', 'POST', { phase: 'setup', date: yesterday, start: '08:00', end: '12:00', title: 'Traversen & Rigging', location: 'Hauptbühne', description: 'Traversen nach Plan, Motoren prüfen', needed: 4, assignees: [{ participantId: tok['Sara König'].me.id }, { name: 'Mia Becker' }] });
  await A('/crew', 'POST', { phase: 'teardown', date: tomorrow, start: '22:30', end: '23:59', title: 'Abbau Hauptbühne', location: 'Hauptbühne', needed: 8, assignees: [{ name: 'Mia Becker' }, { name: 'Tom Schulz' }] });
}

module.exports = { seedDemo };
