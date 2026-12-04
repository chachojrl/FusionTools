// Documento HTML autocontenido (sin dependencias ni recursos externos) a partir de bloques.
// Bloques: { title, subtitle } · { h1|h2|h3: texto } · { p: texto | [runs] } · { bullets: [texto] }
// · { table: { head, rows, widths? } } · { kv: [[clave, valor]] } · { code: texto } · { note: texto }
// · { pagebreak: true } · { toc: true }. Celda: texto o { t, fill: 'RRGGBB', b, color }. Run: texto o { t, b, i, color }.
// En pantalla se lee como una página; al imprimir sale en A4 con cabecera, pie y número de página.

export const FILL = { fail: 'FFD7D9', warn: 'FCF4D6', ok: 'DEFBE6', info: 'EDF5FF', skip: 'F4F4F4' };

const e = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hex = (c) => /^[0-9A-Fa-f]{6}$/.test(c || '') ? '#' + c : '';
const cssStr = (s) => '"' + String(s ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ') + '"';

function run(r) {
  const o = typeof r === 'object' && r ? r : { t: r };
  let s = e(o.t).replace(/\n/g, '<br>');
  if (o.b) s = `<strong>${s}</strong>`;
  if (o.i) s = `<em>${s}</em>`;
  if (hex(o.color)) s = `<span style="color:${hex(o.color)}">${s}</span>`;
  return s;
}
const runs = (v) => (Array.isArray(v) ? v.map(run).join('') : run(v));

function cell(c, tag = 'td', extra = '') {
  const o = typeof c === 'object' && c && !Array.isArray(c) ? c : { t: c };
  const st = [hex(o.fill) && `background:${hex(o.fill)}`, hex(o.color) && `color:${hex(o.color)}`, o.b && 'font-weight:600'].filter(Boolean).join(';');
  return `<${tag}${extra}${st ? ` style="${st}"` : ''}>${e(o.t).replace(/\n/g, '<br>')}</${tag}>`;
}
function table(head, rows, widths, cls = '') {
  const n = Math.max(head?.length || 0, ...rows.map((r) => r.length), 1);
  const sum = widths ? widths.reduce((a, b) => a + b, 0) : 0;
  const cols = widths ? `<colgroup>${widths.map((w) => `<col style="width:${((w / sum) * 100).toFixed(1)}%">`).join('')}</colgroup>` : '';
  const th = head ? `<thead><tr>${head.map((h) => cell(h, 'th')).join('')}</tr></thead>` : '';
  const tb = rows.map((r) => `<tr>${Array.from({ length: n }, (_, i) => cell(r[i] ?? '', cls === 'kv' && i === 0 ? 'th' : 'td', cls === 'kv' && i === 0 ? ' scope="row"' : '')).join('')}</tr>`).join('');
  return `<div class="tw"><table class="${cls}">${cols}${th}<tbody>${tb}</tbody></table></div>`;
}

const slug = (s, used) => {
  let b = String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '');
  b = 's-' + (b || 'x');
  let k = b, i = 2; while (used.has(k)) k = `${b}-${i++}`; used.add(k); return k;
};

const CSS = `
:root{--t:#161616;--t2:#525252;--t3:#6f6f6f;--b:#e0e0e0;--l:#f4f4f4;--a:#0f62fe}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:#f4f4f4;color:var(--t);font:15px/1.55 "IBM Plex Sans","Helvetica Neue",Arial,sans-serif}
.page{max-width:1040px;margin:32px auto;background:#fff;padding:56px 64px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.cover{background:#161616;color:#fff;margin:-56px -64px 40px;padding:72px 64px 48px;border-bottom:6px solid var(--a)}
.cover .brand{font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#c6c6c6;margin-bottom:56px}
.cover h1{font-size:40px;line-height:1.15;font-weight:300;margin:0 0 12px;border:0;padding:0}
.cover p{font-size:20px;color:#c6c6c6;margin:0;font-weight:300}
h1{font-size:28px;font-weight:400;margin:48px 0 16px;padding-bottom:8px;border-bottom:1px solid var(--b)}
h2{font-size:20px;font-weight:600;margin:32px 0 12px}
h3{font-size:16px;font-weight:600;margin:24px 0 8px}
h1,h2,h3{break-after:avoid;scroll-margin-top:16px}
p{margin:0 0 12px}
.note{color:var(--t2);font-style:italic;font-size:14px}
ul{margin:0 0 12px;padding-left:22px} li{margin:2px 0}
pre{background:var(--l);border-left:3px solid var(--a);padding:12px 16px;font:13px/1.5 "IBM Plex Mono",Menlo,Consolas,monospace;white-space:pre-wrap;word-break:break-word;margin:0 0 16px}
.tw{overflow-x:auto;margin:0 0 20px}
table{border-collapse:collapse;width:100%;font-size:13.5px}
th,td{border:1px solid var(--b);padding:7px 10px;text-align:left;vertical-align:top;overflow-wrap:break-word}
td{min-width:3.5em}
thead th{background:#e0e0e0;font-weight:600}
table.kv th{background:var(--l);font-weight:600;width:32%}
tbody tr:nth-child(even) td:not([style]){background:#fafafa}
nav.toc ol{list-style:none;padding:0;margin:0 0 16px} nav.toc li{margin:4px 0}
nav.toc li.l2{padding-left:24px;font-size:14px}
nav.toc a{color:var(--t);text-decoration:none;border-bottom:1px dotted #a8a8a8} nav.toc a:hover{color:var(--a)}
.meta{color:var(--t3);font-size:12px;margin-top:48px;border-top:1px solid var(--b);padding-top:12px;display:flex;justify-content:space-between;gap:16px}
.pb{height:0}
.tools{position:fixed;right:24px;bottom:24px;display:flex;gap:8px}
.tools button{font:inherit;font-size:14px;border:0;background:var(--a);color:#fff;padding:12px 20px;cursor:pointer;box-shadow:0 2px 6px rgba(0,0,0,.2)}
@media (max-width:760px){.page{padding:32px 20px;margin:0}.cover{margin:-32px -20px 32px;padding:48px 20px 32px}}
@media print{
  body{background:#fff;font-size:10pt}
  .page{max-width:none;margin:0;padding:0;box-shadow:none}
  .cover{margin:0 0 24pt;padding:48pt 24pt 32pt;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .tools,.meta{display:none}
  .pb{break-after:page}
  h1{font-size:18pt;margin-top:0} h2{font-size:13pt} h3{font-size:11pt}
  table{font-size:8.5pt} th,td{padding:4pt 6pt}
  td[style],th,thead th{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  tr{break-inside:avoid} thead{display:table-header-group}
  .tw{overflow:visible}
  a{color:inherit;text-decoration:none;border:0!important}
}`;

