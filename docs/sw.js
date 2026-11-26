/* Service worker: gør appen hurtig og brugbar uden net (fx i butikken med dårlig dækning).
   - App-filerne gemmes på telefonen.
   - Data (tilbud) hentes altid nyt, når der er net; ellers bruges sidste udgave.
   Hæv VERSION, når app-filerne ændres. */
const VERSION = "tj-v12";
const SHELL = ["./", "index.html", "style.css", "app.js", "meals.js", "personal.js", "manifest.webmanifest",
  "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;   // eksterne kald (kort, billeder) røres ikke
  // Net først, så både app og tilbud altid er nyeste udgave. Uden net: sidste gemte udgave.
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
