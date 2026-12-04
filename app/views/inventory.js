// Inventario / as-built del clúster.
import { state } from '../state.js';
import { html, icon, $, esc, fmtTime } from '../ui/dom.js';
import { exportInventory } from '../ui/report.js';
import { inventorySections as sections } from '../modules/asbuilt.js';

export async function render(el) {
  if (!state.model) {
    el.innerHTML = html`<div class="page-header"><div class="breadcrumb">Analizar</div><h1 class="h-productive-05">Inventario</h1><p>Resumen as-built del clúster a partir del bundle.</p></div>
      <div class="empty"><h3>No hay ningún bundle cargado</h3><p>Carga un bundle en modo <code>full</code> o <code>all</code> para generar el inventario.</p><a class="btn" href="#/load">Cargar bundle ${icon('upload')}</a></div>`;
    return;
  }
  const S = sections(state.model);
  el.innerHTML = html`
    <div class="page-header">
      <div class="breadcrumb">Analizar · ${state.model.manifest.client || 'Cliente'}</div>
      <h1 class="h-productive-05">Inventario del clúster</h1>
      <p>Resumen as-built del clúster. Genera el documento de entrega en Word, exporta a HTML o imprímelo a PDF.</p>
      <div class="actions"><a class="btn" href="#/asbuilt">Documento Word ${icon('doc')}</a><button class="btn secondary" id="exp">Exportar HTML ${icon('download')}</button><button class="btn ghost" id="prn">Imprimir / PDF ${icon('report')}</button></div>
    </div>
    ${S.map((s) => html`<div class="section"><h2>${s.title}</h2>
      ${s.kv ? html`<div class="tile"><dl class="kv">${s.kv.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl></div>` : ''}
      ${s.table ? (s.table.rows.length ? html`<div class="table-wrap"><table class="dt compact"><thead><tr>${s.table.head.map((h) => html`<th>${h}</th>`)}</tr></thead><tbody>${s.table.rows.map((r) => html`<tr>${r.map((c) => html`<td>${c}</td>`)}</tr>`)}</tbody></table></div>` : html`<div class="tile muted">Sin datos.</div>`) : ''}
    </div>`)}`;
  $('#exp').onclick = () => exportInventory(state.model, S.map((s) => `<h2>${esc(s.title)}</h2>` +
    (s.kv ? `<table>${s.kv.map(([k, v]) => `<tr><th style="width:240px">${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>` : '') +
    (s.table ? `<table><tr>${s.table.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${s.table.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>` : '')).join(''));
  $('#prn').onclick = () => print();
}
