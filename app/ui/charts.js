// Gráficos SVG ligeros (sin dependencias): línea de tiempo apilada y barras horizontales.
// Colores de estado de Carbon; la identidad nunca va solo por color (leyenda + tooltip con etiqueta).
import { esc, fmtTime, fmtNum } from './dom.js';

const COLORS = { critical: '#da1e28', error: '#ff832b', warn: '#f1c21b' };
const LABELS = { critical: 'Crítico', error: 'Error', warn: 'Aviso' };

let tip;
function tooltip() {
  if (!tip) { tip = document.createElement('div'); tip.className = 'tooltip'; document.body.appendChild(tip); }
  return tip;
}
export function showTip(e, htmlStr) {
  const t = tooltip();
  t.innerHTML = htmlStr;
  t.style.display = 'block';
  const w = t.offsetWidth, h = t.offsetHeight;
  let x = e.clientX + 14, y = e.clientY + 14;
  if (x + w > innerWidth - 8) x = e.clientX - w - 14;
  if (y + h > innerHeight - 8) y = e.clientY - h - 14;
  t.style.left = x + 'px'; t.style.top = y + 'px';
}
export const hideTip = () => { if (tip) tip.style.display = 'none'; };

/**
 * Línea de tiempo apilada (aviso / error / crítico por intervalo).
 * buckets: [{t, warn, error, critical}], step en minutos. marks: [{t, label}] (picos)
 * onSelect(t0, t1) al hacer clic en una barra.
 */
export function timelineChart(el, buckets, { step = 1, marks = [], onSelect } = {}) {
  if (!buckets.length) { el.innerHTML = '<div class="empty">No hay líneas con marca de tiempo para dibujar la línea de tiempo.</div>'; return; }
  const W = Math.max(600, el.clientWidth - 32 || 900), H = 220, PL = 48, PR = 8, PT = 8, PB = 28;
  const iw = W - PL - PR, ih = H - PT - PB;
  const max = Math.max(1, ...buckets.map((b) => b.warn + b.error + b.critical));
  const nice = niceMax(max);
  const bw = iw / buckets.length;
  const gap = bw > 4 ? 2 : bw > 2 ? 1 : 0;
  const y = (v) => PT + ih - (v / nice) * ih;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Línea de tiempo de avisos y errores">`;
  // grid
  for (let i = 0; i <= 4; i++) {
    const v = (nice / 4) * i, yy = y(v);
    svg += `<line class="gridline" x1="${PL}" x2="${W - PR}" y1="${yy}" y2="${yy}" stroke-width="1"/>`;
    svg += `<g class="axis"><text x="${PL - 8}" y="${yy + 4}" text-anchor="end">${fmtCompact(v)}</text></g>`;
  }
  // barras
  buckets.forEach((b, i) => {
    const x = PL + i * bw + gap / 2, w = Math.max(1, bw - gap);
    let acc = 0;
    const segs = [['warn', b.warn], ['error', b.error], ['critical', b.critical]].filter(([, v]) => v > 0);
    segs.forEach(([k, v], si) => {
      const y1 = y(acc + v), y0 = y(acc);
      const top = si === segs.length - 1;
      const hgt = Math.max(0, y0 - y1 - (si > 0 ? 1 : 0));
      if (top && w >= 6 && hgt > 3) {
        const r = Math.min(2, w / 2);
        svg += `<path d="M${x},${y0} V${y1 + r} Q${x},${y1} ${x + r},${y1} H${x + w - r} Q${x + w},${y1} ${x + w},${y1 + r} V${y0} Z" fill="${COLORS[k]}"/>`;
      } else svg += `<rect x="${x}" y="${y1}" width="${w}" height="${hgt}" fill="${COLORS[k]}"/>`;
      acc += v;
    });
    svg += `<rect class="hit" data-i="${i}" x="${PL + i * bw}" y="${PT}" width="${bw}" height="${ih}" fill="transparent" style="cursor:${onSelect ? 'pointer' : 'default'}"/>`;
  });
  // picos
  marks.forEach((m) => {
    const i = buckets.findIndex((b) => b.t >= m.t);
    if (i < 0) return;
    const x = PL + i * bw + bw / 2;
    svg += `<path d="M${x - 5},${PT - 2} h10 l-5,6 z" fill="var(--text-primary)"><title>${esc(m.label)}</title></path>`;
  });
  svg += `<line class="baseline" x1="${PL}" x2="${W - PR}" y1="${PT + ih}" y2="${PT + ih}" stroke-width="1"/>`;
  // eje X
  const ticks = Math.min(8, buckets.length);
  const spanDays = (buckets[buckets.length - 1].t - buckets[0].t) / 864e5;
  for (let k = 0; k < ticks; k++) {
    const i = Math.round((k / Math.max(1, ticks - 1)) * (buckets.length - 1));
    const x = PL + i * bw + bw / 2;
    const d = new Date(buckets[i].t);
    const p = (n) => String(n).padStart(2, '0');
    const lbl = spanDays > 1 ? `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}` : `${p(d.getHours())}:${p(d.getMinutes())}`;
    svg += `<g class="axis"><text x="${x}" y="${H - 8}" text-anchor="${k === 0 ? 'start' : k === ticks - 1 ? 'end' : 'middle'}">${lbl}</text></g>`;
  }
  svg += '</svg>';
  el.innerHTML = `<div class="legend">${['critical', 'error', 'warn'].map((k) => `<span><i style="background:${COLORS[k]}"></i>${LABELS[k]}</span>`).join('')}<span class="muted">· intervalo de ${step >= 60 ? step / 60 + ' h' : step + ' min'}${onSelect ? ' · clic en una barra para buscar en ese intervalo' : ''}</span></div>` + svg;

  el.querySelectorAll('.hit').forEach((r) => {
    const b = buckets[+r.dataset.i];
    r.addEventListener('mousemove', (e) => {
      showTip(e, `<b>${fmtTime(b.t)}</b><br>` + ['critical', 'error', 'warn'].map((k) => `<div class="tt-row"><span><i style="background:${COLORS[k]}"></i>${LABELS[k]}</span><span>${fmtNum(b[k])}</span></div>`).join(''));
    });
    r.addEventListener('mouseleave', hideTip);
    if (onSelect) r.addEventListener('click', () => { hideTip(); onSelect(b.t, b.t + step * 60000); });
  });
}

