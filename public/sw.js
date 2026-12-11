const CACHE_VERSION = "pos-grosir-v7";
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const PAGE_CACHE = `${CACHE_VERSION}-pages`;

// Dukung deploy subpath (mis. /demo-vibeumkm-grosir). Base diturunkan dari
// lokasi sw.js sendiri: <base>/sw.js
const BASE = new URL(self.registration.scope).pathname.replace(/\/$/, "");
const p = (path) => `${BASE}${path}`;

// JANGAN precache halaman terautentikasi (/kasir): respons yang tersimpan bisa
// berisi data sesi/role sebelumnya pada perangkat bersama.
// Hanya aset publik. "/" TIDAK di-precache: server me-redirect ke /kasir
// sehingga HTML terautentikasi bisa tersimpan sebagai key "/".
const PRECACHE_URLS = [p("/login"), p("/manifest.webmanifest")];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

// Halaman terautentikasi di PAGE_CACHE harus hilang saat logout / sesi berakhir,
// agar user berikutnya di perangkat yang sama tidak melihat konten sesi lama.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "CLEAR_PAGE_CACHE") {
    // Hapus SEMUA cache aplikasi: PAGE_CACHE + STATIC_CACHE (precache "/" lama
    // dapat berisi HTML /kasir). Aset statis akan diisi ulang saat online.
    event.waitUntil(
      Promise.all([caches.delete(PAGE_CACHE), caches.delete(STATIC_CACHE)])
    );
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("pos-grosir-") && key !== STATIC_CACHE && key !== PAGE_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function stripBase(pathname) {
  if (!BASE) return pathname;
  if (pathname === BASE || pathname.startsWith(BASE + "/")) {
    return pathname.slice(BASE.length) || "/";
  }
  return pathname;
}

function isStaticAsset(url) {
  const pathname = stripBase(url.pathname);
  return (
    pathname.startsWith("/_next/static/") ||
    pathname.startsWith("/icons/") ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/favicon.ico"
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const pathname = stripBase(url.pathname);

  // Never cache API responses (sensitive data handled by IndexedDB on client).
  if (pathname.startsWith("/api/")) {
    event.respondWith(fetch(request));
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      })
    );
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(PAGE_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          const fallback = await caches.match(p("/"));
          if (fallback) return fallback;
          // Offline dan tidak ada cache: balas teks jelas, bukan undefined
          // (respondWith(undefined) memicu TypeError di browser).
          return new Response("Offline — sambungkan kembali ke jaringan.", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          });
        })
    );
    return;
  }

  // RSC payload & request dinamis: network-only (jangan pernah disimpan).
  if (url.searchParams.has("_rsc") || request.headers.get("RSC") === "1") {
    event.respondWith(fetch(request));
    return;
  }

  // Default: network-only untuk GET dinamis. Cache hanya aset statis di atas,
  // agar respons berisi data sesi tidak tersimpan lintas user.
  event.respondWith(
    fetch(request).catch(
      async () =>
        (await caches.match(request)) ??
        new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } })
    )
  );
});
