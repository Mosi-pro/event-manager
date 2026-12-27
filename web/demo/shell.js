/**
 * Rahmen der Website-Demo: echte Event-Manager-Oberfläche (Admin + Handy) mit
 * simuliertem Server, Kapitel-Navigation und geführter Vorführung.
 */
import '@fontsource/outfit/300.css';
import '@fontsource/outfit/400.css';
import '@fontsource/outfit/500.css';
import './shell.css';
import { createDemoServer } from './mock-server.js';

const qs = new URLSearchParams(location.search);
let lang = qs.get('lang') || ((navigator.language || '').toLowerCase().startsWith('de') ? 'de' : 'en');
if (lang !== 'de') lang = 'en';
if (qs.get('bg') === 'transparent') document.documentElement.classList.add('tr');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

const TXT = {
  de: {
    live: 'Live-Demo · echte App, Beispieldaten', wifi: 'Lokales WLAN · offline', scanning: 'QR-Code wird gescannt …', scanned: 'QR-Code erkannt',
    play: 'Abspielen', pause: 'Pause', restart: 'Von vorn', manual: 'Probier es selbst – alles ist klickbar, im Admin-Bereich und auf dem Handy.',
    ch: [
      { t: 'Ankündigung senden', s: 'Einmal veröffentlichen – auf jedem Handy', c: ['Der Admin veröffentlicht eine dringende Ankündigung …', 'Jedes Handy zeigt sie sofort – ganz ohne Internet.'] },
      { t: 'Zeitplan verschieben', s: 'Verzögerungen live an alle', c: ['Der Headliner verschiebt sich um 15 Minuten …', 'Der Zeitplan ist auf allen Handys sofort aktuell.'] },
      { t: 'Team-Chat', s: 'Direkt mit der ganzen Crew', c: ['Eine Nachricht an alle aus dem Admin-Bereich …', 'Die Crew liest mit und antwortet direkt vom Handy.'] },
      { t: 'Schicht-Check-in', s: 'Arbeitszeit per QR-Code', c: ['Die Check-in-Station zeigt einen QR-Code …', 'Scannen – eingecheckt. Die Arbeitszeit läuft automatisch.'] },
    ],
  },
  en: {
    live: 'Live demo · the real app, sample data', wifi: 'Local Wi-Fi · offline', scanning: 'Scanning QR code …', scanned: 'QR code recognised',
    play: 'Play', pause: 'Pause', restart: 'Restart', manual: 'Try it yourself – everything is clickable, in the admin area and on the phone.',
    ch: [
      { t: 'Send an announcement', s: 'Publish once – on every phone', c: ['The admin publishes an urgent announcement …', 'Every phone shows it instantly – no internet needed.'] },
      { t: 'Shift the schedule', s: 'Delays pushed to everyone live', c: ['The headliner moves 15 minutes later …', 'The schedule is up to date on every phone.'] },
      { t: 'Team chat', s: 'Straight to the whole crew', c: ['A message to everyone from the admin area …', 'The crew reads along and replies from their phones.'] },
      { t: 'Shift check-in', s: 'Working hours via QR code', c: ['The check-in station shows a QR code …', 'Scan – checked in. Working time is tracked automatically.'] },
    ],
  },
};
const T = () => TXT[lang];
const $ = (id) => document.getElementById(id);
const stage = $('stage'); const cursor = $('cursor');
const adminFrame = $('adminFrame'); const phoneFrame = $('phoneFrame');
const A = () => adminFrame.contentDocument; const P = () => phoneFrame.contentDocument;

/* ---------------- Server ---------------- */
let server;
function boot() {
  server = createDemoServer();
  window.EMDemo = { request: server.request, connect: server.connect, userActive };
  server.on((type) => {
    if (type === 'announcement') { beam(); setTimeout(buzz, 700); }
    else if (type === 'schedule' || type === 'adminMessage') beam();
    else if (type === 'phoneMessage' || type === 'shift') beam(true);
  });
}
let loads = 0;
function loadFrames() { loads++; adminFrame.src = `admin.html?v=${loads}`; phoneFrame.src = `phone.html?v=${loads}`; }

