// Geräte-Vorschau für die Entwicklung: zeigt die echte Teilnehmer-App in
// iPhone- und Android-Rahmen nebeneinander, mit Live-Reload durch Vite.
//
// Jedes Gerät läuft unter einer eigenen Adresse (d1.localhost, d2.localhost …).
// Dadurch hat jedes Gerät einen eigenen Speicher und damit eine eigene Anmeldung,
// so lassen sich z. B. zwei Crew-Mitglieder gleichzeitig testen.
import '@fontsource/outfit/300.css';
import '@fontsource/outfit/400.css';
import '@fontsource/outfit/500.css';
import './preview.css';
import { DEVICES, CODES, DEFAULT_SETUP } from './devices.js';

const KEY = 'em_preview_v1';
const root = document.getElementById('preview');

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && Array.isArray(s.devices)) return s;
  } catch (_) { /* neu anlegen */ }
  return { nextId: DEFAULT_SETUP.length + 1, zoom: 0.8, devices: DEFAULT_SETUP.map((d, i) => ({ id: i + 1, ...d, token: null })) };
}
let state = load();
const save = () => localStorage.setItem(KEY, JSON.stringify(state));

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const deviceUrl = (d) => {
  const base = `${location.protocol}//d${d.id}.localhost:${location.port}/`;
  if (!d.token) return base;
  const p = new URLSearchParams({ t: d.token, d: `preview${d.id}` });
  return `${base}#em=${encodeURIComponent(p.toString())}`;
};

