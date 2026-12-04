// Exportación de informes a HTML autocontenido (para enviar al cliente o imprimir a PDF).
import { esc, fmtTime, download } from './dom.js';
import { findingSteps } from '../core/steps.js';

const stepsReport = (steps) => (steps || []).map((st) => `<div class="step ${st.kind}"><b>${st.kind === 'fix' ? '⚠ Corrección (modifica el clúster)' : 'Diagnóstico (solo lectura)'}:</b> ${esc(st.title)}${st.note ? `<div class="small">${esc(st.note)}</div>` : ''}${st.cmds.map((c) => `<pre>${esc(c)}</pre>`).join('')}</div>`).join('');

const ST = { fail: ['Fallo', '#da1e28', '✕'], warn: ['Aviso', '#b28600', '!'], ok: ['OK', '#24a148', '✓'], info: ['Info', '#0043ce', 'i'], skip: ['Sin datos', '#8d8d8d', '–'] };

const CSS = `
body{font-family:'IBM Plex Sans','Helvetica Neue',Arial,sans-serif;color:#161616;margin:0;background:#fff;font-size:14px;line-height:1.43}
header{background:#161616;color:#f4f4f4;padding:14px 32px;font-size:14px}header b{font-weight:600}
.wrap{padding:32px;max-width:1100px}
h1{font-weight:300;font-size:32px;margin:0 0 4px}h2{font-weight:400;font-size:20px;margin:32px 0 12px;border-bottom:1px solid #e0e0e0;padding-bottom:8px}
.meta{color:#525252;font-size:13px}
.kpis{display:flex;gap:1px;margin-top:24px;background:#e0e0e0}.kpis div{background:#f4f4f4;padding:16px 20px;flex:1}.kpis b{display:block;font-size:28px;font-weight:300}
table{width:100%;border-collapse:collapse;margin-top:8px;font-size:13px}th{background:#e0e0e0;text-align:left;padding:8px 12px;font-weight:600}td{padding:8px 12px;border-top:1px solid #e0e0e0;vertical-align:top}
.st{font-weight:600;white-space:nowrap}.id{font-family:'IBM Plex Mono',monospace;font-size:11px;color:#525252}
.fix{margin-top:6px;padding:6px 10px;background:#f4f4f4;border-left:3px solid #0f62fe;font-size:12px}
ul{margin:4px 0 0;padding-left:18px;color:#525252;font-size:12px}
.small{font-size:12px;color:#525252}
pre{font-family:'IBM Plex Mono',monospace;font-size:11px;background:#f4f4f4;padding:8px;white-space:pre-wrap;word-break:break-all;margin:4px 0}
.step{margin-top:8px;padding-left:10px;border-left:3px solid #0043ce;font-size:12px}.step.fix{border-left-color:#da1e28}
@media print{header{-webkit-print-color-adjust:exact;print-color-adjust:exact}.wrap{padding:0 8px}}
`;

