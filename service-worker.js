self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_) { data = { body: event.data?.text() || 'Une mise à jour est disponible dans l’administration OVR.' }; }
  event.waitUntil(self.registration.showNotification(data.title || 'OVR — Administration', {
    body: data.body || 'Une nouvelle inscription nécessite votre attention.',
    icon: '/assets/logo-ovr-transparent.png', badge: '/assets/logo-ovr-transparent.png',
    data: { url: data.url || '/administration.html' }, tag: data.tag || 'ovr-admin-update'
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(clients.openWindow(event.notification.data?.url || '/administration.html'));
});
