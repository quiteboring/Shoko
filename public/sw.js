const VERSION = "v1";
const CACHE = "shoko-" + VERSION;

const SHELL = [
  "/",
  "/manifest.webmanifest",
  "/css/base.css",
  "/css/chapters.css",
  "/css/layout.css",
  "/css/reader.css",
  "/css/responsive.css",
  "/css/series.css",
  "/js/api-cache.js",
  "/js/api.js",
  "/js/app.js",
  "/js/chapter-list.js",
  "/js/dom.js",
  "/js/group.js",
  "/js/media.js",
  "/js/reader.js",
  "/js/router.js",
  "/js/search.js",
  "/js/series-cache.js",
  "/js/series.js",
  "/js/sources.js",
  "/js/state.js",
  "/images/icons/app-192.png",
  "/images/icons/app-512.png",
  "/images/icons/app-maskable-512.png",
  "/images/icons/apple-touch-iconv2.png",
  "/images/icons/favicon-32.png",
  "/images/icons/gear.svg",
  "/images/icons/redirect.svg",
  "/images/icons/search.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(SHELL.map((path) => cache.add(path).catch(() => {})));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith("shoko-") && key !== CACHE)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/img") return;

  event.respondWith(handle(event, request));
});

async function handle(event, request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok && response.type === "basic") {
      event.waitUntil(cache.put(request, response.clone()));
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (request.mode === "navigate") {
      const shell = await cache.match("/");
      if (shell) return shell;
    }
    return Response.error();
  }
}