/** doc: { title, author, header, footer, blocks } → string HTML completo */
export function htmlDoc(doc) {
  const used = new Set();
  const heads = [];
  const ids = doc.blocks.map((b) => (b.h1 != null || b.h2 != null) ? slug(b.h1 ?? b.h2, used) : null);
  doc.blocks.forEach((b, i) => { if (b.h1 != null) heads.push({ l: 1, t: b.h1, id: ids[i] }); else if (b.h2 != null && heads.length) heads.push({ l: 2, t: b.h2, id: ids[i] }); });
  const toc = `<nav class="toc"><ol>${heads.map((h) => `<li class="l${h.l}"><a href="#${h.id}">${e(h.t)}</a></li>`).join('')}</ol></nav>`;
  const body = doc.blocks.map((b, i) => {
    if (b.title) return `<header class="cover"><div class="brand">IBM Storage Fusion</div><h1>${e(b.title)}</h1>${b.subtitle ? `<p>${e(b.subtitle)}</p>` : ''}</header>`;
    if (b.h1 != null) return `<h1 id="${ids[i]}">${e(b.h1)}</h1>`;
    if (b.h2 != null) return `<h2 id="${ids[i]}">${e(b.h2)}</h2>`;
    if (b.h3 != null) return `<h3>${e(b.h3)}</h3>`;
    if (b.p != null) return `<p>${runs(b.p)}</p>`;
    if (b.note != null) return `<p class="note">${runs(b.note)}</p>`;
    if (b.bullets) return `<ul>${b.bullets.map((t) => `<li>${runs(t)}</li>`).join('')}</ul>`;
    if (b.code != null) return `<pre>${e(b.code)}</pre>`;
    if (b.table) return b.table.rows.length ? table(b.table.head, b.table.rows, b.table.widths) : '<p class="note">Sin datos.</p>';
    if (b.kv) return table(null, b.kv.filter(([, v]) => v != null && v !== ''), b.widths || [0.32, 0.68], 'kv');
    if (b.pagebreak) return '<div class="pb"></div>';
    if (b.toc) return toc;
    return '';
  }).join('\n');
  const now = new Date();
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${e(doc.title)}</title>${doc.author ? `<meta name="author" content="${e(doc.author)}">` : ''}
<meta name="generator" content="Fusion Delivery Toolkit">
<style>${CSS}
@page{size:A4;margin:18mm 16mm;@top-right{content:${cssStr(doc.header || doc.title)};font:9pt Arial,sans-serif;color:#6f6f6f}@bottom-left{content:${cssStr(doc.footer || '')};font:9pt Arial,sans-serif;color:#6f6f6f}@bottom-right{content:"Página " counter(page) " de " counter(pages);font:9pt Arial,sans-serif;color:#6f6f6f}}
@page :first{@top-right{content:none}@bottom-left{content:none}@bottom-right{content:none}}</style></head>
<body><main class="page">
${body}
<div class="meta"><span>${e(doc.footer || doc.title)}</span><span>Generado el ${e(now.toLocaleString('es-ES'))} con Fusion Delivery Toolkit</span></div>
</main>
<div class="tools"><button type="button" onclick="window.print()">Imprimir / PDF</button></div>
</body></html>`;
}