/* ---------------- Layout ---------------- */
function fit() {
  const view = $('adminView');
  view.style.setProperty('--s', view.clientWidth / 1180);
  const scr = $('scr');
  scr.style.setProperty('--ps', scr.clientWidth / 390);
  const sb = stage.getBoundingClientRect(); const br = $('browser').getBoundingClientRect(); const pr = $('phone').getBoundingClientRect();
  const bm = $('beam');
  bm.style.left = `${br.right - sb.left}px`; bm.style.width = `${Math.max(0, pr.left - br.right)}px`; bm.style.top = `${pr.top - sb.top + pr.height * 0.46}px`;
  postHeight();
}
function postHeight() { try { window.parent.postMessage({ type: 'em-demo-height', height: Math.ceil(document.documentElement.scrollHeight) }, '*'); } catch (_) { /* ignorieren */ } }
new ResizeObserver(fit).observe(document.body);
window.addEventListener('resize', fit);

/* ---------------- Uhr im Handy ---------------- */
const clockFmt = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
setInterval(() => { if (server) $('pclock').textContent = clockFmt.format(new Date(server.now())); }, 1000);

/* ---------------- Effekte ---------------- */
function beam(rev) {
  const b = $('beam'); const i = b.querySelector('i');
  b.classList.toggle('rev', !!rev); i.classList.remove('go'); void i.offsetWidth; i.classList.add('go');
}
function buzz() { const p = $('phone'); p.classList.remove('buzz'); void p.offsetWidth; p.classList.add('buzz'); }

/* ---------------- Texte & Kapitel ---------------- */
let current = 0; let playing = false; let wanted = false;
function renderChapters() {
  $('chapters').innerHTML = T().ch.map((c, i) => `<button type="button" class="emd-ch ${i < current && playing ? 'done' : ''}" role="tab" aria-selected="${i === current}" data-ch="${i}"><span class="n">0${i + 1}</span><span class="t">${c.t}</span><span class="s">${c.s}</span><span class="p"><i></i></span></button>`).join('');
}
function progress(frac) {
  const el = document.querySelector(`.emd-ch[data-ch="${current}"] .p i`);
  if (el) { el.style.transition = 'width .7s cubic-bezier(.3,.7,.3,1)'; el.style.width = `${Math.round(frac * 100)}%`; }
}
function caption(text) {
  const c = $('caption'); c.style.opacity = 0;
  setTimeout(() => { c.textContent = text; c.style.opacity = 1; }, 220);
}
function renderControls() {
  const pi = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
  const pl = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.8v14.4a1 1 0 0 0 1.5.9l11.3-7.2a1 1 0 0 0 0-1.8L8.5 3.9A1 1 0 0 0 7 4.8Z"/></svg>';
  const rs = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';
  $('btnPlay').innerHTML = playing ? `${pi}${T().pause}` : `${pl}${T().play}`;
  $('btnRestart').innerHTML = `${rs}${T().restart}`;
  document.querySelectorAll('[data-t]').forEach((e) => { e.textContent = T()[e.dataset.t]; });
}
function renderAll() { renderChapters(); renderControls(); }

/* ---------------- Steuerung der Vorführung ---------------- */
class Stop extends Error {}
let runId = 0;
const sleep = (ms, id) => new Promise((res, rej) => setTimeout(() => (id === runId ? res() : rej(new Stop())), ms));