function shell(title, sub, body) {
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>
<header>IBM <b>Fusion Delivery Toolkit</b></header><div class="wrap"><h1>${esc(title)}</h1><div class="meta">${sub}</div>${body}
<p class="small" style="margin-top:48px">Informe generado el ${esc(fmtTime(Date.now()))} con Fusion Delivery Toolkit a partir de datos recogidos en modo solo lectura.</p></div></body></html>`;
}

function tableHtml(t) {
  return `<table><tr>${t.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${t.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`;
}

export function exportChecks(kind, res, model) {
  const title = kind === 'preflight' ? 'Informe de preflight' : 'Informe de health check';
  const m = model.manifest || {};
  const sub = `Cliente: <b>${esc(m.client || '—')}</b> · Clúster: ${esc(m.api_server || '—')} · OCP ${esc(model.ocp?.version || '—')} · Datos recogidos: ${esc(fmtTime(Date.parse(m.collected_at)))}` +
    (kind === 'preflight' ? `<br>Fusion objetivo: ${esc(res.ctx.target)} ${esc((res.ctx.deployment || 'sds').toUpperCase())} · Servicios: ${esc(res.ctx.services.join(', '))}${res.ctx.services.includes('br') ? ` · Backup: ${esc(res.ctx.brRole)}` : ''}${res.ctx.services.includes('df') ? ` · OSD: ${esc(res.ctx.osdCount)}` : ''}` : '');
  const c = res.counts;
  let body = `<div class="kpis"><div><b>${res.score ?? '—'}</b>Puntuación /100</div><div><b>${c.fail}</b>Fallos</div><div><b>${c.warn}</b>Avisos</div><div><b>${c.ok}</b>OK</div><div><b>${c.info + c.skip}</b>Info / sin datos</div></div>`;
  const cats = [...new Set(res.results.map((r) => r.category))];
  for (const cat of cats) {
    body += `<h2>${esc(cat)}</h2><table><tr><th style="width:90px">Estado</th><th>Comprobación</th></tr>`;
    for (const r of res.results.filter((x) => x.category === cat)) {
      const [lbl, col, ic] = ST[r.status];
      body += `<tr><td class="st" style="color:${col}">${ic} ${lbl}</td><td><div>${esc(r.title)} <span class="id">${esc(r.id)}</span></div><div class="small">${esc(r.summary)}</div>` +
        (r.detail.length ? `<ul>${r.detail.slice(0, 30).map((d) => `<li>${esc(d)}</li>`).join('')}</ul>` : '') +
        (r.table ? tableHtml(r.table) : '') +
        (r.fix ? `<div class="fix"><b>Recomendación:</b> ${esc(r.fix)}</div>` : '') +
        stepsReport(r.steps) + '</td></tr>';
    }
    body += '</table>';
  }
  const name = `${kind}-${(m.client || 'cliente').replace(/\W/g, '_')}-${new Date().toISOString().slice(0, 10)}.html`;
  download(name, shell(title, sub, body), 'text/html');
}

export function exportLogs(res, meta) {
  const SEV = { critical: 'Crítico', high: 'Alto', medium: 'Medio', low: 'Bajo', info: 'Info' };
  const s = res.stats;
  const sub = `Cliente: <b>${esc(meta.client || '—')}</b> · ${s.files} ficheros · ${s.lines.toLocaleString('es-ES')} líneas · Periodo: ${esc(fmtTime(s.minT))} – ${esc(fmtTime(s.maxT))}`;
  let body = `<div class="kpis"><div><b>${res.findings.length}</b>Problemas conocidos</div><div><b>${res.findings.filter((f) => f.severity === 'critical').length}</b>Críticos</div><div><b>${s.levels[3] + s.levels[4]}</b>Líneas de error</div><div><b>${s.levels[2]}</b>Avisos</div><div><b>${res.spikes.length}</b>Picos</div></div>`;
  body += '<h2>Problemas detectados</h2><table><tr><th>Severidad</th><th>Problema</th><th>Ocurrencias</th><th>Periodo</th></tr>';
  for (const f of res.findings) {
    body += `<tr><td class="st">${esc(SEV[f.severity] || f.severity)}</td><td><div>${esc(f.title)} <span class="id">${esc(f.id)}</span></div>` +
      `<div class="small">Componentes: ${esc(f.components.slice(0, 5).map((c) => c[0]).join(', '))}</div>` +
      (f.cause.length ? `<ul>${f.cause.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : '') +
      (f.precededBy?.length ? `<div class="small">Precedido por: ${esc(f.precededBy.map((p) => `${p.title} (${p.deltaMin} min antes)`).join('; '))}</div>` : '') +
      (f.fix ? `<div class="fix"><b>Recomendación:</b> ${esc(f.fix)}</div>` : '') +
      stepsReport(findingSteps(f)) +
      (f.samples[0] ? `<pre>${esc(f.samples[0].line)}</pre>` : '') +
      `</td><td>${f.count.toLocaleString('es-ES')}</td><td class="small">${esc(fmtTime(f.first))}<br>${esc(fmtTime(f.last))}</td></tr>`;
  }
  body += '</table>';
  const unknown = res.templates.filter((t) => !t.matched && !t.muted && t.lvl >= 3).slice(0, 25);
  if (unknown.length) {
    body += '<h2>Errores frecuentes sin firma conocida</h2><table><tr><th>Ocurrencias</th><th>Plantilla</th><th>Componentes</th></tr>' +
      unknown.map((t) => `<tr><td>${t.count.toLocaleString('es-ES')}</td><td><span class="id">${esc(t.template)}</span></td><td class="small">${esc(t.components.map((c) => c[0]).slice(0, 3).join(', '))}</td></tr>`).join('') + '</table>';
  }
  body += '<h2>Componentes con más errores</h2><table><tr><th>Componente</th><th>Críticos</th><th>Errores</th><th>Avisos</th></tr>' +
    res.components.slice(0, 20).map((c) => `<tr><td class="id">${esc(c.component)}</td><td>${c.critical}</td><td>${c.error}</td><td>${c.warn}</td></tr>`).join('') + '</table>';
  download(`logs-${(meta.client || 'cliente').replace(/\W/g, '_')}-${new Date().toISOString().slice(0, 10)}.html`, shell('Informe de análisis de logs', sub, body), 'text/html');
}

export function exportInventory(model, sectionsHtml) {
  const m = model.manifest || {};
  download(`inventario-${(m.client || 'cliente').replace(/\W/g, '_')}-${new Date().toISOString().slice(0, 10)}.html`,
    shell('Inventario del clúster (as-built)', `Cliente: <b>${esc(m.client || '—')}</b> · ${esc(m.api_server || '')} · Datos recogidos: ${esc(fmtTime(Date.parse(m.collected_at)))}`, sectionsHtml), 'text/html');
}
