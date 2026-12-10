/* Offline-Speicher: immer zuerst das Netz (für Updates), sonst die gespeicherte Kopie */
const CACHE = "meister-lernapp-v1";
const CORE = ["./", "index.html", "boot.js", "main.js", "data.json", "manifest.webmanifest", "icon-192.png", "icon-512.png", "apple-touch-icon.png"];
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).catch(() => {})); });
self.addEventListener("activate", e => { e.waitUntil(self.clients.claim()); });
self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if(req.method !== "GET" || url.origin !== location.origin) return;
  const key = url.origin + url.pathname;
  /* Fotos ändern sich nie (neue Fassung = neuer Dateiname): erst Speicher, sonst Netz */
  if(/\/img\//.test(url.pathname)){ e.respondWith(caches.match(key).then(m => m || fetch(req).then(res => { if(res.ok){ const copy = res.clone(); caches.open(CACHE).then(c => c.put(key, copy)); } return res; }))); return; }
  e.respondWith(fetch(req, { cache: "no-cache" }).then(res => {
    if(res.ok){ const copy = res.clone(); caches.open(CACHE).then(c => c.put(key, copy)); }
    return res;
  }).catch(() => caches.match(key).then(m => m || caches.match(url.origin + url.pathname.replace(/[^/]*$/, "index.html")))));
});
