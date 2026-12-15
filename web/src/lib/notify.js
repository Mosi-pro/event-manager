/**
 * System-Benachrichtigungen (Handy/Browser) über den Service Worker.
 *
 * Wichtig – technische Grenzen ohne Internet:
 *  - Nur über HTTPS mit vertrautem Zertifikat (sicherer Kontext).
 *  - Es gibt keinen Push-Dienst (Google/Apple). Benachrichtigungen entstehen,
 *    solange die App im Hintergrund noch läuft und mit dem Server verbunden ist.
 */
import { storage } from './api.js';
import { zonedNow, itemStatus, toMin, fmtDateLabel } from './time.js';

const PREFS_KEY = 'em_notify_prefs';
export const DEFAULT_PREFS = { content: true, chat: false, current: true };
export const CURRENT_TAG = 'em-current';

export function getPrefs() {
  try { return { ...DEFAULT_PREFS, ...JSON.parse(storage.get(PREFS_KEY) || '{}') }; } catch (_) { return { ...DEFAULT_PREFS }; }
}
export function setPrefs(p) { storage.set(PREFS_KEY, JSON.stringify(p)); }

export const platform = (() => {
  const ua = navigator.userAgent || '';
  const ios = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  return { ios, android: /Android/i.test(ua), standalone: window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true };
})();

/** 'insecure' | 'unsupported' | 'ok' */
export function support() {
  if (!window.isSecureContext) return 'insecure';
  if (!('serviceWorker' in navigator) || !('Notification' in window)) return 'unsupported';
  return 'ok';
}
export function permission() { return support() === 'ok' ? Notification.permission : 'unavailable'; }
export function canNotify() { return support() === 'ok' && Notification.permission === 'granted'; }

let regPromise = null;
export function registration() {
  if (support() !== 'ok') return Promise.resolve(null);
  if (!regPromise) {
    regPromise = navigator.serviceWorker.register('/sw.js', { scope: '/' })
      .then(() => navigator.serviceWorker.ready)
      .catch((e) => { regPromise = null; throw e; });
  }
  return regPromise;
}

export async function requestPermission() {
  if (support() !== 'ok') return permission();
  const res = await Notification.requestPermission();
  if (res === 'granted') await registration();
  return res;
}

export async function show(title, options = {}) {
  if (!canNotify()) return false;
  const reg = await registration();
  if (!reg) return false;
  await reg.showNotification(title, { icon: '/icon-192.png', badge: '/badge-96.png', lang: 'de', ...options });
  return true;
}

export async function closeTag(tag) {
  if (support() !== 'ok') return;
  try {
    const reg = await registration();
    const list = reg ? await reg.getNotifications({ tag }) : [];
    list.forEach((n) => n.close());
  } catch (_) { /* ignore */ }
}

/** Prüft, ob die HTTPS-Variante dieses Servers vom Gerät vertraut wird. */
export async function probeSecure(timeoutMs = 4000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    await fetch(`https://${window.location.host}/api/info?probe=${Date.now()}`, { mode: 'no-cors', cache: 'no-store', signal: ctrl.signal });
    return true;
  } catch (_) {
    return false;
  } finally { clearTimeout(t); }
}

/** Wechsel auf die HTTPS-Adresse; die Sitzung wird über das URL-Fragment mitgenommen (wird nicht an den Server gesendet). */
export function secureUrl(path = window.location.pathname) {
  const p = new URLSearchParams();
  const t = storage.get('em_token');
  const d = storage.get('em_device');
  if (t) p.set('t', t);
  if (d) p.set('d', d);
  return `https://${window.location.host}${path}#em=${encodeURIComponent(p.toString())}`;
}

/** Auf der HTTPS-Seite: mitgebrachte Sitzung übernehmen und aus der Adresse entfernen. */
export function adoptHandover() {
  const h = window.location.hash || '';
  if (!h.startsWith('#em=')) return;
  try {
    const p = new URLSearchParams(decodeURIComponent(h.slice(4)));
    if (p.get('t')) storage.set('em_token', p.get('t'));
    if (p.get('d')) storage.set('em_device', p.get('d'));
  } catch (_) { /* ignore */ }
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
}

const mine = (task, me) => !!me && task.assignees.some((a) => a.participantId === me.id || a.name.trim().toLowerCase() === String(me.name || '').trim().toLowerCase());

/**
 * Was gerade "dran" ist: eigene Auf-/Abbauaufgabe vor Programmpunkt;
 * läuft nichts, der nächste Termin. Ergebnis: { key, title, body, url } oder null.
 */
export function currentFocus(state, me) {
  if (!state) return null;
  const tz = state.event.timezone;
  const zn = zonedNow(tz);
  const days = state.event.days || [];
  const entries = [];
  for (const it of state.schedule || []) {
    const day = days[it.day - 1];
    if (day) entries.push({ kind: 'schedule', date: day.date, item: it });
  }
  for (const t of state.crew || []) if (mine(t, me)) entries.push({ kind: 'crew', date: t.date, item: t });
  entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : toMin(a.item.start) - toMin(b.item.start)));

  const isCurrent = (e) => itemStatus(e.item, e.date, zn) === 'current';
  const cur = entries.find((e) => e.kind === 'crew' && isCurrent(e)) || entries.find(isCurrent);
  const label = (e) => (e.kind === 'crew' ? (e.item.phase === 'setup' ? 'Aufbau' : 'Abbau') : '');
  const when = (e) => (e.date === zn.date ? `${e.item.start}` : `${fmtDateLabel(e.date)} ${e.item.start}`);
  const upcoming = entries.filter((e) => itemStatus(e.item, e.date, zn) === 'upcoming');

  if (cur) {
    const nxt = upcoming.find((e) => e !== cur);
    const parts = [`bis ${cur.item.end}`];
    if (cur.item.location) parts.push(cur.item.location);
    const title = cur.kind === 'crew' ? `Deine Aufgabe (${label(cur)}): ${cur.item.title}` : `Jetzt: ${cur.item.title}`;
    const body = parts.join(' · ') + (nxt ? `\nDanach ${when(nxt)}: ${nxt.item.title}` : '');
    return { key: `${title}|${body}`, title, body, url: cur.kind === 'crew' ? '/aufbau-abbau' : '/zeitplan' };
  }
  const nxt = upcoming[0];
  if (!nxt) return null;
  const title = `Als Nächstes ${when(nxt)}: ${nxt.item.title}`;
  const body = [nxt.kind === 'crew' ? `Deine ${label(nxt)}aufgabe` : null, `${nxt.item.start}–${nxt.item.end}`, nxt.item.location].filter(Boolean).join(' · ');
  return { key: `${title}|${body}`, title, body, url: nxt.kind === 'crew' ? '/aufbau-abbau' : '/zeitplan' };
}
