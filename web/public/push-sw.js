// Notifications push : code ajouté au service worker généré par vite-plugin-pwa (importScripts).
// Le serveur envoie { title, body, tag } ; la notification s'affiche même application fermée.

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'MyLittleWallet';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      tag: data.tag || 'mylittlewallet',
      icon: './icons/icon-192.png',
      data: { url: './' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => 'focus' in client);
      if (open) return open.focus();
      return self.clients.openWindow(event.notification.data?.url || './');
    }),
  );
});
