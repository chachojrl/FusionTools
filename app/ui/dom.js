// Utilidades de interfaz: plantillas HTML seguras, iconos, formato, toasts, modales.

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** html`...` con escape automático de valores (usa raw() para HTML ya seguro) */
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => {
    out += s;
    if (i < vals.length) {
      const v = vals[i];
      if (v == null || v === false) return;
      if (Array.isArray(v)) out += v.map((x) => (x && x.__raw ? x.s : esc(x))).join('');
      else out += v && v.__raw ? v.s : esc(v);
    }
  });
  return { __raw: true, s: out, toString() { return out; } };
}
export const raw = (s) => ({ __raw: true, s: String(s ?? ''), toString() { return this.s; } });

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// Iconos 16/20 px (trazos simples estilo Carbon)
const P = {
  home: 'M8 1.5 1 7.2l.7.8L3 7v7h4v-4h2v4h4V7l1.3 1 .7-.8z',
  upload: 'M3 13h10v1H3zm5-11L4 6l.7.7L7.5 3.9V11h1V3.9l2.8 2.8L12 6z',
  download: 'M3 13h10v1H3zm5-2 4-4-.7-.7-2.8 2.8V2h-1v7.1L4.7 6.3 4 7z',
  check: 'M6.5 11.3 3 7.8l.7-.7 2.8 2.8 5.8-5.8.7.7z',
  checklist: 'M2 3h2v2H2zm0 4h2v2H2zm0 4h2v2H2zm4-7.5h8v1H6zm0 4h8v1H6zm0 4h8v1H6z',
  heart: 'M8 14 2.2 8.3A3.4 3.4 0 0 1 8 3.6a3.4 3.4 0 0 1 5.8 4.7z',
  logs: 'M2 2h12v12H2zm1 1v10h10V3zm1 1.5h8v1H4zm0 2.5h8v1H4zm0 2.5h5v1H4z',
  terminal: 'M1 2h14v12H1zm1 1v10h12V3zm1.6 2.4.7-.7L6.6 7 4.3 9.3l-.7-.7L5.2 7zM7 9h4v1H7z',
  inventory: 'M2 2h12v3H2zm1 4h10v8H3zm3 2v1h4V8z',
  users: 'M6 7a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5zm-5 7c0-2.8 2.2-5 5-5s5 2.2 5 5zm10.5-7a2 2 0 1 0-1.4-3.4A3.5 3.5 0 0 1 10.6 7zM12 9.3c1.7.6 3 2.3 3 4.7h-3c0-1.9-.8-3.6-2-4.7z',
  tag: 'M1.5 1.5h6l7 7-6 6-7-7zm3 2a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
  settings: 'M13.5 8.5V7.5l1.4-1.1-1.5-2.6-1.7.6-.9-.5L10.5 2h-3l-.3 1.9-.9.5-1.7-.6-1.5 2.6 1.4 1.1v1L1.1 9.6l1.5 2.6 1.7-.6.9.5.3 1.9h3l.3-1.9.9-.5 1.7.6 1.5-2.6zM9 10.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z',
  menu: 'M2 4h12v1H2zm0 3.5h12v1H2zm0 3.5h12v1H2z',
  moon: 'M6.3 2.1A6 6 0 1 0 13.9 9.7 5 5 0 0 1 6.3 2.1z',
  lock: 'M4 7V5a4 4 0 0 1 8 0v2h1v7H3V7zm1 0h6V5a3 3 0 0 0-6 0z',
  chev: 'M6 4.3 6.7 3.6 11.1 8l-4.4 4.4L6 11.7 9.7 8z',
  close: 'M12 4.7 11.3 4 8 7.3 4.7 4 4 4.7 7.3 8 4 11.3l.7.7L8 8.7l3.3 3.3.7-.7L8.7 8z',
  search: 'M14.5 13.8 10.9 10.2a5 5 0 1 0-.7.7l3.6 3.6zM3 6.5a3.5 3.5 0 1 1 7 0 3.5 3.5 0 0 1-7 0z',
  copy: 'M5 1h8v10H5zm1 1v8h6V2zM3 4v11h8v-1H4V4z',
  add: 'M8.5 7.5V3h-1v4.5H3v1h4.5V13h1V8.5H13v-1z',
  trash: 'M5 2h6v1h3v1H2V3h3zm-1 3h8l-.6 9H4.6zm2 1.5v6h1v-6zm3 0v6h1v-6z',
  edit: 'M2 12v2h2l7.4-7.4-2-2zm11.7-6.3a.8.8 0 0 0 0-1.1l-1.3-1.3a.8.8 0 0 0-1.1 0l-1 1 2.4 2.4z',
  report: 'M3 1h7l3 3v11H3zm1 1v12h8V5H9V2zm1 6h6v1H5zm0 2h6v1H5zm0 2h4v1H5z',
  play: 'M4 2v12l9-6z',
  info: 'M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zm-.5 3h1v1.5h-1zm2 8h-3v-1h1V8h-1V7h2v4h1z',
  warn: 'M8 1 .5 14.5h15zm-.5 4.5h1v5h-1zm.5 7.8a.7.7 0 1 1 0-1.4.7.7 0 0 1 0 1.4z',
  error: 'M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zm2.8 9.1-.7.7L8 8.7l-2.1 2.1-.7-.7L7.3 8 5.2 5.9l.7-.7L8 7.3l2.1-2.1.7.7L8.7 8z',
  success: 'M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zM7 11 4 8l.7-.7L7 9.6l4.3-4.3.7.7z',
  skip: 'M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zm-3.5 6.5h7v1h-7z',
  folder: 'M1 3h5l1.5 1.5H15V13H1zm1 1v8h12V5.5H7.1L5.6 4z',
  doc: 'M3 1h7l3 3v11H3zm1 1v12h8V5H9V2z',
  compare: 'M2 2h5v12H2zm1 1v10h3V3zm6-1h5v12H9zm1 1v10h3V3z',
  support: 'M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zm0 1a6 6 0 0 1 3.9 1.4L9.8 5.5a3 3 0 0 0-3.6 0L4.1 3.4A6 6 0 0 1 8 2zM3.4 4.1l2.1 2.1a3 3 0 0 0 0 3.6l-2.1 2.1a6 6 0 0 1 0-7.8zm9.2 0a6 6 0 0 1 0 7.8l-2.1-2.1a3 3 0 0 0 0-3.6zM8 6a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm-1.8 4.5a3 3 0 0 0 3.6 0l2.1 2.1a6 6 0 0 1-7.8 0z',
  upgrade: 'M8 1.5 3 6.5l.7.7L7.5 3.4V14h1V3.4l3.8 3.8.7-.7z',
  network: 'M7.5 1h1v3h-1zM2 6h12v1H8.5v2h-1V7H2zM1 10h4v4H1zm5 0h4v4H6zm5 0h4v4h-4z',
  link: 'M6.5 9.5 9.5 6.5l.7.7-3 3zM4 8.5l-1.5 1.5a2.1 2.1 0 0 0 3 3L7 11.5l.7.7L6.2 13.7a3.1 3.1 0 0 1-4.4-4.4L3.3 7.8zm8-1L13.5 6a2.1 2.1 0 0 0-3-3L9 4.5l-.7-.7 1.5-1.5a3.1 3.1 0 0 1 4.4 4.4l-1.5 1.5z',
};
export function icon(name, size = 16, cls = '') {
  const d = P[name] || P.info;
  return raw(`<svg class="ico ${cls}" width="${size}" height="${size}" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`);
}