function stagePoint(el) {
  const fr = el.ownerDocument.defaultView.frameElement;
  const fb = fr.getBoundingClientRect(); const k = fb.width / fr.offsetWidth;
  const r = el.getBoundingClientRect(); const sb = stage.getBoundingClientRect();
  return { x: fb.left - sb.left + (r.left + Math.min(r.width / 2, 60)) * k, y: fb.top - sb.top + (r.top + r.height / 2) * k };
}
function scrollInto(el) {
  // Nur innerhalb der eingebetteten App scrollen – nie die Website selbst
  const win = el.ownerDocument.defaultView; const r = el.getBoundingClientRect(); const vh = win.innerHeight;
  let box = el.parentElement;
  while (box && box !== el.ownerDocument.body) {
    const cs = win.getComputedStyle(box);
    if (/(auto|scroll)/.test(cs.overflowY) && box.scrollHeight > box.clientHeight + 4) {
      const br = box.getBoundingClientRect();
      if (r.top < br.top + 20 || r.bottom > br.bottom - 20) box.scrollTo({ top: box.scrollTop + (r.top - br.top) - box.clientHeight / 2 + r.height / 2, behavior: 'smooth' });
      return;
    }
    box = box.parentElement;
  }
  if (r.top < 90 || r.bottom > vh - 110) win.scrollTo({ top: win.scrollY + r.top - vh / 2 + r.height / 2, behavior: 'smooth' });
}
async function point(el, id) {
  if (!el) throw new Error('Element fehlt');
  scrollInto(el); await sleep(480, id);
  const p = stagePoint(el);
  cursor.style.transform = `translate(${p.x}px, ${p.y}px)`; cursor.classList.add('on');
  await sleep(850, id);
  return p;
}
async function click(el, id) {
  const p = await point(el, id);
  cursor.classList.add('down');
  const r = document.createElement('span'); r.className = 'emd-ripple'; r.style.left = `${p.x}px`; r.style.top = `${p.y}px`; stage.appendChild(r); setTimeout(() => r.remove(), 700);
  await sleep(150, id); cursor.classList.remove('down');
  el.click(); await sleep(300, id);
}
function setVal(el, v) {
  const win = el.ownerDocument.defaultView;
  const Proto = el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement : el.tagName === 'SELECT' ? win.HTMLSelectElement : win.HTMLInputElement;
  Object.getOwnPropertyDescriptor(Proto.prototype, 'value').set.call(el, v);
  el.dispatchEvent(new win.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
}
async function type(el, text, id) {
  await click(el, id);
  for (const ch of text) { setVal(el, el.value + ch); await sleep(reduce ? 5 : 26 + Math.random() * 38, id); }
  await sleep(250, id);
}
async function choose(el, value, id) { await click(el, id); setVal(el, value); await sleep(400, id); }
async function waitEl(fn, id, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) { let e = null; try { e = fn(); } catch (_) { e = null; } if (e) return e; if (Date.now() > end) throw new Error('Zeitüberschreitung'); await sleep(120, id); }
}
const byText = (doc, sel, text) => [...doc.querySelectorAll(sel)].find((e) => e.textContent.trim().includes(text));
const leaf = (doc, text, root) => [...(root || doc).querySelectorAll('*')].find((e) => !e.children.length && e.textContent.trim() === text);
async function adminNav(label, id) { await click(await waitEl(() => byText(A(), '.pillnav button', label), id), id); await sleep(700, id); }
async function phoneTab(label, id) { await click(await waitEl(() => P().querySelector(`.tabbar button[aria-label="${label}"]`), id), id); await sleep(650, id); }
function phoneGo(path) { const w = phoneFrame.contentWindow; w.history.pushState({}, '', path); w.dispatchEvent(new w.PopStateEvent('popstate')); }
function tidy() {
  // Offene Dialoge im Admin schließen, Kamera-Ansicht ausblenden
  try { A().dispatchEvent(new (adminFrame.contentWindow.KeyboardEvent)('keydown', { key: 'Escape', bubbles: true })); } catch (_) { /* ignorieren */ }
  $('scan').hidden = true;
}

