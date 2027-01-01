'use strict';
/* Kundenverwaltung – Oberfläche (ohne Fremdbibliotheken, ohne externe Aufrufe). */
(function () {
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (id) => `<svg><use href="#${id}" /></svg>`;
  const fmtDay = (d) => (d ? d.split('-').reverse().join('.') : 'unbefristet');
  const fmtTs = (t) => (t ? new Date(t).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–');
  const fmtDate = (t) => (t ? new Date(t).toLocaleDateString('de-DE') : '–');
  const ago = (t) => {
    if (!t) return '–';
    const s = Math.round((Date.now() - t) / 1000);
    if (s < 60) return 'gerade eben';
    if (s < 3600) return `vor ${Math.round(s / 60)} Min.`;
    if (s < 86400) return `vor ${Math.round(s / 3600)} Std.`;
    return fmtDate(t);
  };
  const bytes = (n) => (n == null ? '–' : n > 1e9 ? (n / 1e9).toFixed(1).replace('.', ',') + ' GB' : Math.round(n / 1e6) + ' MB');
  const dur = (s) => { const d = Math.floor(s / 86400); const h = Math.floor(s / 3600) % 24; return d ? `${d} T. ${h} Std.` : `${h} Std. ${Math.floor(s / 60) % 60} Min.`; };
  const form = (f) => Object.fromEntries(new FormData(f).entries());

  async function api(path, opts = {}) {
    const res = await fetch('/api' + path, {
      method: opts.method || (opts.body ? 'POST' : 'GET'),
      headers: { 'content-type': 'application/json', 'x-hub': '1' },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
    });
    let data = {};
    try { data = await res.json(); } catch (_) { data = {}; }
    if (res.status === 401 && path !== '/login') { showLogin(); throw new Error('Bitte anmelden'); }
    if (!res.ok) { const e = new Error(data.error || `Fehler ${res.status}`); e.code = data.code; throw e; }
    return data;
  }
  function toast(msg, err) {
    const t = document.createElement('div');
    t.className = 'toast' + (err ? ' err' : '');
    t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(() => t.remove(), err ? 6000 : 3800);
  }
  const fail = (e) => toast(e.message, true);
  function download(name, text, type = 'text/plain') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('In die Zwischenablage kopiert'); return; } catch (_) { /* Ausweichweg */ }
    // Bei selbstsigniertem Zertifikat ist die Zwischenablage-Schnittstelle oft gesperrt
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    ta.parentNode.removeChild(ta);
    toast(ok ? 'In die Zwischenablage kopiert' : 'Kopieren nicht möglich – bitte den Text markieren und kopieren', !ok);
  }
  const mailResult = (m) => { if (!m) return; if (m.queued) toast(`E-Mail an ${m.to} wird zugestellt – der Empfänger-Server verlangt einen späteren Versuch`); else if (m.ok) toast(`E-Mail an ${m.to} versendet`); else toast(`E-Mail nicht versendet: ${m.error}`, true); };
  async function busy(btn, fn) { btn.disabled = true; try { return await fn(); } finally { btn.disabled = false; } }

  // ------------------------------------------------ Dialoge
  let onClose = null;
  function modal({ title, sub = '', body = '', foot = '', wide = false, tabs = null }) {
    const m = $('#modal');
    m.className = 'modal' + (wide ? ' wide' : '');
    m.innerHTML = `<div class="modal-head"><div><h3>${esc(title)}</h3>${sub ? `<p>${sub}</p>` : ''}</div><button class="icon-btn" data-close aria-label="Schließen">${icon('i-x')}</button></div>
      ${tabs ? `<div class="tabs">${tabs.map((t, i) => `<button data-tab="${t.id}" class="${i ? '' : 'on'}">${esc(t.label)}</button>`).join('')}</div>` : ''}
      <div class="modal-body">${body}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ''}`;
    $('#modalBg').hidden = false;
    $$('[data-close]', m).forEach((b) => b.addEventListener('click', closeModal));
    const f = $('[autofocus]', m); if (f) setTimeout(() => f.focus(), 30);
    return m;
  }
  function closeModal() { $('#modalBg').hidden = true; $('#modal').innerHTML = ''; const c = onClose; onClose = null; if (c) c(); }
  $('#modalBg').addEventListener('mousedown', (e) => { if (e.target.id === 'modalBg') closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modalBg').hidden) closeModal(); });
  document.addEventListener('click', (e) => { const c = e.target.closest('[data-copy]'); if (c) copy(c.dataset.copy); });

  /** Zweite Ebene über einem offenen Dialog (Bestätigungen, Vorschau). */
  function layer({ title, sub = '', body = '', foot = '', wide = false }) {
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.style.zIndex = 55;
    bg.innerHTML = `<div class="modal${wide ? ' wide' : ''}" role="dialog" aria-modal="true"><div class="modal-head"><div><h3>${esc(title)}</h3>${sub ? `<p>${sub}</p>` : ''}</div><button class="icon-btn" data-x aria-label="Schließen">${icon('i-x')}</button></div><div class="modal-body">${body}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ''}</div>`;
    document.body.appendChild(bg);
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); ctl.close(); } };
    const ctl = {
      el: bg, onClose: null,
      close() { if (!bg.isConnected) return; bg.parentNode.removeChild(bg); document.removeEventListener('keydown', key, true); if (ctl.onClose) ctl.onClose(); },
    };
    document.addEventListener('keydown', key, true);
    bg.addEventListener('mousedown', (e) => { if (e.target === bg) ctl.close(); });
    $$('[data-x]', bg).forEach((b) => b.addEventListener('click', () => ctl.close()));
    const f = $('[autofocus]', bg); if (f) setTimeout(() => f.focus(), 30);
    return ctl;
  }
  /** Bestätigungsdialog; mit typeToConfirm muss ein Text exakt eingegeben werden. */
  function ask({ title, text, label = 'Bestätigen', danger = false, typeToConfirm = null }) {
    return new Promise((resolve) => {
      let result = false;
      const l = layer({
        title, body: `<p class="dim" style="margin:0">${text}</p>${typeToConfirm ? `<label class="field" style="margin-top:14px"><span>Zur Bestätigung <b>${esc(typeToConfirm)}</b> eingeben</span><input class="input" data-type autofocus /></label>` : ''}`,
        foot: `<button class="btn" data-no>Abbrechen</button><button class="btn ${danger ? 'danger' : 'primary'}" data-yes ${typeToConfirm ? 'disabled' : ''}>${esc(label)}</button>`,
      });
      l.onClose = () => resolve(result);
      const inp = $('[data-type]', l.el);
      if (inp) inp.addEventListener('input', () => { $('[data-yes]', l.el).disabled = inp.value.trim() !== typeToConfirm; });
      $('[data-no]', l.el).addEventListener('click', () => l.close());
      $('[data-yes]', l.el).addEventListener('click', () => { result = typeToConfirm ? inp.value.trim() : true; l.close(); });
    });
  }
  function showPreview(r) {
    const l = layer({ title: 'Vorschau', sub: `Betreff: ${esc(r.subject)}`, wide: true, body: '<iframe class="preview" sandbox="" title="Vorschau der E-Mail"></iframe>', foot: '<button class="btn primary" data-x>Schließen</button>' });
    $$('.modal-foot [data-x]', l.el).forEach((b) => b.addEventListener('click', () => l.close()));
    $('iframe', l.el).srcdoc = r.html;
  }
  function codeBox(code, label, hint = 'Dieser Code wird nur jetzt angezeigt. Bitte sicher an den Kunden weitergeben.') {
    return `<p class="dim" style="margin:0">${label}</p><div class="secret"><code>${esc(code)}</code><button class="btn sm" type="button" data-copy="${esc(code)}">Kopieren</button></div><p class="hint">${hint}</p>`;
  }

  // ------------------------------------------------ Anmeldung
  let session = {};
  function showLogin() {
    stopPoll();
    $('#app').hidden = true; $('#login').hidden = false;
    closeModal();
  }
  async function showApp() {
    $('#login').hidden = true; $('#app').hidden = false;
    try { session = await api('/session'); } catch (_) { /* */ }
    $('#coName').textContent = session.company || 'Kundenverwaltung';
    $('#secState').textContent = session.twoFactor ? 'Zwei-Faktor aktiv' : 'Angemeldet';
    $('#secState').parentElement.classList.toggle('safe', !!session.twoFactor);
    route();
  }
  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#loginErr').textContent = '';
    const v = form(e.target);
    if ($('#codeField').hidden) delete v.code;
    try {
      await api('/login', { method: 'POST', body: v });
      e.target.reset(); $('#codeField').hidden = true; $('#pwField').hidden = false;
      showApp();
    } catch (err) {
      if (err.code === 'TOTP_REQUIRED') {
        $('#pwField').hidden = true; $('#codeField').hidden = false;
        const c = $('#codeField input'); c.value = ''; c.focus();
        if (v.code) $('#loginErr').textContent = err.message;
      } else {
        $('#loginErr').textContent = err.message;
        $('#pwField').hidden = false; $('#codeField').hidden = true;
      }
    }
  });
  $('#logout').addEventListener('click', async () => { try { await api('/logout', { method: 'POST' }); } catch (_) { /* */ } showLogin(); });

  // ------------------------------------------------ Navigation
  const VIEWS = {
    dashboard: { label: 'Übersicht', render: viewDashboard },
    tenants: { label: 'Kunden', render: viewTenants },
    licenses: { label: 'Lizenzen', render: viewLicenses },
    mails: { label: 'E-Mails', render: viewMails },
    audit: { label: 'Protokoll', render: viewAudit },
    settings: { label: 'Einstellungen', render: viewSettings },
  };
  let poll = null;
  const stopPoll = () => { if (poll) clearInterval(poll); poll = null; };
  function go(v, sub) { location.hash = sub ? `${v}/${sub}` : v; }
  function route() {
    if ($('#app').hidden) return;
    const [v, sub] = (location.hash.slice(1) || 'dashboard').split('/');
    const view = VIEWS[v] ? v : 'dashboard';
    stopPoll();
    // Seitenwechsel (auch per Zurück-Taste) schließt offene Dialoge, ohne deren Rücksprung auszulösen
    $$('body > .modal-bg:not(#modalBg)').forEach((l) => l.parentNode.removeChild(l));
    if (!$('#modalBg').hidden) { onClose = null; closeModal(); }
    openTenantId = null; tenantRefresh = null;
    $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
    $('#crumb').textContent = VIEWS[view].label;
    $('#barRight').innerHTML = '';
    $('#app').classList.remove('menu');
    $('#view').innerHTML = '';
    window.scrollTo(0, 0);
    VIEWS[view].render($('#view'), sub);
  }
  window.addEventListener('hashchange', route);
  $('#nav').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) go(b.dataset.view); });
  $('#menuBtn').addEventListener('click', () => $('#app').classList.toggle('menu'));
  $('#sideBg').addEventListener('click', () => $('#app').classList.remove('menu'));
  document.addEventListener('click', (e) => { const g = e.target.closest('[data-go]'); if (g && !$('#app').hidden) { e.preventDefault(); closeModal(); go(...g.dataset.go.split('/')); } });

  // ------------------------------------------------ Übersicht
  function viewDashboard(el) {
    el.innerHTML = `<div class="page-head"><div><h1>Übersicht</h1><p id="dGreet"></p></div></div><div id="dBody"><p class="dim">Lädt …</p></div>`;
    const h = new Date().getHours();
    $('#dGreet').textContent = `${h < 11 ? 'Guten Morgen' : h < 18 ? 'Guten Tag' : 'Guten Abend'}. Hier ist der aktuelle Stand.`;
    const load = async () => {
      let d;
      try { d = await api('/dashboard'); } catch (_) { return; }
      if (!$('#dBody')) return;
      $('#navTenants').textContent = d.tenants || '';
      const s = d.setup;
      const steps = [
        ['Öffentliche Adresse des Servers eintragen', s.publicHost, 'settings/server'],
        ['Privaten Lizenzschlüssel hinterlegen', s.key, 'settings/server'],
        ['E-Mail-Versand einrichten', s.mail, 'settings/mail'],
        ['Zwei-Faktor-Anmeldung aktivieren', s.twoFactor, 'settings/security'],
      ];
      const open = steps.filter((x) => !x[1]).length;
      const sy = d.system;
      const diskUsed = sy.disk ? 1 - sy.disk.free / sy.disk.total : 0;
      const memUsed = 1 - sy.memFree / sy.memTotal;
      $('#dBody').innerHTML = `
        ${d.errors.map((x) => `<div class="notice red"><span><b>${esc(x.name)}</b>: ${esc(x.error)}</span><button class="btn sm" data-go="tenants/${esc(x.id)}">Öffnen</button></div>`).join('')}
        <div class="kpis">
          <div class="kpi"><div class="l">Kunden</div><div class="v">${d.tenants}</div><div class="s">${d.running} laufen</div></div>
          <div class="kpi"><div class="l">Teilnehmer online</div><div class="v">${d.online}</div><div class="s">über alle Kunden</div></div>
          <div class="kpi"><div class="l">Lizenzen</div><div class="v">${d.licenses}</div><div class="s">${d.expiring.length ? `${d.expiring.length} laufen in 60 Tagen ab` : 'keine läuft bald ab'}</div></div>
          <div class="kpi"><div class="l">E-Mails (30 Tage)</div><div class="v">${d.mail.sent30}</div><div class="s">${d.mail.configured ? (d.mail.failed30 ? `<span style="color:var(--red)">${d.mail.failed30} fehlgeschlagen</span>` : 'alle zugestellt') : 'Versand nicht eingerichtet'}</div></div>
        </div>
        <div class="cols wide-left">
          <div class="stack">
            ${open ? `<div class="card"><div class="card-head"><h2>Einrichtung abschließen</h2><span class="pill warn">${4 - open} von 4 erledigt</span></div><div class="steps">${steps.map(([l, ok, to]) => `<div class="step ${ok ? 'done' : ''}"><span class="dot">${ok ? icon('i-check') : ''}</span>${esc(l)}${ok ? '' : `<button class="btn sm" data-go="${to}">Einrichten</button>`}</div>`).join('')}</div></div>` : ''}
            <div class="card"><div class="card-head"><h2>Lizenzen, die bald ablaufen</h2><button class="btn sm ghost" data-go="licenses">Alle Lizenzen</button></div>
              ${d.expiring.length ? d.expiring.map((x) => `<div class="li"><div><div>${esc(x.name)}</div><div class="faint" style="font-size:12.5px">${x.kind} · Nr. ${esc(x.id)} · bis ${fmtDay(x.expires)}</div></div>${daysPill(x.daysLeft)}</div>`).join('') : '<p class="dim" style="margin:0">In den nächsten 60 Tagen läuft keine Lizenz ab.</p>'}
              ${d.mail.configured ? '' : '<p class="hint" style="margin:12px 0 0">Automatische Erinnerungen an Kunden sind erst nach Einrichtung des E-Mail-Versands aktiv.</p>'}
            </div>
            <div class="card"><div class="card-head"><h2>Letzte Aktivitäten</h2><button class="btn sm ghost" data-go="audit">Protokoll</button></div>
              ${d.recent.length ? d.recent.map((r) => `<div class="li"><div>${esc(r.action)}${r.detail ? `<span class="faint"> · ${esc(r.detail)}</span>` : ''}</div><span class="when">${ago(r.at)}</span></div>`).join('') : '<p class="dim" style="margin:0">Noch keine Einträge.</p>'}
            </div>
          </div>
          <div class="stack">
            <div class="card"><h2>Server</h2><p>Laufzeit ${dur(sy.uptime)} · Node ${esc(sy.node)}</p>
              <div class="dim" style="font-size:13px">Speicherplatz: ${bytes(sy.disk && sy.disk.total - sy.disk.free)} von ${bytes(sy.disk && sy.disk.total)}</div>
              <div class="meter ${diskUsed > 0.85 ? 'hi' : ''}"><i style="width:${Math.round(diskUsed * 100)}%"></i></div>
              <div class="dim" style="font-size:13px">Arbeitsspeicher: ${bytes(sy.memTotal - sy.memFree)} von ${bytes(sy.memTotal)}</div>
              <div class="meter ${memUsed > 0.9 ? 'hi' : ''}"><i style="width:${Math.round(memUsed * 100)}%"></i></div>
              <div class="dim" style="font-size:13px">Auslastung: ${sy.load.toFixed(2).replace('.', ',')} (${sy.cpus} Kerne)</div>
            </div>
            <div class="card"><h2>Schnellzugriff</h2><p>Häufige Aufgaben</p>
              <div class="stack" style="gap:8px">
                <button class="btn wide" data-go="tenants/new">${icon('i-plus')}Neuen Kunden anlegen</button>
                <button class="btn wide" data-go="licenses/new">${icon('i-key')}Lizenz für Windows erstellen</button>
                <button class="btn wide" data-go="mails/templates">${icon('i-mail')}E-Mail-Vorlagen bearbeiten</button>
              </div>
            </div>
          </div>
        </div>`;
    };
    load();
    poll = setInterval(load, 10000);
  }
  function daysPill(n) {
    if (n == null) return '<span class="pill">unbefristet</span>';
    if (n < 0) return '<span class="pill bad">abgelaufen</span>';
    if (n <= 7) return `<span class="pill bad">noch ${n} ${n === 1 ? 'Tag' : 'Tage'}</span>`;
    if (n <= 30) return `<span class="pill warn">noch ${n} Tage</span>`;
    return `<span class="pill">noch ${n} Tage</span>`;
  }

  // ------------------------------------------------ Kunden
  let ov = { tenants: [] };
  function statusPill(t) {
    if (t.lastError) return '<span class="pill bad"><i></i>Fehler</span>';
    if (!t.enabled) return '<span class="pill"><i></i>Gestoppt</span>';
    if (t.running) return '<span class="pill on"><i></i>Läuft</span>';
    return '<span class="pill warn"><i></i>Startet</span>';
  }
  function licPill(l) {
    if (!l) return '<span class="pill">Testversion</span>';
    if (!l.valid) return `<span class="pill bad">${l.error && /abgelaufen/.test(l.error) ? 'Lizenz abgelaufen' : 'Lizenz ungültig'}</span>`;
    return `<span class="pill blue">${esc(l.edition || 'Pro')}${l.expires ? ' · bis ' + esc(fmtDay(l.expires)) : ''}</span>`;
  }
  function viewTenants(el, sub) {
    el.innerHTML = `<div class="page-head"><div><h1>Kunden</h1><p>Jeder Kunde hat einen eigenen Event-Manager-Bereich mit eigenem Port und eigenen Daten.</p></div></div>
      <div id="tWarn"></div>
      <div class="toolbar"><label class="search">${icon('i-search')}<input class="input" id="tSearch" placeholder="Kunde, Ansprechpartner, E-Mail …" /></label>
        <div class="seg" id="tFilter"><button data-f="all" class="on">Alle</button><button data-f="on">Aktiv</button><button data-f="off">Gestoppt</button></div></div>
      <div class="table-wrap" id="tTable"></div>`;
    $('#barRight').innerHTML = `<button class="btn primary" id="newTenant">${icon('i-plus')}Neuer Kunde</button>`;
    $('#newTenant').addEventListener('click', newTenant);
    let filter = 'all';
    $('#tFilter').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; filter = b.dataset.f; $$('#tFilter button').forEach((x) => x.classList.toggle('on', x === b)); draw(); });
    $('#tSearch').addEventListener('input', draw);
    function draw() {
      if (!$('#tTable')) return;
      const q = $('#tSearch').value.trim().toLowerCase();
      const ts = ov.tenants.filter((t) => (filter === 'all' || (filter === 'on' ? t.enabled : !t.enabled)) && (!q || [t.name, t.contact, t.email, t.event, String(t.port)].join(' ').toLowerCase().includes(q)));
      const w = [];
      if (!ov.publicHost) w.push('<div class="notice"><span>Die öffentliche Adresse des Servers ist noch nicht eingetragen – Kundenadressen und QR-Codes sind dadurch unvollständig.</span><button class="btn sm" data-go="settings/server">Eintragen</button></div>');
      $('#tWarn').innerHTML = w.join('');
      $('#tTable').innerHTML = ov.tenants.length === 0
        ? `<div class="empty"><b>Noch keine Kunden</b>Lege mit „Neuer Kunde“ den ersten Bereich an.</div>`
        : ts.length === 0 ? '<div class="empty">Keine Treffer.</div>'
          : `<table><thead><tr><th>Kunde</th><th class="hide-m">Adresse</th><th class="hide-m">Veranstaltung</th><th class="num hide-m">Online</th><th>Lizenz</th><th>Status</th></tr></thead><tbody>
            ${ts.map((t) => `<tr class="click" data-id="${esc(t.id)}" tabindex="0"><td><div class="t-name">${esc(t.name)}</div><div class="sub">${esc([t.contact, t.email].filter(Boolean).join(' · ') || 'Keine Kontaktdaten')}</div></td>
              <td class="hide-m"><span class="mono">:${t.port}</span></td><td class="hide-m">${esc(t.event || '–')}</td><td class="num hide-m">${t.running ? t.online : '–'}</td>
              <td>${licPill(t.license)}</td><td>${statusPill(t)}</td></tr>`).join('')}</tbody></table>`;
    }
    $('#tTable').addEventListener('click', (e) => { const r = e.target.closest('tr[data-id]'); if (r) go('tenants', r.dataset.id); });
    $('#tTable').addEventListener('keydown', (e) => { const r = e.target.closest('tr[data-id]'); if (r && e.key === 'Enter') go('tenants', r.dataset.id); });
    const load = async () => {
      try { ov = await api('/overview'); } catch (_) { return; }
      $('#navTenants').textContent = ov.tenants.length || '';
      draw();
      if (openTenantId) { const t = ov.tenants.find((x) => x.id === openTenantId); if (t && tenantRefresh) tenantRefresh(t); }
    };
    load().then(() => {
      if (sub === 'new') newTenant();
      else if (sub) openTenant(sub);
    });
    poll = setInterval(load, 5000);
  }

  function licenseFields(p = '') {
    return `<div class="grid g3">
      <label class="field"><span>Edition</span><input class="input" name="${p}edition" value="Pro" maxlength="40" /></label>
      <label class="field"><span>Max. Teilnehmer</span><input class="input" name="${p}max" type="number" min="1" placeholder="unbegrenzt" /></label>
      <label class="field"><span>Gültig bis</span><input class="input" name="${p}expires" type="date" /></label></div>`;
  }
  function newTenant() {
    const canMail = ov.mailConfigured;
    const m = modal({
      title: 'Neuer Kunde', sub: 'Der Kunde erhält einen eigenen Event-Manager-Bereich mit eigenem Port und eigenen Daten.',
      body: `<form id="ntForm"><div class="grid">
          <label class="field full"><span>Firma / Kunde *</span><input class="input" name="name" maxlength="80" required autofocus /></label>
          <label class="field"><span>Ansprechpartner</span><input class="input" name="contact" maxlength="80" placeholder="z. B. Frau Muster" /></label>
          <label class="field"><span>E-Mail</span><input class="input" name="email" type="email" maxlength="120" /></label>
          <label class="field"><span>Telefon</span><input class="input" name="phone" maxlength="40" /></label>
          <label class="field"><span>Port</span><input class="input" name="port" type="number" min="1024" max="65535" placeholder="automatisch" /></label>
          <label class="field full"><span>Interne Notiz</span><input class="input" name="note" maxlength="1000" placeholder="z. B. Angebot vom …, Ansprechpartner Technik …" /></label></div>
        <hr class="sep" style="margin-top:4px" />
        <label class="check"><input type="checkbox" name="lic" ${ov.keyPresent ? 'checked' : 'disabled'} /><span>Lizenz direkt ausstellen<small>${ov.keyPresent ? 'Ohne Lizenz läuft der Bereich als Testversion (max. 10 Teilnehmer).' : 'Der private Lizenzschlüssel ist noch nicht hinterlegt.'}</small></span></label>
        <div id="ntLic">${licenseFields('l_')}</div>
        <label class="check"><input type="checkbox" name="sendMail" ${canMail && ov.autoWelcome ? 'checked' : ''} ${canMail ? '' : 'disabled'} /><span>Zugangsdaten per E-Mail an den Kunden senden<small>${canMail ? 'Enthält Adressen, Admin-Code und eine kurze Anleitung (Vorlage „Zugangsdaten“).' : 'Der E-Mail-Versand ist noch nicht eingerichtet (Einstellungen → E-Mail-Versand).'}</small></span></label>
        <p class="err" id="ntErr"></p></form>`,
      foot: '<button class="btn" data-close>Abbrechen</button><button class="btn primary" id="ntSave">Kunde anlegen</button>',
    });
    const f = $('#ntForm', m);
    const lic = f.querySelector('[name=lic]');
    const sync = () => { $('#ntLic', m).hidden = !lic.checked; };
    lic.addEventListener('change', sync); sync();
    const submit = async () => {
      const v = form(f);
      if (!v.name.trim()) { $('#ntErr', m).textContent = 'Bitte einen Namen angeben.'; return; }
      if (v.sendMail && !v.email) { $('#ntErr', m).textContent = 'Für den E-Mail-Versand bitte eine E-Mail-Adresse angeben.'; return; }
      const body = { name: v.name, contact: v.contact, email: v.email, phone: v.phone, note: v.note, port: v.port || undefined, sendMail: !!v.sendMail };
      if (lic.checked) body.license = { issue: true, edition: v.l_edition, max: v.l_max || undefined, expires: v.l_expires || undefined };
      try {
        const r = await busy($('#ntSave', m), () => api('/tenants', { body }));
        const t = r.tenant;
        modal({
          title: `${t.name} ist angelegt`, sub: 'Der Bereich startet gerade und ist in wenigen Sekunden erreichbar.',
          body: `<dl class="kv"><dt>Teilnehmer</dt><dd>${esc(t.url)}</dd><dt>Admin-Bereich</dt><dd>${esc(t.adminUrl)}</dd>
            <dt>Lizenz</dt><dd>${r.license ? `${esc(r.license.edition)} · Nr. ${esc(r.license.id)} · bis ${esc(fmtDay(r.license.expires))}` : 'Testversion (max. 10 Teilnehmer)'}</dd>
            ${r.mail ? `<dt>E-Mail</dt><dd>${r.mail.ok ? `<span class="ok">Zugangsdaten an ${esc(r.mail.to)} versendet</span>` : `<span style="color:var(--red)">Nicht versendet: ${esc(r.mail.error)}</span>`}</dd>` : ''}</dl>
            <hr class="sep" />${codeBox(r.adminCode, 'Admin-Code für den Kunden')}`,
          foot: `<button class="btn" data-go="tenants/${esc(t.id)}">Kunde öffnen</button><button class="btn primary" data-close>Fertig</button>`,
        });
        onClose = () => { if (location.hash !== '#tenants') go('tenants'); };
      } catch (err) { $('#ntErr', m).textContent = err.message; }
    };
    $('#ntSave', m).addEventListener('click', submit);
    f.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
    onClose = () => { if (location.hash === '#tenants/new') history.replaceState(null, '', '#tenants'); };
  }

  let openTenantId = null;
  let tenantRefresh = null;
  async function openTenant(id) {
    let t = ov.tenants.find((x) => x.id === id);
    if (!t) { toast('Kunde nicht gefunden', true); history.replaceState(null, '', '#tenants'); return; }
    openTenantId = id;
    let qr = '';
    try { qr = (await api(`/tenants/${id}/qr`)).dataUrl; } catch (_) { /* */ }
    const m = modal({
      title: t.name, sub: '<span id="tdPills"></span>', wide: true,
      tabs: [{ id: 'info', label: 'Übersicht' }, { id: 'contact', label: 'Kontakt' }, { id: 'lic', label: 'Lizenz' }, { id: 'mail', label: 'E-Mail' }, { id: 'log', label: 'Server-Protokoll' }],
      body: `
        <section data-pane="info"><div class="detail"><dl class="kv" id="tdKv"></dl><div class="qr">${qr ? `<img src="${qr}" alt="QR-Code Teilnehmer" /><small>QR-Code für Teilnehmer</small>` : ''}</div></div>
          <div class="actions" id="tdActions"></div><div id="tdOut"></div></section>
        <section data-pane="contact" hidden><form id="tdContact"><div class="grid">
          <label class="field full"><span>Firma / Kunde</span><input class="input" name="name" maxlength="80" /></label>
          <label class="field"><span>Ansprechpartner</span><input class="input" name="contact" maxlength="80" /></label>
          <label class="field"><span>E-Mail</span><input class="input" name="email" type="email" maxlength="120" /></label>
          <label class="field"><span>Telefon</span><input class="input" name="phone" maxlength="40" /></label>
          <label class="field"><span>Angelegt</span><input class="input" disabled id="tdCreated" /></label>
          <label class="field full"><span>Interne Notiz</span><textarea class="input" name="note" rows="3" maxlength="1000"></textarea></label></div>
          <div class="form-foot"><button class="btn primary" type="submit">Speichern</button><span class="ok" id="tdSaved"></span></div></form>
          <hr class="sep" /><h4 style="font-weight:400;margin:0 0 4px">Datenschutz</h4>
          <p class="dim" style="font-size:13.5px">Auskunft nach Art. 15 DSGVO: alle in dieser Verwaltung zum Kunden gespeicherten Daten als Datei.</p>
          <div class="actions" style="margin-top:8px"><button class="btn sm" id="tdExport">Datenauskunft herunterladen</button><button class="btn sm danger" id="tdDelete">Kunde entfernen</button></div></section>
        <section data-pane="lic" hidden><div id="tdLicNow"></div><hr class="sep" />
          <form id="tdLic"><h4 style="font-weight:400;margin:0 0 10px">Neue Lizenz ausstellen</h4>${licenseFields()}
          <label class="check"><input type="checkbox" name="sendMail" /><span>Lizenz per E-Mail an den Kunden senden</span></label>
          <div class="form-foot"><button class="btn primary" type="submit" ${ov.keyPresent ? '' : 'disabled'}>Ausstellen und einspielen</button>${ov.keyPresent ? '' : '<span class="hint">Privater Lizenzschlüssel fehlt.</span>'}</div></form></section>
        <section data-pane="mail" hidden><div id="tdMailState"></div>
          <div class="stack" style="gap:10px">
            <div class="step"><div><b style="font-weight:400">Zugangsdaten erneut senden</b><div class="hint">Erzeugt einen neuen Admin-Code (der alte wird ungültig) und sendet Adressen und Code.</div></div><button class="btn sm" data-mail="zugang">Senden</button></div>
            <div class="step"><div><b style="font-weight:400">Lizenz senden</b><div class="hint">Lizenzdaten und Lizenzdatei als Anhang.</div></div><button class="btn sm" data-mail="lizenz">Senden</button></div>
          </div><hr class="sep" />
          <form id="tdFree"><h4 style="font-weight:400;margin:0 0 10px">Individuelle Nachricht</h4>
            <label class="field"><span>Betreff</span><input class="input" name="subject" maxlength="200" /></label>
            <label class="field"><span>Nachricht</span><textarea class="input" name="body" rows="7"></textarea><small>Anrede, Grußformel und Signatur werden automatisch ergänzt.</small></label>
            <div class="form-foot"><button class="btn" type="button" id="tdFreePrev">Vorschau</button><button class="btn primary" type="submit">Senden</button></div></form></section>
        <section data-pane="log" hidden><div class="logbox" id="tdLog">Lädt …</div><div class="actions"><button class="btn sm" id="tdLogReload">Aktualisieren</button></div></section>`,
      foot: '<button class="btn primary" data-close>Schließen</button>',
    });
    onClose = () => { openTenantId = null; tenantRefresh = null; if (location.hash.startsWith('#tenants/')) history.replaceState(null, '', '#tenants'); };
    $$('.tabs button', m).forEach((b) => b.addEventListener('click', () => {
      $$('.tabs button', m).forEach((x) => x.classList.toggle('on', x === b));
      $$('[data-pane]', m).forEach((p) => { p.hidden = p.dataset.pane !== b.dataset.tab; });
      if (b.dataset.tab === 'log') loadLog();
    }));
    const loadLog = async () => { try { $('#tdLog', m).textContent = (await api(`/tenants/${id}/log`)).log || '(leer)'; const lb = $('#tdLog', m); lb.scrollTop = lb.scrollHeight; } catch (err) { $('#tdLog', m).textContent = err.message; } };
    $('#tdLogReload', m).addEventListener('click', loadLog);

    const fillContact = () => { const f = $('#tdContact', m); ['name', 'contact', 'email', 'phone', 'note'].forEach((k) => { f.elements[k].value = t[k] || ''; }); $('#tdCreated', m).value = fmtTs(t.createdAt); };
    fillContact();
    tenantRefresh = (nt) => {
      t = nt;
      if (!$('#tdKv', m)) return;
      $('.modal-head h3', m).textContent = t.name;
      $('#tdPills', m).innerHTML = `${statusPill(t)} ${licPill(t.license)}`;
      const l = t.license;
      $('#tdKv', m).innerHTML = `
        <dt>Teilnehmer</dt><dd><a href="${esc(t.url)}" target="_blank" rel="noopener noreferrer">${esc(t.url)}</a></dd>
        <dt>Admin-Bereich</dt><dd><a href="${esc(t.adminUrl)}" target="_blank" rel="noopener noreferrer">${esc(t.adminUrl)}</a></dd>
        <dt>In der App</dt><dd class="mono">${esc(t.url.replace(/^https?:\/\//, ''))}</dd>
        <dt>Veranstaltung</dt><dd>${esc(t.event || '–')}</dd>
        <dt>Online</dt><dd>${t.running ? `${t.online} Teilnehmer${t.participants != null ? ` · ${t.participants} registriert` : ''}` : '–'}</dd>
        <dt>Letzte Sicherung</dt><dd>${t.lastBackupAt ? ago(t.lastBackupAt) : '–'}</dd>
        <dt>Lizenz</dt><dd>${l ? (l.valid ? `${esc(l.edition)} · Nr. ${esc(l.id)}${l.max ? ` · max. ${l.max}` : ''} · bis ${esc(fmtDay(l.expires))}` : esc(l.error)) : 'Testversion (max. 10 Teilnehmer)'}</dd>
        ${t.lastError ? `<dt>Fehler</dt><dd style="color:var(--red)">${esc(t.lastError)}</dd>` : ''}`;
      $('#tdActions', m).innerHTML = `${t.enabled ? '<button class="btn sm" data-act="restart">Neu starten</button><button class="btn sm" data-act="stop">Stoppen</button>' : '<button class="btn sm primary" data-act="start">Starten</button>'}
        <button class="btn sm" data-act="code">Neuen Admin-Code vergeben</button>`;
      $('#tdLicNow', m).innerHTML = l
        ? `<dl class="kv"><dt>Lizenznehmer</dt><dd>${esc(l.licensee || '–')}</dd><dt>Nr.</dt><dd class="mono">${esc(l.id || '–')}</dd><dt>Edition</dt><dd>${esc(l.edition || '–')}</dd><dt>Teilnehmer</dt><dd>${l.max ? 'bis ' + l.max : 'unbegrenzt'}</dd><dt>Gültig bis</dt><dd>${esc(fmtDay(l.expires))} ${l.expires ? daysPill(Math.ceil((new Date(l.expires + 'T23:59:59') - Date.now()) / 86400000)) : ''}</dd>${l.valid ? '' : `<dt>Status</dt><dd style="color:var(--red)">${esc(l.error)}</dd>`}</dl>
           <div class="actions"><button class="btn sm danger" id="tdLicRemove">Lizenz entfernen</button></div>`
        : '<p class="dim" style="margin:0">Keine Lizenz eingespielt – der Bereich läuft als Testversion mit max. 10 Teilnehmern.</p>';
      const rm = $('#tdLicRemove', m);
      if (rm) rm.onclick = async () => {
        if (!await ask({ title: 'Lizenz entfernen?', text: 'Der Bereich läuft danach als Testversion (max. 10 Teilnehmer) und startet kurz neu.', label: 'Entfernen', danger: true })) return;
        try { await api(`/tenants/${id}/license`, { body: { remove: true } }); toast('Lizenz entfernt'); } catch (err) { fail(err); }
      };
      $('#tdMailState', m).innerHTML = !ov.mailConfigured ? '<div class="notice"><span>Der E-Mail-Versand ist noch nicht eingerichtet.</span><button class="btn sm" data-go="settings/mail">Einrichten</button></div>'
        : !t.email ? '<div class="notice"><span>Für diesen Kunden ist keine E-Mail-Adresse hinterlegt (Reiter „Kontakt“).</span></div>'
          : `<p class="dim" style="font-size:13.5px">Empfänger: <b style="color:var(--ink);font-weight:400">${esc(t.email)}</b>${t.lastMailAt ? ` · zuletzt angeschrieben ${ago(t.lastMailAt)}` : ''}</p>`;
      $$('[data-mail], #tdFree button', m).forEach((b) => { b.disabled = !ov.mailConfigured || !t.email; });
    };
    tenantRefresh(t);

    $('#tdActions', m).addEventListener('click', async (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const act = b.dataset.act;
      try {
        if (act === 'code') {
          const canMail = ov.mailConfigured && t.email;
          if (!await ask({ title: 'Neuen Admin-Code vergeben?', text: `Der bisherige Code funktioniert danach nicht mehr, der Bereich startet kurz neu.${canMail ? ` Der neue Code wird zusätzlich an ${esc(t.email)} gesendet.` : ''}`, label: 'Neuen Code vergeben' })) return;
          const r = await busy(b, () => api(`/tenants/${id}/admin-code`, { body: { sendMail: !!canMail } }));
          $('#tdOut', m).innerHTML = '<hr class="sep" />' + codeBox(r.adminCode, 'Neuer Admin-Code');
          mailResult(r.mail);
        } else {
          if (act === 'stop' && !await ask({ title: 'Bereich stoppen?', text: 'Alle Teilnehmer verlieren die Verbindung, bis der Bereich wieder gestartet wird. Die Daten bleiben erhalten.', label: 'Stoppen', danger: true })) return;
          await busy(b, () => api(`/tenants/${id}/${act}`, { method: 'POST' }));
          toast({ start: 'Bereich wird gestartet', stop: 'Bereich gestoppt', restart: 'Bereich wird neu gestartet' }[act]);
        }
      } catch (err) { fail(err); }
    });
    $('#tdContact', m).addEventListener('submit', async (e) => {
      e.preventDefault();
      try { const r = await api(`/tenants/${id}`, { method: 'PUT', body: form(e.target) }); t = r.tenant; $('#tdSaved', m).textContent = 'Gespeichert'; setTimeout(() => { const s = $('#tdSaved', m); if (s) s.textContent = ''; }, 2500); tenantRefresh(t); } catch (err) { fail(err); }
    });
    $('#tdExport', m).addEventListener('click', async () => {
      try { const r = await api(`/tenants/${id}/export`); download(`Datenauskunft_${t.name.replace(/[^\wÄÖÜäöüß-]+/g, '_')}.json`, JSON.stringify(r, null, 2), 'application/json'); } catch (err) { fail(err); }
    });
    $('#tdDelete', m).addEventListener('click', async () => {
      const ok = await ask({ title: 'Kunde entfernen?', text: 'Der Bereich wird gestoppt. Die Daten werden nicht gelöscht, sondern in den Papierkorb-Ordner auf dem Server verschoben.', label: 'Entfernen', danger: true, typeToConfirm: t.name });
      if (!ok) return;
      try { await api(`/tenants/${id}/delete`, { body: { confirm: ok } }); closeModal(); toast('Kunde entfernt'); } catch (err) { fail(err); }
    });
    $('#tdLic', m).addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = form(e.target);
      try {
        const r = await busy(e.submitter || $('#tdLic button[type=submit]', m), () => api(`/tenants/${id}/license`, { body: { edition: v.edition, max: v.max || undefined, expires: v.expires || undefined, sendMail: !!v.sendMail } }));
        toast(`Lizenz ${r.license.id} ausgestellt – der Bereich startet neu`); mailResult(r.mail); e.target.reset();
      } catch (err) { fail(err); }
    });
    $$('[data-mail]', m).forEach((b) => b.addEventListener('click', async () => {
      try {
        if (b.dataset.mail === 'zugang') {
          if (!await ask({ title: 'Zugangsdaten senden?', text: `Dabei wird ein neuer Admin-Code erzeugt; der bisherige Code wird ungültig und der Bereich startet kurz neu. Empfänger: ${esc(t.email)}`, label: 'Neuen Code erzeugen und senden' })) return;
          const r = await busy(b, () => api(`/tenants/${id}/admin-code`, { body: { sendMail: true, template: 'zugang' } }));
          mailResult(r.mail);
        } else {
          const r = await busy(b, () => api(`/tenants/${id}/mail`, { body: { template: 'lizenz' } }));
          mailResult(r.mail);
        }
      } catch (err) { fail(err); }
    }));
    $('#tdFreePrev', m).addEventListener('click', async () => {
      const v = form($('#tdFree', m));
      try { const r = await api('/mail/preview', { body: { template: 'frei', tenantId: id, subject: v.subject || '(ohne Betreff)', body: `Guten Tag {{anrede_name}},\n\n${v.body}` } }); showPreview(r); } catch (err) { fail(err); }
    });
    $('#tdFree', m).addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = form(e.target);
      try { const r = await api(`/tenants/${id}/mail`, { body: { template: 'frei', subject: v.subject, body: `Guten Tag {{anrede_name}},\n\n${v.body}` } }); mailResult(r.mail); if (r.mail.ok) e.target.reset(); } catch (err) { fail(err); }
    });
  }


  // ------------------------------------------------ Lizenzen
  function viewLicenses(el, sub) {
    el.innerHTML = `<div class="page-head"><div><h1>Lizenzen</h1><p>Alle ausgestellten Lizenzen – für Cloud-Kunden und für die Windows-Version.</p></div></div>
      <div id="lWarn"></div>
      <div class="toolbar"><label class="search">${icon('i-search')}<input class="input" id="lSearch" placeholder="Nr., Lizenznehmer, E-Mail …" /></label>
        <div class="seg" id="lFilter"><button data-f="all" class="on">Alle</button><button data-f="cloud">Cloud</button><button data-f="win">Windows</button><button data-f="soon">Läuft bald ab</button></div></div>
      <div class="table-wrap" id="lTable"></div>`;
    $('#barRight').innerHTML = `<button class="btn primary" id="newLic">${icon('i-plus')}Neue Lizenz</button>`;
    let data = { licenses: [] };
    let filter = 'all';
    $('#lFilter').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; filter = b.dataset.f; $$('#lFilter button').forEach((x) => x.classList.toggle('on', x === b)); draw(); });
    $('#lSearch').addEventListener('input', draw);
    function draw() {
      const q = $('#lSearch').value.trim().toLowerCase();
      const ls = data.licenses.filter((l) => (filter === 'all' || (filter === 'cloud' && l.tenantId) || (filter === 'win' && !l.tenantId) || (filter === 'soon' && l.daysLeft != null && l.daysLeft <= 60 && !l.revoked))
        && (!q || [l.id, l.licensee, l.email, l.edition, l.tenantName].join(' ').toLowerCase().includes(q)));
      $('#lWarn').innerHTML = data.keyPresent ? '' : '<div class="notice"><span>Der private Lizenzschlüssel ist noch nicht hinterlegt. Ohne ihn können keine Lizenzen erstellt werden.</span><button class="btn sm" data-go="settings/server">Hinterlegen</button></div>';
      $('#lTable').innerHTML = !data.licenses.length ? '<div class="empty"><b>Noch keine Lizenzen</b>Erstelle mit „Neue Lizenz“ eine Lizenz für die Windows-Version oder lege einen Kunden mit Lizenz an.</div>'
        : !ls.length ? '<div class="empty">Keine Treffer.</div>'
          : `<table><thead><tr><th>Nr.</th><th>Lizenznehmer</th><th class="hide-m">Edition</th><th class="hide-m">Teilnehmer</th><th class="hide-m">Ausgestellt</th><th>Gültig bis</th><th class="hide-m">Einsatz</th><th></th></tr></thead><tbody>
            ${ls.map((l) => `<tr data-id="${esc(l.id)}"><td class="mono">${esc(l.id)}</td><td><div class="t-name">${esc(l.licensee)}</div><div class="sub">${esc(l.email || '–')}</div></td>
              <td class="hide-m">${esc(l.edition)}</td><td class="hide-m">${l.max ? 'bis ' + l.max : 'unbegrenzt'}</td><td class="hide-m">${esc(fmtDay(l.issued))}</td>
              <td>${esc(fmtDay(l.expires))}<div>${l.revoked ? '<span class="pill bad">zurückgezogen</span>' : l.daysLeft != null && l.daysLeft <= 60 ? daysPill(l.daysLeft) : ''}</div></td>
              <td class="hide-m">${l.tenantId ? `<span class="pill blue">Cloud</span><div class="sub">${esc(l.tenantName || 'entfernt')}</div>` : '<span class="pill">Windows</span>'}</td>
              <td class="act">${l.hasKey ? `<button class="btn sm" data-a="key">Schlüssel</button> <button class="btn sm" data-a="mail" ${data.mailConfigured ? '' : 'disabled title="E-Mail-Versand nicht eingerichtet"'}>Senden</button>` : '<span class="hint">älterer Eintrag</span>'} <button class="btn sm ghost" data-a="revoke" title="${l.revoked ? 'Wieder als aktiv markieren' : 'Als zurückgezogen markieren'}">${l.revoked ? 'Aktivieren' : 'Zurückziehen'}</button></td></tr>`).join('')}</tbody></table>`;
    }
    $('#lTable').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      const id = b.closest('tr').dataset.id;
      const l = data.licenses.find((x) => x.id === id);
      try {
        if (b.dataset.a === 'key') {
          const r = await api(`/licenses/${id}/key`);
          modal({ title: `Lizenz ${id}`, sub: esc(l.licensee), body: `<div class="keybox">${esc(r.key)}</div>`, foot: `<button class="btn" id="kDl">Als .emlicense herunterladen</button><button class="btn primary" data-copy="${esc(r.key)}">Kopieren</button>` });
          $('#kDl').addEventListener('click', () => download(r.file, r.key + '\n'));
        } else if (b.dataset.a === 'mail') {
          const m = modal({ title: 'Lizenz per E-Mail senden', sub: `Nr. ${esc(id)} · ${esc(l.licensee)}`, body: `<label class="field"><span>Empfänger</span><input class="input" id="lmTo" type="email" value="${esc(l.email || '')}" autofocus /></label><p class="hint">Vorlage „Lizenzschlüssel“, die Lizenzdatei wird angehängt.</p>`, foot: '<button class="btn" data-close>Abbrechen</button><button class="btn primary" id="lmSend">Senden</button>' });
          $('#lmSend', m).addEventListener('click', async () => { try { const r = await busy($('#lmSend', m), () => api(`/licenses/${id}/mail`, { body: { to: $('#lmTo', m).value } })); mailResult(r.mail); if (r.mail.ok) closeModal(); } catch (err) { fail(err); } });
        } else if (b.dataset.a === 'revoke') {
          if (!l.revoked && !await ask({ title: 'Lizenz als zurückgezogen markieren?', text: 'Das ist eine Markierung für deine Übersicht (z. B. nach Kündigung) und stoppt automatische Erinnerungen. Eine bereits ausgelieferte Lizenzdatei bleibt technisch bis zum Ablaufdatum gültig.', label: 'Markieren' })) return;
          await api(`/licenses/${id}/revoke`, { method: 'POST' });
          load();
        }
      } catch (err) { fail(err); }
    });
    const load = async () => { try { data = await api('/licenses'); draw(); } catch (err) { fail(err); } };
    const create = () => {
      const m = modal({
        title: 'Neue Lizenz', sub: 'Für die Windows-Version oder zum manuellen Einspielen.',
        body: `<form id="nlForm"><div class="grid"><label class="field full"><span>Lizenznehmer (Firma) *</span><input class="input" name="name" maxlength="120" required autofocus /></label>
          <label class="field full"><span>E-Mail</span><input class="input" name="email" type="email" maxlength="120" /><small>Für Versand und automatische Ablauf-Erinnerungen.</small></label></div>${licenseFields()}
          <label class="check"><input type="checkbox" name="sendMail" ${data.mailConfigured ? 'checked' : 'disabled'} /><span>Lizenz per E-Mail senden<small>${data.mailConfigured ? 'Vorlage „Lizenzschlüssel“ mit Lizenzdatei im Anhang.' : 'E-Mail-Versand ist noch nicht eingerichtet.'}</small></span></label>
          <p class="err" id="nlErr"></p></form>`,
        foot: `<button class="btn" data-close>Abbrechen</button><button class="btn primary" id="nlSave" ${data.keyPresent ? '' : 'disabled'}>Lizenz erstellen</button>`,
      });
      onClose = () => { if (location.hash === '#licenses/new') history.replaceState(null, '', '#licenses'); };
      const submit = async () => {
        const v = form($('#nlForm', m));
        if (v.sendMail && !v.email) { $('#nlErr', m).textContent = 'Für den Versand bitte eine E-Mail-Adresse angeben.'; return; }
        try {
          const r = await busy($('#nlSave', m), () => api('/licenses', { body: { name: v.name, email: v.email, edition: v.edition, max: v.max || undefined, expires: v.expires || undefined, sendMail: !!v.sendMail } }));
          mailResult(r.mail);
          modal({ title: 'Lizenz erstellt', sub: `Nr. ${esc(r.data.id)} · ${esc(r.data.licensee)}`, body: `<div class="keybox">${esc(r.key)}</div>${r.mail ? `<p class="${r.mail.ok ? 'ok' : 'err'}" style="margin:0">${r.mail.ok ? `Per E-Mail an ${esc(r.mail.to)} gesendet.` : `E-Mail nicht versendet: ${esc(r.mail.error)}`}</p>` : ''}`, foot: `<button class="btn" id="kDl">Als .emlicense herunterladen</button><button class="btn" data-copy="${esc(r.key)}">Kopieren</button><button class="btn primary" data-close>Fertig</button>` });
          $('#kDl').addEventListener('click', () => download(r.file, r.key + '\n'));
          load();
        } catch (err) { $('#nlErr', m).textContent = err.message; }
      };
      $('#nlSave', m).addEventListener('click', submit);
      $('#nlForm', m).addEventListener('submit', (e) => { e.preventDefault(); submit(); });
    };
    $('#newLic').addEventListener('click', create);
    load().then(() => { if (sub === 'new') create(); });
  }

  // ------------------------------------------------ E-Mails
  function viewMails(el, sub) {
    const tab = sub === 'templates' ? 'templates' : 'log';
    el.innerHTML = `<div class="page-head"><div><h1>E-Mails</h1><p>Versandprotokoll und Vorlagen für automatische und manuelle Nachrichten.</p></div></div>
      <div class="settings-nav"><button data-t="log" class="${tab === 'log' ? 'on' : ''}">Versandprotokoll</button><button data-t="templates" class="${tab === 'templates' ? 'on' : ''}">Vorlagen</button></div><div id="mBody"></div>`;
    $('.settings-nav', el).addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) go('mails', b.dataset.t === 'log' ? '' : b.dataset.t); });
    if (tab === 'log') mailLog($('#mBody')); else mailTemplates($('#mBody'));
  }
  async function mailLog(el) {
    try {
      const [r, s] = await Promise.all([api('/mails'), api('/mail')]);
      el.innerHTML = `${s.configured ? '' : '<div class="notice"><span>Der E-Mail-Versand ist noch nicht eingerichtet.</span><button class="btn sm" data-go="settings/mail">Einrichten</button></div>'}
        <div class="table-wrap">${r.mails.length ? `<table><thead><tr><th>Zeitpunkt</th><th>Empfänger</th><th>Betreff</th><th class="hide-m">Anlass</th><th>Status</th></tr></thead><tbody>
          ${r.mails.map((x) => `<tr><td style="white-space:nowrap">${fmtTs(x.at)}</td><td>${esc(x.to)}</td><td>${esc(x.subject || '–')}</td><td class="hide-m">${esc(x.context || '')}</td><td>${x.queued ? `<span class="pill warn">wird zugestellt</span><div class="sub">${esc(x.error)}</div>` : x.ok ? '<span class="pill on">zugestellt</span>' : `<span class="pill bad" title="${esc(x.error)}">fehlgeschlagen</span><div class="sub">${esc(x.error)}</div>`}</td></tr>`).join('')}</tbody></table>` : '<div class="empty"><b>Noch keine E-Mails versendet</b></div>'}</div>
        <p class="hint" style="margin-top:10px">Einträge werden nach ${r.days} Tagen automatisch gelöscht (Einstellungen → Datenschutz).</p>`;
    } catch (err) { fail(err); }
  }
  const VARS = {
    zugang: ['kunde', 'anrede_name', 'teilnehmer_url', 'admin_url', 'admin_code', 'lizenz_zeile', 'firma'],
    lizenz: ['anrede_name', 'lizenznehmer', 'lizenz_nr', 'edition', 'max_teilnehmer', 'gueltig_bis', 'lizenzschluessel', 'kunde', 'firma'],
    admincode: ['kunde', 'anrede_name', 'admin_url', 'admin_code', 'firma'],
    erinnerung: ['anrede_name', 'lizenznehmer', 'lizenz_nr', 'edition', 'gueltig_bis', 'tage', 'kunde', 'firma'],
    frei: ['kunde', 'anrede_name', 'firma'],
  };
  async function mailTemplates(el) {
    let r;
    try { r = await api('/mail'); } catch (err) { fail(err); return; }
    let cur = r.templates[0].id;
    el.innerHTML = `<div class="cols" style="grid-template-columns:minmax(0,260px) minmax(0,1fr)"><div class="tpl-list" id="tplList"></div><div class="card" id="tplEd"></div></div>`;
    const list = () => { $('#tplList').innerHTML = r.templates.map((t) => `<button data-id="${t.id}" class="${t.id === cur ? 'on' : ''}"><b>${esc(t.label)}</b><small>${t.custom ? 'angepasst' : 'Standard'}</small></button>`).join(''); };
    const edit = () => {
      const t = r.templates.find((x) => x.id === cur);
      $('#tplEd').innerHTML = `<h2>${esc(t.label)}</h2><p>${esc(t.hint)}</p>
        <label class="field"><span>Betreff</span><input class="input" id="tSub" value="${esc(t.subject)}" maxlength="200" /></label>
        <label class="field"><span>Text</span><textarea class="input" id="tBody" rows="16">${esc(t.body)}</textarea><small>Grußformel und Signatur (aus „Unternehmen“) werden automatisch ergänzt. Zeilen im Format „Bezeichnung: Wert“ erscheinen als Tabelle.</small></label>
        <div class="hint" style="margin-bottom:6px">Platzhalter einfügen:</div><div class="vars">${(VARS[t.id] || []).map((v) => `<button type="button" data-v="${v}">{{${v}}}</button>`).join('')}</div>
        <div class="form-foot"><button class="btn primary" id="tSave">Speichern</button><button class="btn" id="tPrev">Vorschau</button>${t.custom ? '<button class="btn ghost" id="tReset">Auf Standard zurücksetzen</button>' : ''}</div>`;
      $$('.vars button', $('#tplEd')).forEach((b) => b.addEventListener('click', () => {
        const ta = $('#tBody'); const p = ta.selectionStart; const ins = `{{${b.dataset.v}}}`;
        ta.value = ta.value.slice(0, p) + ins + ta.value.slice(ta.selectionEnd); ta.focus(); ta.selectionStart = ta.selectionEnd = p + ins.length;
      }));
      $('#tSave').addEventListener('click', async () => { try { const x = await api(`/mail/templates/${cur}`, { method: 'PUT', body: { subject: $('#tSub').value, body: $('#tBody').value } }); Object.assign(t, x.template); toast('Vorlage gespeichert'); list(); edit(); } catch (err) { fail(err); } });
      $('#tPrev').addEventListener('click', async () => {
        try {
          const x = await api('/mail/preview', { body: { template: cur, subject: $('#tSub').value, body: $('#tBody').value } });
          showPreview({ subject: `${x.subject} (mit Beispieldaten)`, html: x.html });
        } catch (err) { fail(err); }
      });
      const rs = $('#tReset');
      if (rs) rs.addEventListener('click', async () => { if (!await ask({ title: 'Vorlage zurücksetzen?', text: 'Deine Änderungen an dieser Vorlage gehen verloren.', label: 'Zurücksetzen', danger: true })) return; try { const x = await api(`/mail/templates/${cur}`, { method: 'PUT', body: { reset: true } }); Object.assign(t, x.template); toast('Vorlage zurückgesetzt'); list(); edit(); } catch (err) { fail(err); } });
    };
    $('#tplList').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; cur = b.dataset.id; list(); edit(); });
    list(); edit();
  }

  // ------------------------------------------------ Protokoll
  async function viewAudit(el) {
    el.innerHTML = `<div class="page-head"><div><h1>Protokoll</h1><p>Alle Anmeldungen und Änderungen in dieser Verwaltung.</p></div></div>
      <div class="toolbar"><label class="search">${icon('i-search')}<input class="input" id="aSearch" placeholder="Aktion, Kunde, IP …" /></label></div><div class="table-wrap" id="aTable"></div><p class="hint" id="aHint" style="margin-top:10px"></p>`;
    let r;
    try { r = await api('/audit'); } catch (err) { fail(err); return; }
    const draw = () => {
      const q = $('#aSearch').value.trim().toLowerCase();
      const es = r.entries.filter((e) => !q || [e.action, e.detail, e.ip].join(' ').toLowerCase().includes(q));
      $('#aTable').innerHTML = es.length ? `<table><thead><tr><th>Zeitpunkt</th><th>Aktion</th><th>Details</th><th class="hide-m">IP-Adresse</th></tr></thead><tbody>
        ${es.map((e) => `<tr><td style="white-space:nowrap">${fmtTs(e.at)}</td><td>${/fehlgeschlagen/.test(e.action) ? `<span style="color:var(--red)">${esc(e.action)}</span>` : esc(e.action)}</td><td class="dim">${esc(e.detail)}</td><td class="hide-m mono">${esc(e.ip || 'System')}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Keine Einträge.</div>';
    };
    $('#aSearch').addEventListener('input', draw);
    $('#aHint').textContent = `Es werden die letzten 500 Einträge angezeigt. Einträge werden nach ${r.days} Tagen automatisch gelöscht.`;
    draw();
  }

  // ------------------------------------------------ Einstellungen
  const SETTINGS_TABS = [['company', 'Unternehmen'], ['mail', 'E-Mail-Versand'], ['auto', 'Automatik'], ['server', 'Server & Lizenzschlüssel'], ['security', 'Sicherheit'], ['privacy', 'Datenschutz']];
  async function viewSettings(el, sub) {
    const tab = SETTINGS_TABS.some(([k]) => k === sub) ? sub : 'company';
    el.innerHTML = `<div class="page-head"><div><h1>Einstellungen</h1></div></div>
      <div class="settings-nav">${SETTINGS_TABS.map(([k, l]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div><div id="sBody"><p class="dim">Lädt …</p></div>`;
    $('.settings-nav', el).addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) go('settings', b.dataset.t); });
    let s; let mail;
    try { [s, mail] = await Promise.all([api('/settings'), api('/mail')]); } catch (err) { fail(err); return; }
    const body = $('#sBody');
    const saved = (id) => { const x = $(id); if (x) { x.textContent = 'Gespeichert'; setTimeout(() => { x.textContent = ''; }, 2500); } };
    const ms = mail.settings;

    if (tab === 'company') {
      const c = s.company;
      body.innerHTML = `<div class="cols"><form class="card" id="coForm"><h2>Unternehmen</h2><p>Erscheint als Absender, in der Signatur jeder E-Mail und in Datenauskünften.</p>
        <div class="grid"><label class="field full"><span>Firma</span><input class="input" name="name" value="${esc(c.name)}" /></label>
        <label class="field full"><span>Inhaber / Ansprechpartner (Grußformel)</span><input class="input" name="owner" value="${esc(c.owner)}" /></label>
        <label class="field full"><span>Straße und Hausnummer</span><input class="input" name="street" value="${esc(c.street)}" /></label>
        <label class="field"><span>PLZ</span><input class="input" name="zip" value="${esc(c.zip)}" /></label><label class="field"><span>Ort</span><input class="input" name="city" value="${esc(c.city)}" /></label>
        <label class="field"><span>E-Mail</span><input class="input" type="email" name="email" value="${esc(c.email)}" /></label><label class="field"><span>Telefon</span><input class="input" name="phone" value="${esc(c.phone)}" /></label>
        <label class="field full"><span>Website</span><input class="input" name="web" value="${esc(c.web)}" placeholder="z. B. eventmanager.mosi-media.de" /></label></div>
        <div class="form-foot"><button class="btn primary">Speichern</button><span class="ok" id="coOk"></span></div></form>
        <div class="card"><h2>Vorschau der Signatur</h2><p>So endet jede E-Mail an Kunden.</p><div class="keybox" style="font-family:inherit;font-size:13.5px;white-space:pre-line" id="sigPrev"></div></div></div>`;
      const sig = () => { const v = form($('#coForm')); $('#sigPrev').textContent = `Mit freundlichen Grüßen\n${v.owner || v.name}\n\n${[v.name, v.owner, v.street, [v.zip, v.city].filter(Boolean).join(' '), v.phone ? 'Tel. ' + v.phone : '', v.email, v.web].filter(Boolean).join(' · ')}`; };
      $('#coForm').addEventListener('input', sig); sig();
      $('#coForm').addEventListener('submit', async (e) => { e.preventDefault(); try { await api('/settings', { method: 'PUT', body: { company: form(e.target) } }); saved('#coOk'); session.company = form(e.target).name; $('#coName').textContent = session.company; } catch (err) { fail(err); } });
    }

    if (tab === 'mail') {
      const meth = ['smtp', 'direct'].includes(ms.method) ? ms.method : 'php';
      const php = meth === 'php';
      body.innerHTML = `<div class="cols"><form class="card" id="smtpForm"><h2>Versandweg</h2><p>Wie die Verwaltung E-Mails verschickt.</p>
        <div class="seg" id="mMethod" style="margin-bottom:18px;flex-wrap:wrap"><button type="button" data-m="direct" class="${meth === 'direct' ? 'on' : ''}">Direkt vom Server</button><button type="button" data-m="php" class="${php ? 'on' : ''}">Über Website (PHP)</button><button type="button" data-m="smtp" class="${meth === 'smtp' ? 'on' : ''}">SMTP-Server</button></div>
        <input type="hidden" name="method" value="${meth}" />
        <div data-pane="direct" ${meth === 'direct' ? '' : 'hidden'}>
          <p class="dim" style="font-size:14px">Die Verwaltung stellt jede E-Mail selbst beim Mailserver des Empfängers zu – ohne fremden Dienst. Damit die Mails nicht im Spam landen, braucht deine Domain einmalig die DNS-Einträge rechts (bei Strato unter <b style="font-weight:400">Domains → Verwalten → DNS</b>).</p>
          <p class="hint">Reihenfolge: Absenderadresse eintragen → Speichern → DNS-Einträge bei Strato anlegen → „DNS prüfen“ → Testnachricht.</p>
        </div>
        <div data-pane="php" ${php ? '' : 'hidden'}>
          <p class="dim" style="font-size:14px">Die E-Mails werden über deinen Webspace (z. B. Strato) mit PHP <code>mail()</code> verschickt – ohne Postfach-Passwort. Dafür liegt dort eine kleine PHP-Datei mit einem geheimen Schlüssel.</p>
          <div class="steps" style="margin:14px 0">
            <div class="step"><span class="dot">1</span><div>PHP-Datei herunterladen<div class="hint" style="margin:0">Enthält deinen persönlichen Schlüssel.</div></div><a class="btn sm" href="/api/mail/php-script" download>Herunterladen</a></div>
            <div class="step"><span class="dot">2</span><div>Bei Strato in den Webspace hochladen<div class="hint" style="margin:0">Z. B. per SFTP oder im Strato-Dateimanager in einen Ordner <code>mail</code>.</div></div></div>
            <div class="step"><span class="dot">3</span><div>Adresse unten eintragen, speichern und Testnachricht senden</div></div>
          </div>
          <label class="field"><span>Adresse der PHP-Datei</span><input class="input" name="phpUrl" value="${esc(ms.phpUrl)}" placeholder="https://www.mosi-media.de/mail/em-mail.php" /></label>
          <p class="hint">Schlüssel erneuern (z. B. wenn die Datei in falsche Hände geraten ist) – danach die Datei neu herunterladen und hochladen. <button class="btn sm ghost" type="button" id="newToken">Schlüssel erneuern</button></p>
        </div>
        <div data-pane="smtp" ${meth === 'smtp' ? '' : 'hidden'}>
        <div class="grid"><label class="field"><span>SMTP-Server</span><input class="input" name="host" value="${esc(ms.host)}" placeholder="smtp.strato.de" /></label>
        <label class="field"><span>Port</span><input class="input" name="port" type="number" value="${esc(ms.port)}" /></label>
        <label class="field"><span>Verschlüsselung</span><select class="input" name="security"><option value="ssl" ${ms.security === 'ssl' ? 'selected' : ''}>SSL/TLS (Port 465)</option><option value="starttls" ${ms.security === 'starttls' ? 'selected' : ''}>STARTTLS (Port 587)</option></select></label>
        <label class="field"><span>Benutzername</span><input class="input" name="user" value="${esc(ms.user)}" autocomplete="off" placeholder="meist die E-Mail-Adresse" /></label>
        <label class="field full"><span>Passwort</span><input class="input" type="password" name="pass" autocomplete="new-password" placeholder="${ms.passSet ? '•••••••• gespeichert – nur zum Ändern ausfüllen' : 'Passwort des Postfachs'}" /></label></div>
        </div>
        <hr class="sep" style="margin-top:0" /><div class="grid">
        <label class="field"><span>Absendername</span><input class="input" name="fromName" value="${esc(ms.fromName)}" /></label>
        <label class="field"><span>Absenderadresse</span><input class="input" type="email" name="fromEmail" value="${esc(ms.fromEmail)}" placeholder="hello@mosi-media.de" /><small>Eine Adresse deiner eigenen Domain.</small></label>
        <label class="field"><span>Antworten an (optional)</span><input class="input" type="email" name="replyTo" value="${esc(ms.replyTo)}" /></label>
        <label class="field"><span>Deine Adresse für Kopien</span><input class="input" type="email" name="adminEmail" value="${esc(ms.adminEmail)}" /></label></div>
        <label class="check"><input type="checkbox" name="bccAdmin" ${ms.bccAdmin ? 'checked' : ''} /><span>Bei jeder Kunden-E-Mail eine Kopie (BCC) an mich senden<small>So hast du alle versendeten Nachrichten auch in deinem Postfach.</small></span></label>
        <div class="form-foot"><button class="btn primary">Speichern</button><span class="ok" id="smtpOk"></span></div></form>
        <div class="stack"><div class="card"><h2>Status</h2><p id="mState"></p>
          <label class="field"><span>Testnachricht an</span><input class="input" type="email" id="testTo" value="${esc(ms.adminEmail || ms.fromEmail)}" /></label>
          <button class="btn" id="testBtn" ${mail.configured ? '' : 'disabled'}>Testnachricht senden</button><p class="err" id="testErr"></p></div>
          <div class="card" id="mHelp"></div></div></div>`;
      const dnsBox = async () => {
        const box = $('#mHelp');
        box.innerHTML = '<h2>DNS-Einträge</h2><p>Werden geprüft …</p>';
        let d;
        try { d = await api('/mail/dns'); } catch (err) { box.innerHTML = `<h2>DNS-Einträge</h2><p>${esc(err.message)}</p>`; return; }
        if (!$('#mHelp') || $('#smtpForm [name=method]').value !== 'direct') return;
        const pill = (ok, y = 'in Ordnung', n = 'fehlt') => `<span class="pill ${ok ? 'on' : 'warn'}"><i></i>${ok ? y : n}</span>`;
        box.innerHTML = `<div class="card-head"><h2>DNS-Einträge für ${esc(d.domain)}</h2><button class="btn sm" type="button" id="dnsAgain">DNS prüfen</button></div>
          <p>Bei Strato als Typ <b style="font-weight:400">TXT</b> anlegen. Änderungen brauchen oft 15–60 Minuten, bis sie sichtbar sind.</p>
          ${d.records.map((r) => `<div style="border-top:1px solid var(--line);padding:12px 0">
            <div style="display:flex;justify-content:space-between;gap:10px;align-items:center"><b style="font-weight:400">${esc(r.label)}</b>${pill(r.ok)}</div>
            <dl class="kv" style="margin-top:8px"><dt>Name bei Strato</dt><dd class="mono">${esc(r.rel)}</dd><dt>Typ</dt><dd>${r.type}</dd><dt>Wert</dt><dd><div class="keybox" style="font-size:12px;margin:0">${esc(r.value)}</div><button class="btn sm" type="button" data-copy="${esc(r.value)}" style="margin-top:6px">Wert kopieren</button></dd></dl>
            ${r.replace ? '<p class="hint" style="margin:6px 0 0">Es gibt schon einen SPF-Eintrag: diesen durch den Wert oben <b style="font-weight:400">ersetzen</b>, nicht zusätzlich anlegen.</p>' : ''}</div>`).join('')}
          <div style="border-top:1px solid var(--line);padding:12px 0">
            <div style="display:flex;justify-content:space-between;gap:10px;align-items:center"><b style="font-weight:400">Port 25 (ausgehend)</b>${pill(d.port25 && d.port25.ok, 'offen', 'blockiert')}</div>
            <p class="hint" style="margin:6px 0 0">${d.port25 && d.port25.ok ? 'Der Server kann Mails zustellen.' : esc((d.port25 && d.port25.detail) || '') + ' Bei netcup: im Support-Bereich um Freischaltung von Port 25 bitten.'}</p></div>
          <div style="border-top:1px solid var(--line);padding:12px 0 0">
            <div style="display:flex;justify-content:space-between;gap:10px;align-items:center"><b style="font-weight:400">Reverse-DNS der IP ${esc(d.ip)}</b>${pill(d.ptr && d.ptr.ok, 'in Ordnung', 'empfohlen')}</div>
            <p class="hint" style="margin:6px 0 0">Aktuell: <span class="mono">${esc((d.ptr && d.ptr.name) || 'nicht gesetzt')}</span>. Optional, verbessert die Zustellung: bei netcup im Server Control Panel unter <b style="font-weight:400">Netzwerk → rDNS</b> einen Namen setzen, der auf diese IP zeigt.</p></div>
          ${d.pending.length ? `<p class="hint" style="margin-top:12px">${d.pending.length} E-Mail(s) warten auf einen erneuten Zustellversuch.</p>` : ''}`;
        $('#dnsAgain').addEventListener('click', dnsBox);
      };
      const help = () => {
        const m = $('#smtpForm [name=method]').value;
        if (m === 'direct') {
          $('#mState').innerHTML = mail.configured && mail.settings.method === 'direct' ? '<span class="ok">Eingerichtet.</span> Prüfe die DNS-Einträge und sende dann eine Testnachricht.' : 'Absenderadresse eintragen und speichern.';
          if (mail.settings.method === 'direct' && mail.settings.fromEmail) dnsBox();
          else $('#mHelp').innerHTML = '<h2>DNS-Einträge</h2><p>Nach dem Speichern erscheinen hier die Einträge, die du bei Strato anlegen musst.</p>';
          return;
        }
        $('#mState').innerHTML = mail.configured ? '<span class="ok">Eingerichtet.</span> Sende eine Testnachricht, um den Versand zu prüfen.' : (m === 'php' ? 'Noch nicht eingerichtet. Adresse der PHP-Datei und Absenderadresse sind Pflicht.' : 'Noch nicht eingerichtet. Server und Absenderadresse sind Pflicht.');
        $('#mHelp').innerHTML = m === 'php'
          ? '<h2>Gut zu wissen</h2><p>Die Mails kommen vom Strato-Server deiner Domain und landen dadurch nicht im Spam.</p><dl class="kv"><dt>Absender</dt><dd>muss ein Postfach deiner Strato-Domain sein</dd><dt>Adresse</dt><dd>immer mit https://</dd><dt>Sicherheit</dt><dd>ohne den Schlüssel verschickt die Datei nichts</dd></dl>'
          : '<h2>Werte für Strato</h2><p>Bei einem Strato-Postfach:</p><dl class="kv"><dt>SMTP-Server</dt><dd class="mono">smtp.strato.de</dd><dt>Port</dt><dd>465 (SSL/TLS)</dd><dt>Benutzername</dt><dd>vollständige E-Mail-Adresse</dd><dt>Passwort</dt><dd>Passwort des Postfachs</dd></dl>';
      };
      help();
      $('#mMethod').addEventListener('click', (e) => {
        const b = e.target.closest('button'); if (!b) return;
        $$('#mMethod button').forEach((x) => x.classList.toggle('on', x === b));
        $('#smtpForm [name=method]').value = b.dataset.m;
        $$('#smtpForm [data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== b.dataset.m; });
        help();
      });
      $('#newToken').addEventListener('click', async () => {
        if (!await ask({ title: 'Schlüssel erneuern?', text: 'Die PHP-Datei auf deiner Website funktioniert danach nicht mehr, bis du die neue Datei hochgeladen hast.', label: 'Erneuern', danger: true })) return;
        try { await api('/mail/php-token', { method: 'POST' }); toast('Neuer Schlüssel erzeugt – bitte die PHP-Datei neu herunterladen und hochladen'); } catch (err) { fail(err); }
      });
      $('#smtpForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const v = form(e.target); v.bccAdmin = !!v.bccAdmin; if (!v.pass) delete v.pass;
        try {
          await api('/mail', { method: 'PUT', body: v });
          saved('#smtpOk'); e.target.elements.pass.value = '';
          mail = await api('/mail');
          $('#smtpForm [name=phpUrl]').value = mail.settings.phpUrl || '';
          $('#testBtn').disabled = !mail.configured; help();
        } catch (err) { fail(err); }
      });
      $('#testBtn').addEventListener('click', async (e) => {
        $('#testErr').textContent = '';
        try {
          const r = await busy(e.target, () => api('/mail/test', { body: { to: $('#testTo').value } }));
          if (r.queued) $('#testErr').textContent = `Noch nicht zugestellt, neuer Versuch in wenigen Minuten: ${r.note}`;
          else toast(`Testnachricht an ${r.to} versendet`);
        } catch (err) { $('#testErr').textContent = err.message; }
      });
    }

    if (tab === 'auto') {
      body.innerHTML = `<form class="card" id="autoForm" style="max-width:720px"><h2>Automatische E-Mails</h2><p>Diese Nachrichten verschickt die Verwaltung selbstständig. Die Texte bearbeitest du unter <a href="#mails/templates">E-Mails → Vorlagen</a>.</p>
        ${mail.configured ? '' : '<div class="notice"><span>Automatische E-Mails werden erst nach Einrichtung des E-Mail-Versands verschickt.</span><button class="btn sm" type="button" data-go="settings/mail">Einrichten</button></div>'}
        <label class="check"><input type="checkbox" name="autoWelcome" ${ms.autoWelcome ? 'checked' : ''} /><span>Zugangsdaten beim Anlegen eines Kunden senden<small>Im Dialog „Neuer Kunde“ ist die Option dann vorausgewählt und kann im Einzelfall abgewählt werden.</small></span></label>
        <label class="check"><input type="checkbox" name="remindersEnabled" ${ms.remindersEnabled ? 'checked' : ''} /><span>Vor Ablauf einer Lizenz erinnern<small>Für Cloud-Kunden mit E-Mail-Adresse und für Windows-Lizenzen mit E-Mail-Adresse. Jede Stufe wird nur einmal verschickt.</small></span></label>
        <label class="field" style="max-width:320px"><span>Erinnerung … Tage vor Ablauf</span><input class="input" name="reminderDays" value="${esc((ms.reminderDays || []).join(', '))}" placeholder="30, 7" /><small>Bis zu fünf Werte, durch Komma getrennt.</small></label>
        <div class="form-foot"><button class="btn primary">Speichern</button><span class="ok" id="autoOk"></span></div></form>`;
      $('#autoForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const v = form(e.target);
        try { await api('/mail', { method: 'PUT', body: { autoWelcome: !!v.autoWelcome, remindersEnabled: !!v.remindersEnabled, reminderDays: v.reminderDays } }); saved('#autoOk'); } catch (err) { fail(err); }
      });
    }

    if (tab === 'server') {
      body.innerHTML = `<div class="cols"><form class="card" id="hostForm"><h2>Öffentliche Adresse</h2><p>IP-Adresse oder Domain dieses Servers. Daraus entstehen die Adressen, QR-Codes und E-Mail-Links für Kunden.</p>
        <label class="field"><span>Adresse</span><input class="input" name="publicHost" value="${esc(s.publicHost)}" placeholder="z. B. 62.83.118.174" /></label>
        <div class="form-foot"><button class="btn primary">Speichern</button><span class="ok" id="hostOk"></span></div>
        <hr class="sep" /><dl class="kv"><dt>Verwaltung</dt><dd>Port ${s.hubPort} (HTTPS)</dd><dt>Kundenbereiche</dt><dd>Ports ${s.portFrom}–${s.portTo}</dd></dl>
        <p class="hint" style="margin-top:10px">Diese Ports müssen in der Firewall des Servers bzw. beim Anbieter freigegeben sein.</p></form>
        <form class="card" id="keyForm"><h2>Privater Lizenzschlüssel</h2><p>${s.keyPresent ? '<span class="ok">Hinterlegt und geprüft.</span> Ein neuer Schlüssel ersetzt den bisherigen.' : 'Noch nicht hinterlegt. Ohne ihn können keine Lizenzen erstellt werden.'}</p>
        <label class="field"><span>Inhalt der Datei lizenz-privat.pem</span><textarea class="input mono" name="pem" rows="6" placeholder="-----BEGIN PRIVATE KEY-----"></textarea><small>Wird nur auf diesem Server gespeichert (nur für den Dienst lesbar) und vorher geprüft.</small></label>
        <div class="form-foot"><button class="btn primary">Schlüssel hinterlegen</button></div><p class="err" id="keyErr"></p></form></div>`;
      $('#hostForm').addEventListener('submit', async (e) => { e.preventDefault(); try { await api('/settings', { method: 'PUT', body: form(e.target) }); saved('#hostOk'); toast('Das Zertifikat der Verwaltung wird beim nächsten Neustart angepasst.'); } catch (err) { fail(err); } });
      $('#keyForm').addEventListener('submit', async (e) => { e.preventDefault(); $('#keyErr').textContent = ''; try { await api('/settings/key', { body: form(e.target) }); toast('Schlüssel hinterlegt'); route(); } catch (err) { $('#keyErr').textContent = err.message; } });
    }

    if (tab === 'security') {
      let sc;
      try { sc = await api('/security'); } catch (err) { fail(err); return; }
      body.innerHTML = `<div class="cols"><div class="stack">
        <div class="card"><h2>Zwei-Faktor-Anmeldung</h2><p>Zusätzlich zum Passwort wird ein Code aus einer Authenticator-App abgefragt (z. B. Apple Passwörter, Google oder Microsoft Authenticator).</p>
          <div id="tfa">${sc.twoFactor ? '<p><span class="pill on"><i></i>Aktiv</span></p><button class="btn danger" id="tfaOff">Ausschalten</button>' : '<p><span class="pill warn"><i></i>Nicht aktiv</span></p><button class="btn primary" id="tfaOn">Einrichten</button>'}</div></div>
        <form class="card" id="pwForm"><h2>Passwort ändern</h2><p>Danach werden alle Sitzungen beendet.</p>
          <label class="field"><span>Aktuelles Passwort</span><input class="input" type="password" name="current" autocomplete="current-password" /></label>
          <label class="field"><span>Neues Passwort (mind. 10 Zeichen)</span><input class="input" type="password" name="next" autocomplete="new-password" minlength="10" /></label>
          <div class="form-foot"><button class="btn primary">Passwort ändern</button></div><p class="err" id="pwErr"></p></form></div>
        <div class="stack"><form class="card" id="sessForm"><h2>Sitzungen</h2><p>Automatische Abmeldung nach Inaktivität.</p>
          <label class="field" style="max-width:240px"><span>Abmelden nach … Stunden</span><input class="input" type="number" min="1" max="24" name="sessionHours" value="${sc.sessionHours}" /></label>
          <div class="form-foot"><button class="btn">Speichern</button><span class="ok" id="sessOk"></span></div><hr class="sep" />
          ${sc.sessions.map((x) => `<div class="li"><div>${x.current ? '<b style="font-weight:400">Diese Sitzung</b>' : 'Andere Sitzung'}<div class="faint" style="font-size:12.5px">${esc(x.ip)} · ${esc((x.ua || '').replace(/\).*$/, ')').slice(0, 70))}</div></div><span class="when">aktiv ${ago(x.seen)}</span></div>`).join('')}
          ${sc.sessions.length > 1 ? '<div class="actions"><button class="btn sm" type="button" id="logoutOthers">Andere Sitzungen beenden</button></div>' : ''}</form></div></div>`;
      $('#pwForm').addEventListener('submit', async (e) => { e.preventDefault(); $('#pwErr').textContent = ''; try { await api('/security/password', { body: form(e.target) }); toast('Passwort geändert. Bitte neu anmelden.'); showLogin(); } catch (err) { $('#pwErr').textContent = err.message; } });
      $('#sessForm').addEventListener('submit', async (e) => { e.preventDefault(); try { await api('/settings', { method: 'PUT', body: { sessionHours: form(e.target).sessionHours } }); saved('#sessOk'); } catch (err) { fail(err); } });
      const lo = $('#logoutOthers'); if (lo) lo.addEventListener('click', async () => { try { await api('/security/logout-others', { method: 'POST' }); toast('Andere Sitzungen beendet'); route(); } catch (err) { fail(err); } });
      const on = $('#tfaOn');
      if (on) on.addEventListener('click', async () => {
        try {
          const r = await api('/security/2fa/setup', { method: 'POST' });
          const m = modal({
            title: 'Zwei-Faktor-Anmeldung einrichten',
            body: `<div class="detail" style="grid-template-columns:minmax(0,1fr) 180px"><div><p>1. Öffne deine Authenticator-App und scanne den QR-Code.</p><p class="dim" style="font-size:13px">Alternativ den Schlüssel manuell eingeben:</p><div class="keybox" style="font-size:13px">${esc(r.secret)}</div><p>2. Gib den angezeigten 6-stelligen Code ein.</p>
              <label class="field"><input class="input code-input" id="tfaCode" inputmode="numeric" maxlength="7" autocomplete="one-time-code" placeholder="123 456" autofocus /></label><p class="err" id="tfaErr"></p></div>
              <div class="qr"><img src="${r.qr}" alt="QR-Code für die Authenticator-App" style="width:180px;height:180px" /></div></div>
              <p class="hint">Notfall: Verlierst du das Handy, lässt sich die Zwei-Faktor-Anmeldung direkt auf dem Server abschalten (Befehl <code>--reset-2fa</code>, siehe ANLEITUNG-VPS.md).</p>`,
            foot: '<button class="btn" data-close>Abbrechen</button><button class="btn primary" id="tfaSave">Aktivieren</button>',
          });
          $('#tfaSave', m).addEventListener('click', async () => { try { await api('/security/2fa/enable', { body: { code: $('#tfaCode', m).value } }); closeModal(); toast('Zwei-Faktor-Anmeldung ist aktiv'); session.twoFactor = true; $('#secState').textContent = 'Zwei-Faktor aktiv'; $('#secState').parentElement.classList.add('safe'); route(); } catch (err) { $('#tfaErr', m).textContent = err.message; } });
        } catch (err) { fail(err); }
      });
      const off = $('#tfaOff');
      if (off) off.addEventListener('click', () => {
        const m = modal({ title: 'Zwei-Faktor-Anmeldung ausschalten', body: '<label class="field"><span>Passwort</span><input class="input" type="password" id="offPw" autofocus /></label><label class="field"><span>Aktueller Code</span><input class="input" id="offCode" inputmode="numeric" maxlength="7" /></label><p class="err" id="offErr"></p>', foot: '<button class="btn" data-close>Abbrechen</button><button class="btn danger" id="offGo">Ausschalten</button>' });
        $('#offGo', m).addEventListener('click', async () => { try { await api('/security/2fa/disable', { body: { password: $('#offPw', m).value, code: $('#offCode', m).value } }); closeModal(); toast('Zwei-Faktor-Anmeldung ausgeschaltet'); $('#secState').textContent = 'Angemeldet'; $('#secState').parentElement.classList.remove('safe'); route(); } catch (err) { $('#offErr', m).textContent = err.message; } });
      });
    }

    if (tab === 'privacy') {
      const p = s.privacy;
      body.innerHTML = `<div class="cols"><form class="card" id="prForm"><h2>Speicherfristen</h2><p>Ältere Einträge werden automatisch und endgültig gelöscht (Grundsatz der Speicherbegrenzung, Art. 5 DSGVO).</p>
          <label class="field"><span>Protokoll (Anmeldungen, Änderungen, IP-Adressen) – Tage</span><input class="input" type="number" min="7" max="730" name="auditDays" value="${p.auditDays}" /><small>Empfohlen: 90 Tage.</small></label>
          <label class="field"><span>E-Mail-Versandprotokoll – Tage</span><input class="input" type="number" min="7" max="1095" name="mailLogDays" value="${p.mailLogDays}" /><small>Empfohlen: 365 Tage (Nachweis über versendete Zugangsdaten und Lizenzen).</small></label>
          <div class="form-foot"><button class="btn primary">Speichern</button><span class="ok" id="prOk"></span></div></form>
        <div class="card"><h2>Was hier gespeichert wird</h2><p>Übersicht für dein Verarbeitungsverzeichnis.</p>
          <dl class="kv"><dt>Kundendaten</dt><dd>Firma, Ansprechpartner, E-Mail, Telefon, Notiz – bis der Kunde entfernt wird</dd>
          <dt>Lizenzen</dt><dd>Lizenznehmer, E-Mail, Laufzeit, Lizenzschlüssel</dd>
          <dt>E-Mail-Protokoll</dt><dd>Empfänger, Betreff, Zeitpunkt, Ergebnis – ${p.mailLogDays} Tage</dd>
          <dt>Protokoll</dt><dd>Aktionen und IP-Adressen der Verwaltung – ${p.auditDays} Tage</dd>
          <dt>Veranstaltungsdaten</dt><dd>Liegen getrennt im Bereich jedes Kunden (Auftragsverarbeitung für den Kunden)</dd>
          <dt>Speicherort</dt><dd>Ausschließlich auf diesem Server, keine externen Dienste, keine Cookies außer der Anmeldung</dd></dl>
          <hr class="sep" /><p class="dim" style="font-size:13.5px;margin:0">Datenauskunft (Art. 15) und Entfernen eines Kunden findest du im Kunden unter „Kontakt“. Für Cloud-Kunden, deren Teilnehmerdaten du verarbeitest, brauchst du einen Vertrag zur Auftragsverarbeitung (AVV).</p></div></div>`;
      $('#prForm').addEventListener('submit', async (e) => { e.preventDefault(); try { await api('/settings', { method: 'PUT', body: { privacy: form(e.target) } }); saved('#prOk'); } catch (err) { fail(err); } });
    }
  }

  // ------------------------------------------------ Start
  api('/session').then((s) => {
    session = s;
    if (s.loggedIn) showApp(); else showLogin();
    if (s.company) $('#loginSub').textContent = `${s.company} · Event Manager Cloud`;
    if (!s.configured) $('#loginErr').textContent = 'Noch kein Passwort gesetzt. Auf dem Server ausführen: node cloud/hub.js --set-password';
  }).catch(() => showLogin());
})();
