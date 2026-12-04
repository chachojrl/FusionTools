// Service worker: guarda la app en caché para que funcione sin conexión
// (útil cuando estás en la VPN de un cliente sin salida a internet).
// Estrategia: stale-while-revalidate para ficheros del propio sitio.
const CACHE = 'fdt-v1.10.0';
const CORE = [
  './', 'index.html', 'assets/styles.css', 'app/main.js', 'app/state.js', 'app/actions.js',
  'app/core/archive.js', 'app/core/bundle.js', 'app/core/model.js', 'app/core/matrix.js', 'app/core/steps.js', 'app/core/ipv4.js', 'app/core/xlsx.js', 'app/core/htmldoc.js', 'app/core/rules.js', 'app/core/store.js',
  'app/modules/preflight-rules.js', 'app/modules/health-rules.js', 'app/modules/remediation.js', 'app/modules/netplan.js', 'app/modules/sizing.js', 'app/modules/survey.js', 'app/modules/runbook.js', 'app/modules/asbuilt.js', 'app/modules/compare.js', 'app/modules/upgrade.js', 'app/modules/support.js', 'app/core/redact.js',
  'app/logs/normalize.js', 'app/logs/drain.js', 'app/logs/engine.js', 'app/logs/incidents.js', 'app/logs/noise.js', 'app/workers/logs.worker.js',
  'app/ui/dom.js', 'app/ui/charts.js', 'app/ui/report.js', 'app/ui/steps.js',
  'app/views/home.js', 'app/views/collector.js', 'app/views/load.js', 'app/views/checks.js', 'app/views/logs.js', 'app/views/netplan.js', 'app/views/sizing.js', 'app/views/survey.js', 'app/views/runbook.js', 'app/views/asbuilt.js', 'app/views/compare.js', 'app/views/upgrade.js', 'app/views/support.js',
  'app/views/inventory.js', 'app/views/clients.js', 'app/views/signatures.js', 'app/views/settings.js',
  'data/compat-matrix.json', 'signatures/index.json', 'collector/collector.sh',
  'vendor/fonts/IBMPlexSans-Regular.woff2', 'vendor/fonts/IBMPlexSans-SemiBold.woff2', 'vendor/fonts/IBMPlexSans-Light.woff2',
  'vendor/fonts/IBMPlexMono-Regular.woff2', 'vendor/fonts/IBMPlexMono-SemiBold.woff2',
];

self.addEventListener('install', (e) => {
  // cache: 'reload' evita copiar al caché nuevo ficheros antiguos de la caché HTTP del navegador (GitHub Pages los sirve con max-age)
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/samples/')) return; // los ejemplos no se cachean
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    const net = (e.request.mode === 'navigate' ? fetch(e.request) : fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' })).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});