/* ---------------- Kapitel ---------------- */
const CH = [
  async (id) => {
    caption(T().ch[0].c[0]);
    if (!P().querySelector('.tabbar button.active[aria-label="Übersicht"]')) { phoneGo('/'); await sleep(500, id); }
    phoneFrame.contentWindow.scrollTo({ top: 0 });
    await adminNav('Ankündigungen', id); progress(0.12);
    await click(await waitEl(() => byText(A(), 'button', 'Neue Ankündigung'), id), id);
    await type(await waitEl(() => A().querySelector('.modal input.input'), id), 'Gewitter zieht auf – Bühne sichern', id); progress(0.35);
    await choose(A().querySelectorAll('.modal select')[1], '2', id);
    await type(A().querySelector('.modal textarea'), 'Ab 21:30 Bühne räumen und Technik abdecken. Weitere Infos über Funkkanal 1.', id); progress(0.6);
    await click(byText(A(), '.modal button', 'veröffentlichen'), id);
    caption(T().ch[0].c[1]); progress(0.8);
    await sleep(900, id);
    await point(await waitEl(() => byText(P(), '.ann-item', 'Gewitter'), id), id);
    progress(1); await sleep(3600, id);
  },
  async (id) => {
    caption(T().ch[1].c[0]);
    await adminNav('Zeitplan', id); progress(0.2);
    const btn = await waitEl(() => [...A().querySelectorAll('button')].find((b) => b.textContent.trim() === '+15' && b.closest('.list-item') && b.closest('.list-item').textContent.includes('Headliner')), id);
    await point(btn.closest('.list-item').querySelector('.h3, b, strong') || btn, id);
    await click(btn, id); progress(0.5);
    caption(T().ch[1].c[1]);
    await phoneTab('Zeitplan', id); progress(0.8);
    await point(await waitEl(() => leaf(P(), 'Headliner', P().querySelector('main')), id), id);
    progress(1); await sleep(3400, id);
  },
  async (id) => {
    caption(T().ch[2].c[0]);
    await adminNav('Nachrichten', id); progress(0.15);
    await type(await waitEl(() => A().querySelector('form.card textarea'), id), 'Pyro-Freigabe ist erteilt – Feuerwerk um 22:45 wie geplant.', id);
    await click(A().querySelector('form.card .send-btn'), id); progress(0.4);
    await phoneTab('Chat', id);
    caption(T().ch[2].c[1]);
    await sleep(1400, id);
    server.crewSays('Jonas Weber', 'Technikleitung', 'Verstanden – Sicherheitsbereich ist abgesperrt.'); progress(0.6);
    await sleep(1800, id);
    await type(await waitEl(() => P().querySelector('.composer textarea'), id), 'Bin an der FOH, alles bereit.', id);
    await click(P().querySelector('.composer .send-btn'), id); progress(0.85);
    await sleep(900, id);
    await point(await waitEl(() => byText(A(), '.list-item', 'Bin an der FOH'), id), id);
    progress(1); await sleep(3000, id);
  },
  async (id) => {
    caption(T().ch[3].c[0]);
    await adminNav('Schichten', id); progress(0.15);
    await click(await waitEl(() => byText(A(), 'button', 'Check-in-Station öffnen'), id), id);
    await sleep(700, id);
    await phoneTab('Übersicht', id);
    await point(await waitEl(() => P().querySelector('.shift-card'), id), id); progress(0.35);
    await sleep(700, id);
    caption(T().ch[3].c[1]);
    const img = A().querySelector('.station-qr img');
    $('scanQr').src = img ? img.src : '';
    const sc = $('scan'); sc.classList.remove('ok'); sc.querySelector('p').textContent = T().scanning; sc.hidden = false;
    cursor.classList.remove('on');
    await sleep(1900, id);
    sc.classList.add('ok'); sc.querySelector('p').textContent = T().scanned;
    await sleep(650, id);
    phoneGo(`/checkin?k=${encodeURIComponent(server.stationKey())}`);
    sc.hidden = true; progress(0.6);
    await sleep(1800, id);
    await point(await waitEl(() => byText(A(), '.station-item', 'Mia Becker'), id), id); progress(0.75);
    await sleep(1800, id);
    await click(await waitEl(() => byText(P(), 'button', 'Zur Übersicht'), id), id);
    await sleep(600, id);
    await point(await waitEl(() => P().querySelector('.shift-card'), id), id); progress(0.9);
    await sleep(2600, id);
    await click(await waitEl(() => byText(A(), 'button', 'Schließen'), id), id);
    progress(1); await sleep(1400, id);
  },
];

async function ready(id) {
  await waitEl(() => A().querySelector('.pillnav') && P().querySelector('.tabbar') && A().querySelector('.admin-main'), id, 20000);
  await sleep(600, id);
}
async function resetAll(id) {
  $('curtain').classList.add('on'); cursor.classList.remove('on');
  await sleep(700, id);
  boot(); loadFrames();
  await ready(id);
  fit();
  $('curtain').classList.remove('on');
  await sleep(500, id);
}
async function play(from = current) {
  const id = ++runId; playing = true; wanted = true; current = from; renderAll();
  try {
    await ready(id);
    for (let i = from; ; i++) {
      if (i >= CH.length) { await resetAll(id); i = 0; }
      current = i; renderAll(); progress(0.02);
      tidy();
      await CH[i](id);
    }
  } catch (e) {
    if (!(e instanceof Stop)) { console.warn('Demo:', e.message); stop(); caption(T().manual); }
  }
}
function stop() {
  runId++; playing = false; cursor.classList.remove('on'); $('scan').hidden = true; renderAll();
}
function userActive() {
  if (playing) { stop(); wanted = false; caption(T().manual); }
}

/* ---------------- Ereignisse ---------------- */
$('chapters').addEventListener('click', (e) => {
  const b = e.target.closest('[data-ch]'); if (!b) return;
  stop(); play(Number(b.dataset.ch));
});
$('btnPlay').addEventListener('click', () => { if (playing) { stop(); wanted = false; caption(T().manual); } else play(current); });
$('btnRestart').addEventListener('click', async () => {
  stop(); const id = ++runId;
  try { await resetAll(id); } catch (_) { return; }
  play(0);
});
// Klicks direkt auf der Bühne (außerhalb der Apps) beenden die Vorführung ebenfalls
stage.addEventListener('pointerdown', (e) => { if (e.isTrusted) userActive(); });

