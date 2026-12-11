// Service worker cleanup for jamesblair.me
//
// Earlier versions of the site registered a cache-first service worker at
// /sw.js. Browsers that installed it can keep serving the old design from
// that cache. The site no longer registers a worker, but browsers still check
// this URL for updates, so this file replaces the old worker with one that
// deletes every cache it made, unregisters itself, and reloads any open tabs
// so they get the live site from the network.
//
// Keep this file in place (it has no fetch handler, so it never intercepts
// requests) until old installs have had time to pick it up.

self.addEventListener('install', () => {
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
        await self.registration.unregister();
        const clients = await self.clients.matchAll({ type: 'window' });
        clients.forEach((client) => {
            if ('navigate' in client) {
                client.navigate(client.url);
            }
        });
    })());
});
