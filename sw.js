self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter(k => /^planner-v\d+$/.test(k)).map(k => caches.delete(k)));
  await self.clients.claim();
})()));
// No response interception. Never cache database responses or credentials.