window.addEventListener('message', (e) => {
  const d = e.data || {};
  if (d.type === 'em-demo-lang' && (d.lang === 'de' || d.lang === 'en') && d.lang !== lang) { lang = d.lang; document.documentElement.lang = lang; renderAll(); if (secretOpen) renderSecret(); caption(playing ? T().ch[current].c[0] : T().manual); }
});

// Nur abspielen, solange die Demo sichtbar ist
let visible = false;
new IntersectionObserver((es) => es.forEach((en) => {
  visible = en.isIntersecting;
  if (visible && wanted && !playing) play(current);
  else if (!visible && playing) { stop(); wanted = true; }
}), { threshold: 0.3 }).observe(document.body);


/* ---------------- Verstecktes Extra: Seitentaste → Lizenzanfrage ---------------- */
const LICENSE_MAIL = 'hello@mosi-media.de';
const SX = {
  de: {
    back: 'Zurück zur Demo', eyebrow: 'Exklusiv', title: 'Du hast den Schalter <span>gefunden.</span>',
    lead: 'Wer so genau hinschaut, plant auch Events so. Fordere hier deinen persönlichen Lizenzschlüssel für den Event Manager an – wir melden uns persönlich bei dir.',
    points: ['Vollversion ohne Teilnehmergrenze', 'Eigenes Logo und eigene Farben', 'Einrichtung und Einweisung durch MOSI Media'],
    card: 'Lizenzschlüssel anfragen', cardSub: 'Unverbindlich – du erhältst ein persönliches Angebot.',
    name: 'Name', company: 'Firma / Veranstalter', email: 'E-Mail', phone: 'Telefon', size: 'Teilnehmer pro Event', type: 'Lizenz', msg: 'Nachricht',
    sizes: ['bis 50', '50 – 200', '200 – 1.000', 'über 1.000'], types: ['Einzel-Event', 'Jahreslizenz', 'Agentur'],
    msgPh: 'Welche Veranstaltungen planst du? Wann soll es losgehen?', opt: 'optional',
    send: 'Anfrage senden', note: 'Die Anfrage öffnet sich in deinem E-Mail-Programm – es wird nichts automatisch verschickt.',
    errName: 'Bitte gib deinen Namen an.', errMail: 'Bitte gib eine gültige E-Mail-Adresse an.',
    doneT: 'Fast geschafft.', doneP: 'Deine Anfrage ist in deinem E-Mail-Programm vorbereitet – einfach noch auf „Senden“ tippen.', doneAlt: 'Kein E-Mail-Programm geöffnet? Schreib uns direkt an',
    subj: 'Lizenzanfrage Event Manager',
  },
  en: {
    back: 'Back to the demo', eyebrow: 'Exclusive', title: 'You found the <span>switch.</span>',
    lead: 'If you look this closely, you plan events the same way. Request your personal Event Manager licence key here – we will get back to you personally.',
    points: ['Full version, no participant limit', 'Your own logo and colours', 'Setup and onboarding by MOSI Media'],
    card: 'Request a licence key', cardSub: 'No obligation – you will receive a personal offer.',
    name: 'Name', company: 'Company / organiser', email: 'Email', phone: 'Phone', size: 'Participants per event', type: 'Licence', msg: 'Message',
    sizes: ['up to 50', '50 – 200', '200 – 1,000', 'over 1,000'], types: ['Single event', 'Annual', 'Agency'],
    msgPh: 'Which events are you planning? When would you like to start?', opt: 'optional',
    send: 'Send request', note: 'Your request opens in your email app – nothing is sent automatically.',
    errName: 'Please enter your name.', errMail: 'Please enter a valid email address.',
    doneT: 'Almost there.', doneP: 'Your request is ready in your email app – just hit “Send”.', doneAlt: 'No email app opened? Write to us directly at',
    subj: 'Licence request Event Manager',
  },
};
const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let sxType = 1;
function renderSecret() {
  const t = SX[lang];
  const key = 'EM1 – •••• – •••• – •••• – ••••';
  $('secret').innerHTML = `
    <button type="button" class="sx-close" id="sxClose"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 6l-6 6 6 6"/></svg>${t.back}</button>
    <div class="sx">
      <div>
        <div class="sx-eyebrow"><i></i>${t.eyebrow}</div>
        <h2 id="secretTitle">${t.title}</h2>
        <p class="sx-lead">${t.lead}</p>
        <div class="sx-key"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3M15 8l2 2"/></svg><code>${key}</code></div>
        <ul class="sx-list">${t.points.map((x) => `<li>${x}</li>`).join('')}</ul>
      </div>
      <form class="sx-card" id="sxForm" novalidate>
        <h3>${t.card}</h3><p class="sub">${t.cardSub}</p>
        <div class="sx-grid">
          <label class="sx-f"><span>${t.name} <em>*</em></span><input class="sx-in" name="name" autocomplete="name" maxlength="80"></label>
          <label class="sx-f"><span>${t.company}</span><input class="sx-in" name="company" autocomplete="organization" maxlength="100"></label>
          <label class="sx-f"><span>${t.email} <em>*</em></span><input class="sx-in" name="email" type="email" autocomplete="email" maxlength="120"></label>
          <label class="sx-f"><span>${t.phone} · ${t.opt}</span><input class="sx-in" name="phone" type="tel" autocomplete="tel" maxlength="40"></label>
          <div class="sx-f full"><span>${t.type}</span><div class="sx-seg" id="sxSeg">${t.types.map((x, i) => `<button type="button" data-i="${i}" aria-pressed="${i === sxType}">${x}</button>`).join('')}</div></div>
          <label class="sx-f full"><span>${t.size}</span><select class="sx-in" name="size">${t.sizes.map((x, i) => `<option${i === 1 ? ' selected' : ''}>${x}</option>`).join('')}</select></label>
          <label class="sx-f full"><span>${t.msg} · ${t.opt}</span><textarea class="sx-in" name="msg" maxlength="1500" placeholder="${t.msgPh}"></textarea></label>
        </div>
        <button class="sx-send" type="submit">${t.send}<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>
        <div class="sx-err" id="sxErr" role="alert"></div>
        <p class="sx-note">${t.note}</p>
      </form>
    </div>`;
  $('sxClose').addEventListener('click', closeSecret);
  $('sxSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; sxType = +b.dataset.i; $('sxSeg').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(+x.dataset.i === sxType))); });
  $('sxForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(e.target); const v = (k) => String(f.get(k) || '').trim();
    if (!v('name')) { $('sxErr').textContent = t.errName; return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v('email'))) { $('sxErr').textContent = t.errMail; return; }
    const lines = [`${t.name}: ${v('name')}`, `${t.company}: ${v('company') || '–'}`, `${t.email}: ${v('email')}`, `${t.phone}: ${v('phone') || '–'}`, `${t.type}: ${t.types[sxType]}`, `${t.size}: ${v('size')}`, '', v('msg')];
    const href = `mailto:${LICENSE_MAIL}?subject=${encodeURIComponent(`${t.subj}${v('company') ? ' – ' + v('company') : ''}`)}&body=${encodeURIComponent(lines.join('\n'))}`;
    const a = document.createElement('a'); a.href = href; a.target = '_top'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove();
    e.target.innerHTML = `<div class="sx-done"><div class="ok"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></div><h3>${t.doneT}</h3><p>${t.doneP}</p><p style="margin-top:22px;font-size:13px;color:var(--dim)">${t.doneAlt}</p><a class="mail" href="mailto:${LICENSE_MAIL}" target="_top">${LICENSE_MAIL}</a></div>`;
  });
}
let secretOpen = false;
function openSecret() {
  if (secretOpen) return;
  secretOpen = true;
  stop(); wanted = false;
  const ph = $('phone'); ph.classList.add('press'); setTimeout(() => ph.classList.remove('press'), 160);
  $('screenOff').classList.add('on');
  setTimeout(() => { renderSecret(); $('secret').hidden = false; $('secret').scrollTop = 0; postHeight(); }, 750);
}
function closeSecret() {
  $('secret').hidden = true; secretOpen = false;
  setTimeout(() => $('screenOff').classList.remove('on'), 250);
  caption(T().manual);
}
$('power').addEventListener('click', (e) => { e.stopPropagation(); openSecret(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && secretOpen) closeSecret(); });

/* ---------------- Start ---------------- */
document.documentElement.lang = lang;
boot(); loadFrames(); renderAll(); caption(T().ch[0].c[0]); fit();
wanted = !reduce;
if (reduce) caption(T().manual);
