// Shows the owner's notification when the app is closed, and opens the reminders on a tap (D26).
// Firebase registers this file by its name. It needs no Firebase settings: only our own server can send to it.
self.addEventListener('push', (event) => {
  const { notification, data } = event.data?.json() ?? {};
  if (!notification) return;
  event.waitUntil(
    self.registration.showNotification(notification.title, {
      body: notification.body,
      icon: '/icons/Icon-192.png',
      tag: 'reminders', // Today's takes the place of one left from yesterday.
      data: { path: data?.path ?? '/app' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data.path));
});
