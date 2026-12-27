'use strict';
/**
 * Füllt einen frischen Vorschau-Server (npm run iphone) mit Beispieldaten.
 * Nutzt denselben Demo-Modus wie der Admin-Bereich (Einstellungen → Demo-Modus).
 */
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
  await j('/api/admin/demo/load', { method: 'POST', token });
}

module.exports = { seedDemo };