// Estado de reglas: icono + texto + color
const ST = {
  fail: { icon: 'error', color: 'var(--support-error)', label: 'Fallo', tag: 'red' },
  warn: { icon: 'warn', color: 'var(--support-warning)', label: 'Aviso', tag: 'yellow' },
  ok: { icon: 'success', color: 'var(--support-success)', label: 'OK', tag: 'green' },
  info: { icon: 'info', color: 'var(--support-info)', label: 'Info', tag: 'blue' },
  skip: { icon: 'skip', color: 'var(--text-placeholder)', label: 'Sin datos', tag: 'gray' },
};
export function statusEl(st) {
  const s = ST[st] || ST.info;
  return html`<span class="status"><span style="color:${s.color};display:inline-flex">${icon(s.icon)}</span>${s.label}</span>`;
}
export const statusTag = (st) => ST[st]?.tag || 'gray';

// Severidad de hallazgos de logs
export const SEVERITY = {
  critical: { label: 'Crítico', tag: 'red', icon: 'error', color: 'var(--support-error)', order: 4 },
  high: { label: 'Alto', tag: 'orange', icon: 'warn', color: 'var(--support-caution)', order: 3 },
  medium: { label: 'Medio', tag: 'yellow', icon: 'warn', color: 'var(--support-warning)', order: 2 },
  low: { label: 'Bajo', tag: 'blue', icon: 'info', color: 'var(--support-info)', order: 1 },
  info: { label: 'Info', tag: 'gray', icon: 'info', color: 'var(--text-secondary)', order: 0 },
};
export function sevTag(sev) {
  const s = SEVERITY[sev] || SEVERITY.medium;
  return html`<span class="tag ${s.tag}">${icon(s.icon, 12)} ${s.label}</span>`;
}

