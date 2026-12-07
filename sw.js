/* App shell + data: network-first, cached copy when offline. */
const VER = "gz-v1";
const SHELL = ["./", "index.html", "app/style.css", "app/app.js", "app/vendor/echarts.min.js",
  "manifest.webmanifest", "app/icon-192.png", "app/apple-touch-icon.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(VER).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VER).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.includes("/data/")) {
    const key = url.origin + url.pathname; // ignore ?v= so offline fallback works
    e.respondWith(fetch(e.request).then(r => { const cp = r.clone(); caches.open(VER).then(c => c.put(key, cp)); return r; })
      .catch(() => caches.match(key)));
    return;
  }
  // shell: network-first so new versions arrive immediately; cache when offline
  e.respondWith(fetch(e.request).then(r => { const cp = r.clone(); caches.open(VER).then(c => c.put(e.request, cp)); return r; })
    .catch(() => caches.match(e.request)));
});
