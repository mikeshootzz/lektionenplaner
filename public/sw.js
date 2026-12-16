// Offline support. Pages: network first, so a deploy shows up on the next online visit.
// Everything else (hashed bundles, vorlage.pdf, icons): served from cache, refreshed in the background.
// Cross-origin requests (the draw.io editor) are left alone: sketches need a connection.
const CACHE = 'lektionenplaner-v1'
const PRECACHE = ['./', 'vorlage.pdf', 'manifest.webmanifest', 'favicon.svg', 'icon-192.png']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone()
          caches.open(CACHE).then((cache) => cache.put('./', copy))
          return response
        })
        .catch(() => caches.match('./')),
    )
    return
  }

  // ponytail: old hashed bundles pile up in the cache until CACHE is bumped; fine at this app's size
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(request)
      const fresh = fetch(request).then((response) => {
        if (response.ok) cache.put(request, response.clone())
        return response
      })
      return cached ?? fresh
    }),
  )
})