async function ensureToken(d) {
  if (d.token || !d.name.trim()) return;
  const r = await fetch('/api/join', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: d.name.trim(), code: d.code, deviceId: `preview${d.id}` }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Anmeldung fehlgeschlagen (${r.status})`);
  d.token = data.token;
  save();
}

// ---- Statusleiste ----------------------------------------------------------
const icons = {
  signal: '<svg viewBox="0 0 19 12" width="18" height="12"><rect x="0" y="8" width="3" height="4" rx=".8"/><rect x="5" y="5.5" width="3" height="6.5" rx=".8"/><rect x="10" y="3" width="3" height="9" rx=".8"/><rect x="15" y="0" width="3" height="12" rx=".8"/></svg>',
  wifi: '<svg viewBox="0 0 17 12" width="17" height="12"><path d="M8.5 2.3c2.4 0 4.6.9 6.2 2.5l1.2-1.2A10.4 10.4 0 0 0 8.5.6 10.4 10.4 0 0 0 1.1 3.6l1.2 1.2a8.7 8.7 0 0 1 6.2-2.5Zm0 3.4c1.5 0 2.8.6 3.8 1.5l1.2-1.2a7.1 7.1 0 0 0-10 0l1.2 1.2c1-.9 2.3-1.5 3.8-1.5Zm0 3.4c.6 0 1.2.2 1.6.6L8.5 11.3 6.9 9.7c.4-.4 1-.6 1.6-.6Z"/></svg>',
  battery: '<svg viewBox="0 0 27 13" width="27" height="13"><rect x=".5" y=".5" width="23" height="12" rx="3.8" fill="none" stroke="currentColor" opacity=".4"/><rect x="2" y="2" width="17" height="9" rx="2.4"/><path d="M25 4.5v4c.8-.3 1.3-1.1 1.3-2s-.5-1.7-1.3-2Z" opacity=".4"/></svg>',
};
const clock = () => new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

function phone(d) {
  const m = DEVICES[d.model] || DEVICES['iphone-15'];
  const bar = m.os === 'ios'
    ? `<div class="sb ios" style="height:${m.top}px"><span class="time">${clock()}</span><span class="ic">${icons.signal}${icons.wifi}${icons.battery}</span></div>`
    : `<div class="sb android" style="height:${m.top}px"><span class="time">${clock()}</span><span class="ic">${icons.wifi}${icons.signal}${icons.battery}</span></div>`;
  const cut = m.bezel === 'island' ? '<div class="island"></div>' : m.bezel === 'punch' ? '<div class="punch"></div>' : '';
  const home = m.os === 'ios' ? (m.bottom ? '<div class="homebar"></div>' : '') : '<div class="navpill"></div>';
  return `<div class="phone ${m.os} bz-${m.bezel}" style="--w:${m.w}px;--h:${m.h}px;--r:${m.radius}px">
    <div class="btn b1"></div><div class="btn b2"></div><div class="btn b3"></div><div class="btn b4"></div>
    <div class="screen">
      ${bar}${cut}
      <iframe title="${esc(m.label)} – ${esc(d.name || 'Anmeldung')}" style="top:${m.top}px;height:calc(100% - ${m.top + m.bottom}px)" data-id="${d.id}"></iframe>
      ${home}
    </div>
    ${m.bezel === 'home' ? '<div class="homebtn"></div>' : ''}
  </div>`;
}

function deviceCard(d) {
  const opts = Object.entries(DEVICES).map(([k, v]) => `<option value="${k}" ${k === d.model ? 'selected' : ''}>${v.label}</option>`).join('');
  const codes = CODES.map((c) => `<option ${c === d.code ? 'selected' : ''}>${c}</option>`).join('');
  return `<section class="dev" data-id="${d.id}">
    <div class="dev-head">
      <select data-act="model" title="Gerät">${opts}</select>
      <input data-act="name" value="${esc(d.name)}" placeholder="Name (leer = Anmeldeseite)" title="Name der Person">
      <select data-act="code" title="Zugangscode">${codes}</select>
    </div>
    <div class="dev-tools">
      <button data-act="reload" title="Nur dieses Gerät neu laden">Neu laden</button>
      <button data-act="relogin" title="Als neues Gerät anmelden">Neu anmelden</button>
      <button data-act="remove" class="danger" title="Gerät entfernen">Entfernen</button>
    </div>
    ${phone(d)}
    <div class="dev-err" hidden></div>
  </section>`;
}

function render() {
  root.innerHTML = `
    <header class="bar">
      <div class="brand"><svg width="22" height="22" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M5 13 13 5"/><path d="M5 20 20 5"/><path d="M5 27 27 5"/><path d="M12 27 27 12"/><path d="M19 27 27 19"/></svg><span>Geräte-Vorschau</span><span class="srv" id="srv"><i></i>Server …</span></div>
      <div class="actions">
        <button data-add="iphone-15">+ iPhone</button>
        <button data-add="pixel-8">+ Android</button>
        <button id="reloadAll">Alle neu laden</button>
        <a class="btnlink" href="/admin" target="_blank" rel="noopener">Admin-Bereich</a>
        <label class="zoom">Größe <input id="zoom" type="range" min="0.4" max="1.2" step="0.05" value="${state.zoom}"></label>
      </div>
    </header>
    <main class="stage" id="stage" style="zoom:${state.zoom}">${state.devices.map(deviceCard).join('')}</main>
    <footer class="hint">Änderungen im Code werden beim Speichern automatisch übernommen. Jedes Gerät hat eine eigene Anmeldung. Echte iOS-Funktionen (Benachrichtigungen, Kamera, Hintergrund) zeigt nur ein echtes Gerät.</footer>`;
  state.devices.forEach(start);
}

async function start(d) {
  const card = root.querySelector(`.dev[data-id="${d.id}"]`);
  const frame = card.querySelector('iframe');
  const err = card.querySelector('.dev-err');
  try {
    await ensureToken(d);
    err.hidden = true;
  } catch (e) {
    err.hidden = false;
    err.textContent = e.message;
  }
  frame.src = deviceUrl(d);
}

function byId(id) { return state.devices.find((d) => d.id === Number(id)); }
function relogin(d) { d.id = state.nextId++; d.token = null; save(); render(); }

root.addEventListener('change', (e) => {
  const act = e.target.dataset.act;
  if (e.target.id === 'zoom') return;
  const d = byId(e.target.closest('.dev')?.dataset.id);
  if (!d) return;
  if (act === 'model') { d.model = e.target.value; save(); render(); }
  if (act === 'name' || act === 'code') { d[act] = e.target.value; relogin(d); }
});
root.addEventListener('input', (e) => {
  if (e.target.id !== 'zoom') return;
  state.zoom = Number(e.target.value);
  document.getElementById('stage').style.zoom = state.zoom;
  save();
});
root.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.add) {
    const os = DEVICES[b.dataset.add].os;
    const names = ['Jonas Weber', 'Lena Hoffmann', 'Sara König', 'Ali Demir', 'Paul Richter', 'Nina Wolf'];
    const name = names[(state.nextId - 1) % names.length];
    state.devices.push({ id: state.nextId++, model: b.dataset.add, name, code: os === 'ios' ? 'TECHNIK' : 'HELFER', token: null });
    save(); render(); return;
  }
  if (b.id === 'reloadAll') { render(); return; }
  const d = byId(b.closest('.dev')?.dataset.id);
  if (!d) return;
  if (b.dataset.act === 'reload') start(d);
  if (b.dataset.act === 'relogin') relogin(d);
  if (b.dataset.act === 'remove') { state.devices = state.devices.filter((x) => x !== d); save(); render(); }
});

// Uhrzeit in den Statusleisten und Serverstatus aktuell halten
setInterval(() => { root.querySelectorAll('.sb .time').forEach((t) => { t.textContent = clock(); }); }, 10000);
async function ping() {
  const el = document.getElementById('srv');
  if (!el) return;
  try {
    const r = await fetch('/api/info', { cache: 'no-store' });
    const info = await r.json();
    el.className = 'srv ok';
    el.innerHTML = `<i></i>${esc(info.eventName || 'Server verbunden')}`;
  } catch (_) {
    el.className = 'srv off';
    el.innerHTML = '<i></i>Server nicht erreichbar';
  }
}
render();
ping();
setInterval(ping, 5000);
