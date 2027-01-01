'use strict';
(function () {
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtDate = (d) => (d ? d.split('-').reverse().join('.') : 'unbefristet');

  async function api(path, opts = {}) {
    const res = await fetch('/api' + path, {
      method: opts.method || 'GET',
      headers: { 'content-type': 'application/json', 'x-hub': '1' },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
    });
    let data = {};
    try { data = await res.json(); } catch (_) { data = {}; }
    if (res.status === 401 && path !== '/login') { showLogin(); throw new Error('Bitte anmelden'); }
    if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`);
    return data;
  }
  function toast(msg, err) {
    const t = document.createElement('div');
    t.className = 'toast' + (err ? ' err' : '');
    t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(() => t.remove(), 3800);
  }
  const form = (f) => Object.fromEntries(new FormData(f).entries());
  function download(name, text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('Kopiert'); } catch (_) { toast('Kopieren nicht möglich', true); }
  }

  // ------------------------------------------------ Anmeldung
  function showLogin() { $('#app').hidden = true; $('#login').hidden = false; stopPoll(); }
  function showApp() { $('#login').hidden = true; $('#app').hidden = false; go('tenants'); }
  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#loginErr').textContent = '';
    try { await api('/login', { method: 'POST', body: form(e.target) }); e.target.reset(); showApp(); } catch (err) { $('#loginErr').textContent = err.message; }
  });
  $('#logout').addEventListener('click', async () => { try { await api('/logout', { method: 'POST' }); } catch (_) { /* */ } showLogin(); });

  // ------------------------------------------------ Navigation
  let view = 'tenants';
  function go(v) {
    view = v;
    $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
    $$('[data-page]').forEach((s) => { s.hidden = s.dataset.page !== v; });
    stopPoll();
    if (v === 'tenants') { loadTenants(); poll = setInterval(loadTenants, 5000); }
    if (v === 'licenses') loadLicenses();
    if (v === 'settings') loadSettings();
  }
  let poll = null;
  const stopPoll = () => { if (poll) clearInterval(poll); poll = null; };
  $('#nav').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) go(b.dataset.view); });

  // ------------------------------------------------ Kunden
  let state = { tenants: [] };
  function statusPill(t) {
    if (t.lastError) return '<span class="pill bad"><i></i>Fehler</span>';
    if (!t.enabled) return '<span class="pill off"><i></i>Gestoppt</span>';
    if (t.running) return '<span class="pill on"><i></i>Läuft</span>';
    return '<span class="pill warn"><i></i>Startet …</span>';
  }
  function licPill(l) {
    if (!l) return '<span class="pill">Testversion</span>';
    if (!l.valid) return `<span class="pill bad">${l.error && /abgelaufen/.test(l.error) ? 'Lizenz abgelaufen' : 'Lizenz ungültig'}</span>`;
    return `<span class="pill">${esc(l.edition || 'Pro')} · bis ${esc(fmtDate(l.expires))}</span>`;
  }
  async function loadTenants() {
    try { state = await api('/overview'); } catch (_) { return; }
    $('#hostLabel').textContent = state.publicHost || 'Adresse noch nicht eingetragen';
    const ts = state.tenants;
    const sum = (f) => ts.reduce((a, t) => a + (f(t) || 0), 0);
    $('#stats').innerHTML = [
      ['Kunden', ts.length], ['Aktiv', ts.filter((t) => t.running).length],
      ['Teilnehmer online', sum((t) => t.online)], ['Lizenziert', ts.filter((t) => t.license && t.license.valid).length],
    ].map(([l, v]) => `<div class="stat"><div class="l">${l}</div><div class="v">${v}</div></div>`).join('');
    const warn = [];
    if (!state.publicHost) warn.push('<div class="notice"><span>Die öffentliche Adresse des Servers ist noch nicht eingetragen.</span><button class="btn sm" data-go="settings">Eintragen</button></div>');
    if (!state.keyPresent) warn.push('<div class="notice"><span>Der private Lizenzschlüssel ist noch nicht hinterlegt. Ohne ihn können keine Lizenzen erstellt werden.</span><button class="btn sm" data-go="settings">Hinterlegen</button></div>');
    $('#warn').innerHTML = warn.join('');
    $('#tenantList').innerHTML = ts.length ? ts.map((t) => `
      <div class="tenant" data-id="${esc(t.id)}" tabindex="0">
        <div><div class="name">${esc(t.name)}</div><div class="sub">${esc(t.event || t.contact || t.email || '–')}</div></div>
        <div class="hide-m"><div class="k">Port</div><div>${t.port}</div></div>
        <div class="hide-m"><div class="k">Online</div><div>${t.running ? t.online : '–'}</div></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end">${licPill(t.license)}${statusPill(t)}</div>
      </div>`).join('') : '<div class="empty">Noch keine Kunden. Lege mit „Neuer Kunde“ den ersten Bereich an.</div>';
    if (openId) { const t = ts.find((x) => x.id === openId); if (t) refreshDetail(t); }
  }
  $('#warn').addEventListener('click', (e) => { const b = e.target.closest('[data-go]'); if (b) go(b.dataset.go); });
  $('#tenantList').addEventListener('click', (e) => { const r = e.target.closest('.tenant'); if (r) openTenant(r.dataset.id); });
  $('#tenantList').addEventListener('keydown', (e) => { if (e.key === 'Enter') { const r = e.target.closest('.tenant'); if (r) openTenant(r.dataset.id); } });

  // ------------------------------------------------ Dialoge
  let openId = null;
  function modal(html) { $('#modal').innerHTML = html; $('#modalBg').hidden = false; const f = $('#modal [autofocus], #modal form input[name=name]'); if (f) f.focus(); }
  function closeModal() { $('#modalBg').hidden = true; $('#modal').innerHTML = ''; openId = null; }
  $('#modalBg').addEventListener('mousedown', (e) => { if (e.target.id === 'modalBg') closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modalBg').hidden) closeModal(); });

  function licenseFields(prefix) {
    return `
      <div class="form-grid">
        <label class="field"><span>Edition</span><input class="input" name="${prefix}edition" value="Pro" maxlength="40" /></label>
        <label class="field"><span>Max. Teilnehmer (leer = unbegrenzt)</span><input class="input" name="${prefix}max" type="number" min="1" /></label>
        <label class="field"><span>Gültig bis (leer = unbefristet)</span><input class="input" name="${prefix}expires" type="date" /></label>
      </div>`;
  }
  function codeBox(code, label) {
    return `<p class="dim">${label}</p><div class="secret"><code>${esc(code)}</code><button class="btn sm" type="button" data-copy="${esc(code)}">Kopieren</button></div>
      <p class="dim" style="font-size:13px">Dieser Code wird nur jetzt angezeigt. Bitte sicher an den Kunden weitergeben.</p>`;
  }
  $('#modal').addEventListener('click', (e) => { const c = e.target.closest('[data-copy]'); if (c) copy(c.dataset.copy); });

  $('#newTenant').addEventListener('click', () => {
    modal(`<form id="ntForm">
      <h3>Neuer Kunde</h3><p class="dim">Der Kunde erhält einen eigenen Event-Manager-Bereich mit eigenem Port und eigenen Daten.</p><hr class="sep" />
      <div class="form-grid">
        <label class="field full"><span>Kunde / Firma *</span><input class="input" name="name" maxlength="80" required /></label>
        <label class="field"><span>Ansprechpartner</span><input class="input" name="contact" maxlength="80" /></label>
        <label class="field"><span>E-Mail</span><input class="input" name="email" type="email" maxlength="120" /></label>
        <label class="field"><span>Port (leer = automatisch)</span><input class="input" name="port" type="number" min="1024" max="65535" /></label>
      </div>
      <label class="check"><input type="checkbox" name="lic" ${state.keyPresent ? 'checked' : 'disabled'} /> Lizenz direkt ausstellen${state.keyPresent ? '' : ' (privater Schlüssel fehlt)'}</label>
      <div id="ntLic">${licenseFields('l_')}</div>
      <p class="err" id="ntErr"></p>
      <div class="foot"><button type="button" class="btn" data-close>Abbrechen</button><button class="btn primary" type="submit">Kunde anlegen</button></div>
    </form>`);
    const f = $('#ntForm');
    const lic = f.querySelector('[name=lic]');
    const sync = () => { $('#ntLic').hidden = !lic.checked; };
    lic.addEventListener('change', sync); sync();
    f.querySelector('[data-close]').addEventListener('click', closeModal);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = form(f);
      const body = { name: v.name, contact: v.contact, email: v.email, port: v.port || undefined };
      if (lic.checked) body.license = { issue: true, edition: v.l_edition, max: v.l_max || undefined, expires: v.l_expires || undefined };
      try {
        const r = await api('/tenants', { method: 'POST', body });
        modal(`<h3>${esc(r.tenant.name)} ist angelegt</h3>
          <dl class="kv" style="margin:14px 0"><dt>Teilnehmer</dt><dd>${esc(r.tenant.url)}</dd><dt>Admin-Bereich</dt><dd>${esc(r.tenant.adminUrl)}</dd>${r.license ? `<dt>Lizenz</dt><dd>${esc(r.license.edition)} · Nr. ${esc(r.license.id)} · bis ${esc(fmtDate(r.license.expires))}</dd>` : '<dt>Lizenz</dt><dd>Testversion (max. 10 Teilnehmer)</dd>'}</dl>
          ${codeBox(r.adminCode, 'Admin-Code für den Kunden:')}
          <div class="foot"><button class="btn primary" data-close>Fertig</button></div>`);
        $('#modal [data-close]').addEventListener('click', closeModal);
        loadTenants();
      } catch (err) { $('#ntErr').textContent = err.message; }
    });
  });

  async function openTenant(id) {
    openId = id;
    const t = state.tenants.find((x) => x.id === id);
    if (!t) return;
    let qr = '';
    try { qr = (await api(`/tenants/${id}/qr`)).dataUrl; } catch (_) { qr = ''; }
    modal(`<div id="td">
      <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start">
        <div><h3 id="tdName"></h3><p class="dim" id="tdSub"></p></div><div id="tdPills" style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end"></div>
      </div>
      <div class="detail"><dl class="kv" id="tdKv"></dl><div class="qr">${qr ? `<img src="${qr}" alt="QR-Code Teilnehmer" />` : ''}</div></div>
      <div class="actions" id="tdActions"></div>
      <hr class="sep" />
      <h4 style="font-weight:400;margin:0 0 8px">Lizenz</h4>
      <form id="tdLic">${licenseFields('')}<div class="actions" style="margin-top:0"><button class="btn" type="submit" ${state.keyPresent ? '' : 'disabled'}>Neue Lizenz ausstellen</button><button class="btn danger" type="button" id="tdLicRemove">Lizenz entfernen</button></div></form>
      <div id="tdOut"></div>
      <hr class="sep" />
      <details><summary class="dim" style="cursor:pointer">Protokoll</summary><div class="logbox" id="tdLog">…</div></details>
      <div class="foot" style="margin-top:18px"><button class="btn danger" id="tdDelete">Kunde entfernen</button><button class="btn primary" data-close>Schließen</button></div>
    </div>`);
    refreshDetail(t);
    $('#modal [data-close]').addEventListener('click', closeModal);
    $('#modal details').addEventListener('toggle', async (e) => { if (e.target.open) { try { $('#tdLog').textContent = (await api(`/tenants/${id}/log`)).log || '(leer)'; } catch (err) { $('#tdLog').textContent = err.message; } } });
    $('#tdActions').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const act = b.dataset.act;
      b.disabled = true;
      try {
        if (act === 'code') {
          if (!confirm('Neuen Admin-Code vergeben? Der bisherige Code funktioniert danach nicht mehr, der Server startet kurz neu.')) return;
          const r = await api(`/tenants/${id}/admin-code`, { method: 'POST' });
          $('#tdOut').innerHTML = codeBox(r.adminCode, 'Neuer Admin-Code:');
        } else if (act === 'stop' && !confirm('Server dieses Kunden stoppen? Teilnehmer verlieren die Verbindung.')) { return; }
        else { await api(`/tenants/${id}/${act}`, { method: 'POST' }); toast('Erledigt'); }
        loadTenants();
      } catch (err) { toast(err.message, true); } finally { b.disabled = false; }
    });
    $('#tdLic').addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = form(e.target);
      try {
        const r = await api(`/tenants/${id}/license`, { method: 'POST', body: { edition: v.edition, max: v.max || undefined, expires: v.expires || undefined } });
        toast(`Lizenz ${r.license.id} ausgestellt, Server startet neu`); loadTenants();
      } catch (err) { toast(err.message, true); }
    });
    $('#tdLicRemove').addEventListener('click', async () => {
      if (!confirm('Lizenz entfernen? Der Bereich läuft danach als Testversion (max. 10 Teilnehmer).')) return;
      try { await api(`/tenants/${id}/license`, { method: 'POST', body: { remove: true } }); toast('Lizenz entfernt'); loadTenants(); } catch (err) { toast(err.message, true); }
    });
    $('#tdDelete').addEventListener('click', async () => {
      const name = prompt(`Zum Entfernen den Kundennamen eingeben:\n${t.name}\n\nDie Daten werden nicht gelöscht, sondern in den Papierkorb-Ordner auf dem Server verschoben.`);
      if (name == null) return;
      try { await api(`/tenants/${id}/delete`, { method: 'POST', body: { confirm: name } }); closeModal(); toast('Kunde entfernt'); loadTenants(); } catch (err) { toast(err.message, true); }
    });
  }
  function refreshDetail(t) {
    if (!$('#td')) return;
    $('#tdName').textContent = t.name;
    $('#tdSub').textContent = [t.contact, t.email].filter(Boolean).join(' · ') || 'Angelegt am ' + new Date(t.createdAt).toLocaleDateString('de-DE');
    $('#tdPills').innerHTML = licPill(t.license) + statusPill(t);
    const l = t.license;
    $('#tdKv').innerHTML = `
      <dt>Teilnehmer</dt><dd><a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.url)}</a></dd>
      <dt>Admin-Bereich</dt><dd><a href="${esc(t.adminUrl)}" target="_blank" rel="noopener">${esc(t.adminUrl)}</a></dd>
      <dt>Port</dt><dd>${t.port}</dd>
      <dt>Veranstaltung</dt><dd>${esc(t.event || '–')}</dd>
      <dt>Online</dt><dd>${t.running ? t.online + ' Teilnehmer' : '–'}</dd>
      <dt>Lizenz</dt><dd>${l ? (l.valid ? `${esc(l.licensee)} · ${esc(l.edition)} · Nr. ${esc(l.id)}${l.max ? ` · max. ${l.max}` : ''} · bis ${esc(fmtDate(l.expires))}` : esc(l.error)) : 'Testversion (max. 10 Teilnehmer)'}</dd>
      ${t.lastError ? `<dt>Fehler</dt><dd style="color:var(--red)">${esc(t.lastError)}</dd>` : ''}`;
    $('#tdActions').innerHTML = `
      ${t.enabled ? '<button class="btn sm" data-act="restart">Neu starten</button><button class="btn sm" data-act="stop">Stoppen</button>' : '<button class="btn sm primary" data-act="start">Starten</button>'}
      <button class="btn sm" data-act="code">Neuen Admin-Code vergeben</button>`;
  }

  // ------------------------------------------------ Lizenzen
  async function loadLicenses() {
    try {
      const r = await api('/licenses');
      $('#licList').innerHTML = r.licenses.length ? `<table><thead><tr><th>Nr.</th><th>Kunde</th><th>Edition</th><th>Max.</th><th>Ausgestellt</th><th>Gültig bis</th></tr></thead><tbody>${r.licenses.map((l) => `<tr><td><code>${esc(l.id)}</code></td><td>${esc(l.name)}<br><span class="dim">${esc(l.email)}</span></td><td>${esc(l.edition)}</td><td>${esc(l.max || '∞')}</td><td>${esc(fmtDate(l.issued))}</td><td>${esc(fmtDate(l.expires))}</td></tr>`).join('')}</tbody></table>` : '<p class="dim">Noch keine Lizenzen ausgestellt.</p>';
      $('#licForm button[type=submit]').disabled = !r.keyPresent;
      $('#licErr').textContent = r.keyPresent ? '' : 'Der private Lizenzschlüssel ist noch nicht hinterlegt (Einstellungen).';
    } catch (err) { toast(err.message, true); }
  }
  $('#licForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#licErr').textContent = '';
    const v = form(e.target);
    try {
      const r = await api('/licenses', { method: 'POST', body: { name: v.name, email: v.email, edition: v.edition, max: v.max || undefined, expires: v.expires || undefined } });
      $('#licOut').innerHTML = `<hr class="sep" /><p class="dim">Lizenz Nr. ${esc(r.data.id)} für ${esc(r.data.licensee)}</p><div class="keybox">${esc(r.key)}</div>
        <div class="actions"><button class="btn sm" type="button" id="licCopy">Schlüssel kopieren</button><button class="btn sm" type="button" id="licDl">Als .emlicense herunterladen</button></div>`;
      $('#licCopy').addEventListener('click', () => copy(r.key));
      $('#licDl').addEventListener('click', () => download(r.file, r.key + '\n'));
      loadLicenses();
    } catch (err) { $('#licErr').textContent = err.message; }
  });

  // ------------------------------------------------ Einstellungen
  async function loadSettings() {
    try {
      const s = await api('/settings');
      $('#hostForm [name=publicHost]').value = s.publicHost || '';
      $('#keyState').innerHTML = s.keyPresent ? '<span style="color:var(--gr)">Schlüssel ist hinterlegt.</span>' : '<span style="color:var(--acc)">Noch kein Schlüssel hinterlegt.</span>';
      $('#portRange').textContent = `${s.portFrom} – ${s.portTo}`;
    } catch (err) { toast(err.message, true); }
  }
  $('#hostForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('/settings', { method: 'PUT', body: form(e.target) }); $('#hostOk').textContent = 'Gespeichert. Das HTTPS-Zertifikat der Verwaltung wird beim nächsten Neustart angepasst.'; } catch (err) { toast(err.message, true); }
  });
  $('#keyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#keyErr').textContent = '';
    try { await api('/settings/key', { method: 'POST', body: form(e.target) }); e.target.reset(); toast('Schlüssel hinterlegt'); loadSettings(); } catch (err) { $('#keyErr').textContent = err.message; }
  });
  $('#pwForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#pwErr').textContent = '';
    try { await api('/settings/password', { method: 'POST', body: form(e.target) }); e.target.reset(); toast('Passwort geändert. Bitte neu anmelden.'); showLogin(); } catch (err) { $('#pwErr').textContent = err.message; }
  });

  // ------------------------------------------------ Start
  api('/session').then((s) => {
    if (s.loggedIn) showApp(); else showLogin();
    if (!s.configured) $('#loginErr').textContent = 'Noch kein Passwort gesetzt. Auf dem Server ausführen: node cloud/hub.js --set-password';
  }).catch(() => showLogin());
})();