// Formato
export const fmtNum = (n) => (n == null ? '—' : Number(n).toLocaleString('es-ES'));
export function fmtTime(t, withDate = true) {
  if (!t) return '—';
  const d = new Date(t);
  const p = (x) => String(x).padStart(2, '0');
  const time = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  return withDate ? `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${time}` : time;
}
export function fmtDuration(ms) {
  if (ms == null) return '—';
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ${m % 60} min`;
  return `${Math.floor(h / 24)} días`;
}
export const fmtBytes = (b) => { const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; } return `${b.toFixed(i ? 1 : 0)} ${u[i]}`; };

// Toasts
export function toast(msg, kind = 'success') {
  let box = $('.toasts');
  if (!box) { box = document.createElement('div'); box.className = 'toasts'; document.body.appendChild(box); }
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = msg;
  box.appendChild(t);
  setTimeout(() => t.remove(), 4500);
}

// Modal genérico: devuelve una promesa con el valor de la acción
export function modal({ title, body, primary = 'Guardar', secondary = 'Cancelar', danger = false, onOpen }) {
  return new Promise((resolve) => {
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <header><h3>${esc(title)}</h3><button class="icon-btn" data-x aria-label="Cerrar">${icon('close', 20)}</button></header>
      <div class="body">${body}</div>
      <footer>${secondary ? `<button class="btn secondary" data-cancel>${esc(secondary)}</button>` : ''}<button class="btn ${danger ? 'danger' : ''}" data-ok>${esc(primary)}</button></footer>
    </div>`;
    document.body.appendChild(bg);
    const close = (v) => { bg.remove(); resolve(v); };
    bg.addEventListener('click', (e) => { if (e.target === bg) close(null); });
    bg.querySelector('[data-x]').onclick = () => close(null);
    const c = bg.querySelector('[data-cancel]'); if (c) c.onclick = () => close(null);
    bg.querySelector('[data-ok]').onclick = () => close(bg.querySelector('.modal'));
    bg.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(null); });
    onOpen && onOpen(bg.querySelector('.modal'));
    (bg.querySelector('input,textarea,select') || bg.querySelector('[data-ok]')).focus();
  });
}

export function download(name, content, type = 'text/plain') {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export async function copyText(t) {
  try { await navigator.clipboard.writeText(t); toast('Copiado al portapapeles'); }
  catch { toast('No se pudo copiar', 'error'); }
}

/** Selector de ficheros/carpeta con zona de arrastre */
export function bindDropzone(el, input, onFiles) {
  el.addEventListener('click', (e) => { if (!e.target.closest('button,a,input')) input.click(); });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('over'); });
  el.addEventListener('dragleave', () => el.classList.remove('over'));
  el.addEventListener('drop', async (e) => {
    e.preventDefault(); el.classList.remove('over');
    const files = await filesFromDrop(e.dataTransfer);
    if (files.length) onFiles(files);
  });
  input.addEventListener('change', () => { if (input.files.length) onFiles([...input.files]); input.value = ''; });
}

// Soporta arrastrar carpetas completas
async function filesFromDrop(dt) {
  const items = [...(dt.items || [])].map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  if (!items.length || items.every((e) => e.isFile)) return [...dt.files];
  const out = [];
  const walk = async (entry, path) => {
    if (entry.isFile) {
      const f = await new Promise((res, rej) => entry.file(res, rej));
      Object.defineProperty(f, 'webkitRelativePath', { value: path + f.name });
      out.push(f);
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      let batch;
      do {
        batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        for (const e of batch) await walk(e, path + entry.name + '/');
      } while (batch.length);
    }
  };
  for (const e of items) await walk(e, '');
  return out;
}
