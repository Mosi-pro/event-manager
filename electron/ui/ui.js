'use strict';
/* Desktop-Oberfläche: zeigt den Live-Status des eingebetteten Servers. */
(function () {
  const $ = (id) => document.getElementById(id);
  let status = null;
  let lastQrUrl = null;
  let busy = false;
  let portDirty = false;

  const fmtBytes = (n) => {
    if (!n) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(3, Math.floor(Math.log(n) / Math.log(1024)));
    return `${(n / 1024 ** i).toFixed(i ? 1 : 0).replace('.', ',')} ${u[i]}`;
  };
  const fmtTime = (ts) => (ts ? new Date(ts).toLocaleTimeString('de-DE') : '–');

  function setText(id, v) { const el = $(id); if (el.textContent !== String(v)) el.textContent = String(v); }

  async function updateQr(url) {
    if (!url) {
      lastQrUrl = null;
      $('qrImg').classList.add('hidden');
      $('qrEmpty').classList.remove('hidden');
      $('qrBox').classList.add('off');
      return;
    }
    if (url === lastQrUrl) return;
    lastQrUrl = url;
    try {
      const dataUrl = await window.em.qr(url);
      $('qrImg').src = dataUrl;
      $('qrImg').alt = `QR-Code für ${url}`;
      $('qrImg').classList.remove('hidden');
      $('qrEmpty').classList.add('hidden');
      $('qrBox').classList.remove('off');
    } catch (e) { addLog({ ts: Date.now(), level: 'error', msg: 'QR-Code: ' + e.message }); }
  }

  function render(st) {
    status = st;
    const running = st.state === 'running';
    const starting = st.state === 'starting' || st.state === 'stopping';
    const dot = $('statusDot');
    dot.className = 'dot ' + (running ? 'green' : st.state === 'error' ? 'red' : starting ? 'orange' : '');
    setText('statusLabel', running ? 'Server läuft' : st.state === 'starting' ? 'Startet …' : st.state === 'stopping' ? 'Stoppt …' : st.state === 'error' ? 'Fehler' : 'Server gestoppt');
    setText('statusTitle', running ? `Online seit ${fmtTime(st.startedAt)}` : st.state === 'error' ? 'Start fehlgeschlagen' : 'Bereit zum Start');
    setText('statusSub', running ? `Lauscht auf allen Netzwerkschnittstellen (0.0.0.0), Port ${st.port}.` : 'Daten und Konfiguration sind geladen.');
    const err = $('errorBox');
    if (st.lastError) { err.textContent = st.lastError; err.classList.remove('hidden'); } else err.classList.add('hidden');

    const btn = $('btnToggle');
    btn.textContent = running ? 'Server stoppen' : 'Server starten';
    btn.className = 'btn block big ' + (running ? 'danger' : 'primary');
    btn.disabled = starting || busy;

    if (!portDirty && document.activeElement !== $('port')) $('port').value = st.config.port;
    $('port').disabled = running || starting;
    $('autoStart').checked = !!st.config.autoStart;

    // IP-Auswahl
    const sel = $('ipSelect');
    const opts = [{ v: '', l: 'Automatisch' }].concat((st.urls.all || []).map((a) => ({ v: a.address, l: `${a.address} (${a.name}${a.virtual ? ', virtuell' : ''})` })));
    const sig = opts.map((o) => o.v + o.l).join('|');
    if (sel.dataset.sig !== sig) {
      sel.innerHTML = '';
      for (const o of opts) { const op = document.createElement('option'); op.value = o.v; op.textContent = o.l; sel.appendChild(op); }
      sel.dataset.sig = sig;
    }
    sel.value = st.config.preferredIp && opts.some((o) => o.v === st.config.preferredIp) ? st.config.preferredIp : '';

    setText('url', running ? st.urls.primary : '–');
    setText('altUrl', running && st.urls.hostname ? `Alternativ: ${st.urls.hostname}${st.mdnsActive ? '' : ' (mDNS nicht aktiv)'}` : '');
    const others = (st.urls.all || []).filter((a) => a.url !== st.urls.primary).map((a) => a.address);
    setText('allIps', running && others.length ? `Weitere Adressen: ${others.join(', ')}` : (!(st.urls.all || []).length ? 'Keine Netzwerkverbindung erkannt – bitte mit dem WLAN verbinden.' : ''));
    $('btnCopy').disabled = !running;
    $('btnAdmin').disabled = !running;
    $('btnBrowser').disabled = !running;
    updateQr(running ? st.urls.primary : null);

    setText('online', st.online);
    setText('registered', st.counts.participants || 0);
    setText('messages', st.counts.messages || 0);
    setText('admins', st.adminOnline || 0);
    setText('eventName', st.event ? st.event.name : '');

    if (st.database) {
      const chip = $('dbChip');
      chip.textContent = st.database.ok ? 'OK' : 'Fehler';
      chip.className = 'chip ' + (st.database.ok ? 'green' : 'red');
      setText('dbFile', st.database.file);
      setText('dbSize', fmtBytes(st.database.size));
      setText('dbSaved', st.database.error ? `Fehler: ${st.database.error}` : fmtTime(st.database.lastSavedAt));
      setText('dbBackups', `${st.database.backupCount} (zuletzt ${fmtTime(st.database.lastBackupAt)}, automatisch alle ${st.config.backupIntervalMinutes} min)`);
    }
    setText('dataDir', st.dataDirInfo ? `${st.dataDir}${st.dataDirInfo.fallback ? ' – Ausweichordner, da der EXE-Ordner schreibgeschützt ist' : ''}` : st.dataDir);
    setText('version', `Version ${st.version}`);
    $('setupBanner').classList.toggle('hidden', !!st.adminConfigured);
    const lic = st.license;
    const li = $('licenseInfo');
    if (lic) {
      li.textContent = lic.licensed ? `Lizenziert für ${lic.licensee}` : `Testversion · max. ${lic.maxParticipants} Teilnehmer`;
      li.className = 'tiny ' + (lic.licensed ? 'dim' : 'trial');
      li.title = lic.licensed ? `Lizenz-Nr. ${lic.id}` : 'Lizenzschlüssel im Admin-Bereich unter Einstellungen → Lizenz eintragen';
    }
    $('fwBox').classList.toggle('hidden', st.platform !== 'win32');
  }

  function addLog(entry) {
    const box = $('logBox');
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 30;
    const line = document.createElement('div');
    line.className = entry.level;
    const ts = document.createElement('span');
    ts.className = 'ts';
    ts.textContent = new Date(entry.ts).toLocaleTimeString('de-DE') + '  ';
    line.appendChild(ts);
    line.appendChild(document.createTextNode(entry.msg));
    box.appendChild(line);
    while (box.childNodes.length > 400) box.removeChild(box.firstChild);
    if (atBottom) box.scrollTop = box.scrollHeight;
  }

  async function act(fn) {
    busy = true;
    if (status) render(status);
    try { return await fn(); } catch (e) {
      addLog({ ts: Date.now(), level: 'error', msg: e.message });
      return undefined;
    } finally {
      busy = false;
      render(await window.em.status());
    }
  }

  async function refreshFirewall() {
    if (!status || status.platform !== 'win32') return;
    try {
      const fw = await window.em.firewallStatus();
      $('fwText').textContent = fw.present ? `Firewall-Freigabe für Port ${fw.port} ist eingerichtet.` : `Keine Firewall-Freigabe für Port ${fw.port} gefunden.`;
      $('btnFirewall').textContent = fw.present ? 'Freigabe erneuern' : 'Firewall-Freigabe einrichten';
    } catch (e) { $('fwText').textContent = 'Firewall-Status unbekannt: ' + e.message; }
  }

  // ---- Ereignisse ------------------------------------------------------------
  $('btnToggle').addEventListener('click', () => act(async () => {
    if (status && status.state === 'running') return window.em.stop();
    const port = Number($('port').value);
    portDirty = false;
    await window.em.start(port);
    refreshFirewall();
    return null;
  }));
  $('port').addEventListener('input', () => { portDirty = true; });
  $('port').addEventListener('change', () => act(async () => { await window.em.updateConfig({ port: Number($('port').value) }); portDirty = false; refreshFirewall(); }));
  $('ipSelect').addEventListener('change', () => act(() => window.em.updateConfig({ preferredIp: $('ipSelect').value })));
  $('autoStart').addEventListener('change', () => act(() => window.em.updateConfig({ autoStart: $('autoStart').checked })));
  $('btnAdmin').addEventListener('click', () => act(() => window.em.openAdmin()));
  $('btnBrowser').addEventListener('click', () => act(() => window.em.openBrowser(status.urls.local)));
  $('btnDataDir').addEventListener('click', () => act(() => window.em.openDataDir('')));
  $('btnManual').addEventListener('click', () => act(() => window.em.openManual()));
  $('btnBackups').addEventListener('click', () => act(() => window.em.openDataDir('backups')));
  $('btnLogs').addEventListener('click', () => act(() => window.em.openDataDir('logs')));
  $('btnBackup').addEventListener('click', () => act(() => window.em.backupNow()));
  $('btnCopy').addEventListener('click', async () => {
    await window.em.copy(status.urls.primary);
    $('btnCopy').textContent = 'Kopiert ✓';
    setTimeout(() => { $('btnCopy').textContent = 'Adresse kopieren'; }, 1500);
  });
  $('btnFirewall').addEventListener('click', () => act(async () => {
    $('fwText').textContent = 'Bitte die Windows-Abfrage (Administratorrechte) bestätigen …';
    try { await window.em.firewallAdd(); } finally { refreshFirewall(); }
  }));

  // Ersteinrichtung
  const modal = $('setupModal');
  $('btnSetup').addEventListener('click', () => { modal.classList.remove('hidden'); $('setupCode').focus(); });
  $('setupCancel').addEventListener('click', () => modal.classList.add('hidden'));
  $('setupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const a = $('setupCode').value;
    const b = $('setupCode2').value;
    const err = $('setupError');
    err.classList.add('hidden');
    const fail = (m) => { err.textContent = m; err.classList.remove('hidden'); };
    if (a.length < 6) return fail('Der Admin-Code muss mindestens 6 Zeichen lang sein.');
    if (a !== b) return fail('Die beiden Eingaben stimmen nicht überein.');
    try {
      await window.em.setupAdmin(a);
      $('setupCode').value = ''; $('setupCode2').value = '';
      modal.classList.add('hidden');
      render(await window.em.status());
    } catch (ex) { fail(ex.message); }
  });

  setInterval(() => { $('clock').textContent = new Date().toLocaleTimeString('de-DE'); }, 1000);

  // Start
  (async () => {
    const st = await window.em.status();
    render(st);
    (await window.em.logs()).forEach(addLog);
    window.em.onStatus(render);
    window.em.onLog(addLog);
    refreshFirewall();
    if (!st.adminConfigured) { modal.classList.remove('hidden'); $('setupCode').focus(); }
    // Fallback-Aktualisierung (z. B. Uhrzeit der letzten Speicherung)
    setInterval(async () => { if (!busy) render(await window.em.status()); }, 5000);
  })();
})();
