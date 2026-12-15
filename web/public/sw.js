/* Event Manager – Service Worker
 * Zeigt System-Benachrichtigungen an und öffnet beim Antippen die App.
 * Keine Zwischenspeicherung, keine externen Verbindungen. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('notificationclick', (event) => {
  const data = event.notification.data || {};
  // Die Anzeige "aktuelle Aufgabe" bleibt stehen, alle anderen werden geschlossen
  if (!data.current) event.notification.close();
  const url = new URL(data.url || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin === self.location.origin) {
        await w.focus();
        w.postMessage({ type: 'em:navigate', url });
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
