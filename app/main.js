// Punto de entrada: shell (cabecera + navegación), router por hash y tema.
import { state, loadStatic, onChange } from './state.js';
import { icon, $, esc } from './ui/dom.js';
import { store } from './core/store.js';

export const VERSION = '1.10.0';

const NAV = [
  { group: null, items: [{ path: '/', label: 'Inicio', icon: 'home' }] },
  { group: 'Planificar', items: [
    { path: '/survey', label: 'Cuestionario de sitio', icon: 'report' },
    { path: '/sizing', label: 'Sizing', icon: 'inventory' },
    { path: '/netplan', label: 'Red HCI', icon: 'network' },
    { path: '/runbook', label: 'Runbook y air-gapped', icon: 'play' },
  ] },
  { group: 'Recoger datos', items: [
    { path: '/collector', label: 'Collector', icon: 'terminal' },
    { path: '/load', label: 'Cargar bundle', icon: 'upload' },
  ] },
  { group: 'Analizar', items: [
    { path: '/preflight', label: 'Preflight', icon: 'checklist', badge: () => badge(state.results.preflight) },
    { path: '/health', label: 'Health check', icon: 'heart', badge: () => badge(state.results.health) },
    { path: '/logs', label: 'Analizador de logs', icon: 'logs', badge: () => state.logs ? `<span class="tag sm ${state.logs.findings.some((f) => f.severity === 'critical') ? 'red' : 'gray'}">${state.logs.findings.length}</span>` : '' },
    { path: '/inventory', label: 'Inventario', icon: 'inventory' },
    { path: '/asbuilt', label: 'Documento as-built', icon: 'doc' },
    { path: '/compare', label: 'Comparar bundles', icon: 'compare' },
    { path: '/upgrade', label: 'Preparar actualización', icon: 'upgrade' },
    { path: '/support', label: 'Paquete para soporte IBM', icon: 'support' },
  ] },
  { group: 'Gestionar', items: [
    { path: '/clients', label: 'Clientes', icon: 'users' },
    { path: '/signatures', label: 'Firmas de logs', icon: 'tag' },
    { path: '/settings', label: 'Ajustes', icon: 'settings' },
  ] },
];

function badge(r) {
  if (!r) return '';
  const f = r.results.filter((x) => x.status === 'fail').length;
  const w = r.results.filter((x) => x.status === 'warn').length;
  if (f) return `<span class="tag sm red">${f}</span>`;
  if (w) return `<span class="tag sm yellow">${w}</span>`;
  return `<span class="tag sm green">${icon('check', 12)}</span>`;
}

const ROUTES = {
  '/': () => import('./views/home.js'),
  '/survey': () => import('./views/survey.js'),
  '/sizing': () => import('./views/sizing.js'),
  '/netplan': () => import('./views/netplan.js'),
  '/runbook': () => import('./views/runbook.js'),
  '/asbuilt': () => import('./views/asbuilt.js'),
  '/compare': () => import('./views/compare.js'),
  '/upgrade': () => import('./views/upgrade.js'),
  '/support': () => import('./views/support.js'),
  '/collector': () => import('./views/collector.js'),
  '/load': () => import('./views/load.js'),
  '/preflight': () => import('./views/checks.js').then((m) => ({ render: (el) => m.render(el, 'preflight') })),
  '/health': () => import('./views/checks.js').then((m) => ({ render: (el) => m.render(el, 'health') })),
  '/logs': () => import('./views/logs.js'),
  '/inventory': () => import('./views/inventory.js'),
  '/clients': () => import('./views/clients.js'),
  '/signatures': () => import('./views/signatures.js'),
  '/settings': () => import('./views/settings.js'),
};

function renderNav() {
  const cur = location.hash.slice(1).split('?')[0] || '/';
  $('#sideNav').innerHTML = NAV.map((g) =>
    (g.group ? `<div class="group">${g.group}</div>` : '') +
    g.items.map((it) => `<a href="#${it.path}" class="${cur === it.path ? 'active' : ''}" ${cur === it.path ? 'aria-current="page"' : ''}>${icon(it.icon)}<span>${it.label}</span><span class="badge">${it.badge ? it.badge() : ''}</span></a>`).join('')
  ).join('') + `<div class="foot">v${VERSION} · Los datos se procesan en este navegador y no se envían a ningún servidor.</div>`;
}

async function renderHeader() {
  const c = state.clientId ? await store.get('clients', state.clientId).catch(() => null) : null;
  $('#ctxClient').innerHTML = c ? `${icon('users')}<strong>${esc(c.name)}</strong>` : `${icon('users')}<span>Sin cliente</span>`;
  $('#ctxBundle').innerHTML = state.bundle ? `${icon('folder')}<strong>${esc(state.bundleName)}</strong>` : '';
  $('#ctxBundle').classList.toggle('hidden', !state.bundle);
}

let current = null;
async function route() {
  const path = location.hash.slice(1).split('?')[0] || '/';
  const loader = ROUTES[path] || ROUTES['/'];
  document.body.classList.remove('nav-open');
  renderNav();
  const main = $('#main');
  try {
    const mod = await loader();
    current = path;
    main.innerHTML = '';
    const page = document.createElement('div');
    page.className = 'page';
    main.appendChild(page);
    await mod.render(page);
    main.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  } catch (e) {
    console.error(e);
    const stale = /module|import|fetch/i.test(e.message || '');
    main.innerHTML = `<div class="page"><div class="notification error">${icon('error')}<div><b>Error cargando la vista.</b>${esc(e.message)}${stale ? '<div style="margin-top:8px">Suele pasar justo después de publicar una versión nueva: el navegador mezcla ficheros de la versión anterior. <button class="btn sm" id="hardReload" style="margin-left:8px">Actualizar la aplicación</button></div>' : ''}</div></div></div>`;
    const hr = document.getElementById('hardReload');
    if (hr) hr.onclick = async () => {
      // Borra solo la caché de la aplicación (no los datos de IndexedDB: clientes, planes, cuestionarios…)
      try { for (const k of await caches.keys()) await caches.delete(k); for (const r of await navigator.serviceWorker?.getRegistrations?.() || []) await r.unregister(); } catch {}
      location.reload();
    };
  }
}

function initTheme() {
  const btn = $('#themeBtn');
  btn.innerHTML = icon('moon', 20);
  btn.onclick = () => {
    const dark = document.documentElement.dataset.theme !== 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : '';
    try { localStorage.setItem('fdt-theme', dark ? 'dark' : 'light'); } catch {}
    if (current === '/logs' || current === '/') route();
  };
}

async function init() {
  $('#menuBtn').innerHTML = icon('menu', 20);
  $('#menuBtn').onclick = () => document.body.classList.toggle('nav-open');
  $('#privacy').innerHTML = `${icon('lock')} Procesamiento local`;
  initTheme();
  try {
    await loadStatic();
  } catch (e) {
    $('#main').innerHTML = `<div class="page"><div class="notification error">${icon('error')}<div><b>No se pudieron cargar los datos del repositorio.</b>Si abriste index.html con doble clic (file://), sírvelo con un servidor web: <code>python3 -m http.server</code>. Detalle: ${esc(e.message)}</div></div></div>`;
    return;
  }
  onChange(() => { renderNav(); renderHeader(); });
  window.addEventListener('hashchange', route);
  renderHeader();
  route();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

init();