/** Barras horizontales apiladas por componente */
export function componentBars(el, comps, { limit = 12, onClick } = {}) {
  const rows = comps.filter((c) => c.warn + c.error + c.critical > 0).slice(0, limit);
  if (!rows.length) { el.innerHTML = '<div class="muted">Sin avisos ni errores.</div>'; return; }
  const max = Math.max(...rows.map((c) => c.warn + c.error + c.critical));
  el.innerHTML = `<div class="legend" style="display:flex;gap:16px;font-size:12px;color:var(--text-secondary);margin-bottom:8px">${['critical', 'error', 'warn'].map((k) => `<span style="display:inline-flex;gap:6px;align-items:center"><i style="width:12px;height:12px;display:inline-block;background:${COLORS[k]}"></i>${LABELS[k]}</span>`).join('')}</div>` +
    rows.map((c, i) => {
      const tot = c.warn + c.error + c.critical;
      const seg = ['critical', 'error', 'warn'].filter((k) => c[k] > 0).map((k) => `<span style="width:${(c[k] / max) * 100}%;background:${COLORS[k]}"></span>`).join('');
      return `<div class="hbar" data-i="${i}" style="${onClick ? 'cursor:pointer' : ''}"><div class="name mono" title="${esc(c.component)}">${esc(c.component)}</div><div class="bar">${seg}</div><div class="num" style="text-align:right">${fmtNum(tot)}</div></div>`;
    }).join('');
  el.querySelectorAll('.hbar').forEach((r) => {
    const c = rows[+r.dataset.i];
    r.addEventListener('mousemove', (e) => showTip(e, `<b>${esc(c.component)}</b>${c.ns ? `<br>${esc(c.ns)}` : ''}` + ['critical', 'error', 'warn'].map((k) => `<div class="tt-row"><span><i style="background:${COLORS[k]}"></i>${LABELS[k]}</span><span>${fmtNum(c[k])}</span></div>`).join('') + `<div class="tt-row"><span>Líneas totales</span><span>${fmtNum(c.lines)}</span></div>`));
    r.addEventListener('mouseleave', hideTip);
    if (onClick) r.addEventListener('click', () => { hideTip(); onClick(c.component); });
  });
}

/** Anillo de puntuación 0-100 */
export function scoreRing(score) {
  const s = score ?? 0;
  const color = score == null ? 'var(--text-placeholder)' : s >= 85 ? 'var(--support-success)' : s >= 60 ? 'var(--support-warning)' : 'var(--support-error)';
  const r = 42, c = 2 * Math.PI * r, off = c * (1 - s / 100);
  return `<svg class="ring" viewBox="0 0 96 96" role="img" aria-label="Puntuación ${score ?? 'n/d'} de 100">
    <circle cx="48" cy="48" r="${r}" fill="none" stroke="var(--layer-selected)" stroke-width="8"/>
    <circle cx="48" cy="48" r="${r}" fill="none" stroke="${color}" stroke-width="8" stroke-dasharray="${c}" stroke-dashoffset="${off}" transform="rotate(-90 48 48)"/>
    <text x="48" y="54" text-anchor="middle" font-size="24" font-weight="300" fill="var(--text-primary)">${score ?? '—'}</text></svg>`;
}

function niceMax(v) {
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
function fmtCompact(v) { return v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(v >= 1e4 ? 0 : 1) + 'k' : String(Math.round(v)); }
