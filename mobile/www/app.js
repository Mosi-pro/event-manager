'use strict';
/* Startseite der iOS-App: Server wählen, Adresse eingeben oder QR-Code scannen.
   Danach wird die unveränderte Event-Manager-Oberfläche des Servers geladen. */
(function () {
  const $ = (s) => document.querySelector(s);
  const KEY = 'em_servers';
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (_) { return []; } };
  const save = (l) => localStorage.setItem(KEY, JSON.stringify(l.slice(0, 20)));

  /** "85.214.10.20:4001", "http://…/admin", "event-manager.local:3000" → { base, path } */
  function parse(input) {
    let s = String(input || '').trim();
    if (!s) return null;
    if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
    let u;
    try { u = new URL(s); } catch (_) { return null; }
    if (!u.hostname || !/^[a-z0-9.-]+$/i.test(u.hostname)) return null;
    return { base: `${u.protocol}//${u.host}`, path: u.pathname + u.search };
  }

  function remember(base, name) {
    const l = load().filter((x) => x.base !== base);
    const old = load().find((x) => x.base === base);
    l.unshift({ base, name: name || (old && old.name) || '', last: Date.now() });
    save(l);
  }

  let leaving = null;
  function open(base, path, name) {
    remember(base, name);
    $('#loadMsg').textContent = 'Verbinde mit ' + base.replace(/^https?:\/\//, '') + ' …';
    $('#loading').hidden = false;
    clearTimeout(leaving);
    // Bleibt die Seite hier stehen, war der Server nicht erreichbar
    leaving = setTimeout(() => {
      $('#loading').hidden = true;
      $('#err').textContent = 'Der Server antwortet nicht. Adresse und Internet- bzw. WLAN-Verbindung prüfen.';
    }, 12000);
    window.location.href = base + (path || '/');
  }
  $('#loadCancel').addEventListener('click', () => { clearTimeout(leaving); window.stop(); $('#loading').hidden = true; });
  window.addEventListener('pageshow', () => { $('#loading').hidden = true; clearTimeout(leaving); render(); });

  function render() {
    const l = load();
    $('#saved').innerHTML = l.map((s, i) => `
      <div class="srv">
        <div class="top"><div><div class="n">${esc(s.name || s.base.replace(/^https?:\/\//, ''))}</div><div class="a">${esc(s.base.replace(/^https?:\/\//, ''))}</div></div>
          <button class="del" data-del="${i}" aria-label="Entfernen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
        <div class="row"><button class="btn" data-open="${i}" data-path="/">Teilnehmer</button><button class="btn" data-open="${i}" data-path="/admin">Admin</button></div>
      </div>`).join('');
  }
  $('#saved').addEventListener('click', (e) => {
    const o = e.target.closest('[data-open]');
    if (o) { const s = load()[Number(o.dataset.open)]; if (s) open(s.base, o.dataset.path, s.name); return; }
    const d = e.target.closest('[data-del]');
    if (d) { const l = load(); const s = l[Number(d.dataset.del)]; if (s && confirm(`„${s.name || s.base}“ aus der Liste entfernen?`)) { l.splice(Number(d.dataset.del), 1); save(l); render(); } }
  });

  let mode = 'app';
  $('#modeSeg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]'); if (!b) return;
    mode = b.dataset.mode;
    document.querySelectorAll('#modeSeg button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  });
  $('#addForm').addEventListener('submit', (e) => {
    e.preventDefault();
    $('#err').textContent = '';
    const f = new FormData(e.target);
    const p = parse(f.get('addr'));
    if (!p) { $('#err').textContent = 'Bitte eine gültige Adresse eingeben, z. B. 85.214.10.20:4001'; return; }
    const path = p.path && p.path !== '/' ? p.path : (mode === 'admin' ? '/admin' : '/');
    open(p.base, path, String(f.get('name') || '').trim());
  });

  // ---------------------------------------------- QR-Scanner (Kamera im App-Fenster)
  let stream = null;
  let raf = 0;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  async function startScan() {
    $('#err').textContent = '';
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    } catch (_) {
      $('#err').textContent = 'Kein Kamerazugriff. Bitte in den iPhone-Einstellungen unter „Event Manager“ die Kamera erlauben.';
      return;
    }
    const v = $('#video');
    v.srcObject = stream;
    await v.play().catch(() => {});
    $('#scanMsg').textContent = 'QR-Code in den Rahmen halten';
    $('#scanner').hidden = false;
    tick();
  }
  function stopScan() {
    cancelAnimationFrame(raf);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    $('#scanner').hidden = true;
  }
  function tick() {
    const v = $('#video');
    if (v.readyState >= 2 && v.videoWidth) {
      const w = 480; const h = Math.round((v.videoHeight / v.videoWidth) * w);
      canvas.width = w; canvas.height = h;
      ctx.drawImage(v, 0, 0, w, h);
      const code = window.jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
      if (code && code.data) {
        const p = parse(code.data);
        if (p && /^https?:/i.test(code.data.trim())) {
          stopScan();
          if (navigator.vibrate) navigator.vibrate(40);
          open(p.base, p.path || '/');
          return;
        }
        $('#scanMsg').textContent = 'Das ist kein Event-Manager-Code.';
      }
    }
    raf = requestAnimationFrame(tick);
  }
  $('#scanBtn').addEventListener('click', startScan);
  $('#scanClose').addEventListener('click', stopScan);

  render();
})();
