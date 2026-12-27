/**
 * Verbindet eine eingebettete App-Instanz (Handy oder Admin) mit dem simulierten
 * Server im übergeordneten Demo-Fenster. Ersetzt nur fetch() für /api-Aufrufe –
 * der App-Code selbst bleibt unverändert.
 */
export const demo = window.parent && window.parent !== window ? window.parent.EMDemo : null;

if (demo) {
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.startsWith('/api/')) return realFetch(input, init);
    let body;
    if (typeof init.body === 'string') { try { body = JSON.parse(init.body); } catch (_) { body = undefined; } }
    const r = await demo.request(init.method || 'GET', url, body);
    return new Response(JSON.stringify(r.data), { status: r.status, headers: { 'content-type': 'application/json' } });
  };
}

export function prepare(storageValues) {
  try { Object.entries(storageValues).forEach(([k, v]) => localStorage.setItem(k, v)); } catch (_) { /* ignorieren */ }
}

// Links, die die Demo verlassen würden (z. B. „Teilnehmer-Ansicht“ in neuem Tab), abfangen
if (demo) {
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (a && (a.target === '_blank' || /^\/(?!api)/.test(a.getAttribute('href') || '') && !a.onclick)) {
      if (a.target === '_blank' || a.getAttribute('href').startsWith('/zertifikat')) e.preventDefault();
    }
  }, true);
  // Interaktion melden (beendet die automatische Vorführung)
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) => window.addEventListener(ev, (e) => { if (e.isTrusted) demo.userActive(); }, { capture: true, passive: true }));
}
