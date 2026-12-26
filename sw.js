/**
 * Bundeli Bhaiya Service Worker
 * Provides offline-first caching for the PWA app shell and local assets.
 */

const CACHE_NAME = "bundeli-bhaiya-v1";

const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./icons/icon.svg",
  "./css/app.css",
  "./js/db.js",
  "./js/accounting.js",
  "./js/closing.js",
  "./js/reports.js",
  "./js/backup.js",
  "./js/app.js"
];

const CDN_ASSETS = [
  "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css",
  "https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.min.css",
  "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js",
  "https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      // Cache core app files first
      await cache.addAll(APP_SHELL);
      // Try caching CDN files; do not fail install if one CDN request fails
      await Promise.allSettled(
        CDN_ASSETS.map((url) =>
          fetch(url, { mode: "cors" }).then((resp) => {
            if (resp.ok) return cache.put(url, resp);
          })
        )
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((oldKey) => caches.delete(oldKey))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  // Navigation requests: network first with cached index.html fallback
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((resp) => {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put("./index.html", clone));
          return resp;
        })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  // App assets & CDN files: cache first, update cache in background if online
  event.respondWith(
    caches.match(req).then((cached) => {
      const fetchPromise = fetch(req)
        .then((resp) => {
          if (resp && resp.ok && (resp.type === "basic" || resp.type === "cors")) {
            const clone = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return resp;
        })
        .catch(() => cached);

      return cached || fetchPromise;
    })
  );
});