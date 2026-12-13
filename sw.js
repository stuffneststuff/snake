/* Stuffchat service worker: system notifications that stack, and click-to-focus.
   Keep this file next to stuffchat.html (same folder, served over https). */
const VERSION = "stuffchat-sw-1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

// Mirror how many notifications are showing as an app-icon badge (installed PWAs, where supported).
async function updateBadge() {
  try {
    const n = (await self.registration.getNotifications()).length;
    if (self.navigator.setAppBadge) { n ? await self.navigator.setAppBadge(n) : await self.navigator.clearAppBadge(); }
  } catch (e) {}
}
self.addEventListener("notificationclose", e => e.waitUntil(updateBadge()));

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const data = e.notification.data || {};
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const target = wins.find(w => w.visibilityState === "visible") || wins[0];
    if (target) {
      await target.focus();
      target.postMessage({ type: "notification-click", data, action: e.action });
    } else {
      await self.clients.openWindow(self.registration.scope);
    }
    await updateBadge();
  })());
});

// Pages can also ask the worker to show or clear notifications.
self.addEventListener("message", e => {
  const m = e.data || {};
  if (m.type === "show") {
    e.waitUntil(self.registration.showNotification(m.title || "Stuffchat", m.options || {}).then(updateBadge));
  } else if (m.type === "clear") {
    e.waitUntil(self.registration.getNotifications().then(list =>
      list.filter(n => !m.chatKey || (n.data && n.data.chatKey === m.chatKey)).forEach(n => n.close())).then(updateBadge));
  }
});
