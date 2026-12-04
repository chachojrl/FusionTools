// Comparador de bundles (antes / después).
import { state } from '../state.js';
import { html, icon, $, $$, statusEl, download, toast } from '../ui/dom.js';
import { loadBundle } from '../core/bundle.js';
import { buildModel } from '../core/model.js';
import { runRules } from '../core/rules.js';
import { healthRules } from '../modules/health-rules.js';
import { xlsx } from '../core/xlsx.js';
import { compareModels, compareResults, summary, sheets, CHANGE } from '../modules/compare.js';

// slot: { label, model, health }
const slots = { a: null, b: null };
let onlyChanges = true;
let root = null;

function fromState() {
  if (!state.model) return null;
  return { label: state.bundleName || 'Bundle cargado', model: state.model, health: state.results.health?.results || null, current: true };
}

async function fromFile(file) {
  const b = await loadBundle([file]);
  if (!b.has('manifest.json') && !b.has('cluster/clusterversion.json')) throw new Error(`${file.name} no parece un bundle del collector.`);
  const model = buildModel(b);
  const st = state.settings;
  const ctx = { matrix: state.matrix, target: st.target, deployment: st.deployment || 'sds', services: st.services, brRole: st.brRole || 'hub', osdCount: +st.osdCount || 3 };
  return { label: file.name, model, health: runRules(healthRules, model, ctx) };
}

export async function render(el) {
  if (!slots.a && !slots.b) { const cur = fromState(); if (cur) slots.b = cur; }
  draw(el);
}

const when = (m) => m?.manifest?.collected_at ? new Date(m.manifest.collected_at).toLocaleString('es-ES') : '';

function draw(el = root) {
  root = el;
  const slot = (k, title) => {
    const s = slots[k];
    return html`<div class="tile"><div class="label-01">${title}</div>
      ${s ? html`<div class="h-productive-03" style="margin:8px 0 4px;word-break:break-all">${s.label}</div>
        <div class="helper">${s.model.manifest.client || 'Cliente'} · OCP ${s.model.ocp?.version || 'n/d'} · Fusion ${s.model.fusion.version || 'n/d'} · ${s.model.nodes.length} nodos${when(s.model) ? ` · ${when(s.model)}` : ''}</div>`
        : html`<p class="muted" style="margin:8px 0">Sin bundle</p>`}
      <div class="btn-set" style="margin-top:12px">
        <button class="btn secondary sm" data-pick="${k}">Elegir fichero ${icon('upload')}</button>
        ${state.model && !s?.current ? html`<button class="btn ghost sm" data-cur="${k}">Usar el cargado</button>` : ''}
      </div></div>`;
  };
  el.innerHTML = html`
    <div class="page-header">
      <div class="breadcrumb">Analizar</div>
      <h1 class="h-productive-05">Comparar bundles</h1>
      <p>Qué ha cambiado entre dos bundles del mismo clúster: versiones, nodos, operadores, suscripciones, almacenamiento, recursos de Fusion y el health check. Úsalo antes y después de una actualización o de un cambio.</p>
    </div>
    <div class="grid cols-2">${slot('a', 'Antes')}${slot('b', 'Después')}</div>
    <input type="file" id="cmpFile" accept=".gz,.tgz,.tar" hidden>
    <div id="cmpStatus"></div>
    <div class="section" id="cmpOut"></div>`;
  let target = null;
  $$('[data-pick]').forEach((b) => b.onclick = () => { target = b.dataset.pick; $('#cmpFile').click(); });
  $$('[data-cur]').forEach((b) => b.onclick = () => { slots[b.dataset.cur] = fromState(); draw(el); });
  $('#cmpFile').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f || !target) return;
    $('#cmpStatus').innerHTML = html`<div class="notification info">${icon('info')}<div>Leyendo ${f.name}…</div></div>`;
    try { slots[target] = await fromFile(f); draw(el); }
    catch (err) { $('#cmpStatus').innerHTML = ''; toast(err.message || String(err), 'error'); }
  };
  if (slots.a && slots.b) drawOut();
}

function drawOut() {
  const { a, b } = slots;
  const secs = compareModels(a.model, b.model);
  const hd = compareResults(a.health, b.health);
  const s = summary(secs, hd);
  const warnSame = a.model.manifest.client && b.model.manifest.client && a.model.manifest.client !== b.model.manifest.client;
  const ta = Date.parse(a.model.manifest.collected_at), tb = Date.parse(b.model.manifest.collected_at);
  $('#cmpOut').innerHTML = html`
    ${warnSame ? html`<div class="notification warning">${icon('warn')}<div>Los bundles son de clientes distintos (${a.model.manifest.client} / ${b.model.manifest.client}).</div></div>` : ''}
    ${!s.added && !s.removed && !s.changed && !s.worse && !s.better ? html`<div class="notification info">${icon('info')}<div>No hay diferencias entre los dos bundles${a.model.manifest.collected_at === b.model.manifest.collected_at ? ' (tienen la misma fecha de recogida: probablemente es el mismo bundle)' : ''}.</div></div>` : ''}
    ${ta && tb && ta > tb ? html`<div class="notification warning">${icon('warn')}<div>El bundle "Antes" es más reciente que el "Después". <button class="btn ghost sm" id="swap">Intercambiar</button></div></div>` : ''}
    <div style="display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap;margin-bottom:16px">
      <h2 style="margin:0">Cambios</h2>
      <div class="btn-set"><label class="checkbox" style="margin-right:16px"><input type="checkbox" id="only" ${onlyChanges ? 'checked' : ''}> Ocultar áreas sin cambios</label><button class="btn sm" id="xls">Excel (.xlsx) ${icon('download')}</button></div>
    </div>
    <div class="grid cols-3" style="margin-bottom:16px">
      <div class="tile"><div class="label-01">Elementos</div><div class="h-productive-03" style="margin-top:8px">${s.added} añadidos · ${s.removed} eliminados · ${s.changed} cambiados</div></div>
      <div class="tile"><div class="label-01">Health check: empeora</div><div class="h-productive-05" style="margin-top:8px;color:${s.worse ? 'var(--support-error)' : 'inherit'}">${s.worse}</div></div>
      <div class="tile"><div class="label-01">Health check: mejora</div><div class="h-productive-05" style="margin-top:8px;color:${s.better ? 'var(--support-success)' : 'inherit'}">${s.better}</div></div>
    </div>
    <div class="h-productive-02" style="margin:16px 0 8px">Health check</div>
    ${hd.length ? html`<div class="table-wrap"><table class="dt compact"><thead><tr><th>Comprobación</th><th>Antes</th><th>Después</th><th>Resultado actual</th></tr></thead>
      <tbody>${hd.map((r) => html`<tr><td>${r.kind === 'worse' ? html`<span class="tag sm red">empeora</span> ` : r.kind === 'better' ? html`<span class="tag sm green">mejora</span> ` : ''}${r.title}</td><td>${statusEl(r.before)}</td><td>${statusEl(r.after)}</td><td>${r.summary}</td></tr>`)}</tbody></table></div>`
      : html`<p class="helper">${a.health && b.health ? 'Sin cambios de estado en el health check.' : 'Falta el health check de uno de los bundles.'}</p>`}
    ${secs.filter((x) => !onlyChanges || x.rows.length).map((x) => html`<div class="h-productive-02" style="margin:24px 0 8px">${x.title} <span class="tag sm gray">${x.rows.length}</span></div>
      ${x.rows.length ? html`<div class="table-wrap"><table class="dt compact"><thead><tr><th style="width:110px">Cambio</th><th>Elemento</th><th>Antes</th><th>Después</th></tr></thead>
        <tbody>${x.rows.map((r) => html`<tr><td><span class="tag sm ${CHANGE[r.change][1]}">${CHANGE[r.change][0]}</span></td><td>${r.item}</td><td class="helper">${r.before}</td><td>${r.after}</td></tr>`)}</tbody></table></div>` : html`<p class="helper">Sin cambios.</p>`}`)}`;
  $('#only').onchange = (e) => { onlyChanges = e.target.checked; drawOut(); };
  $('#swap') && ($('#swap').onclick = () => { [slots.a, slots.b] = [slots.b, slots.a]; draw(); });
  $('#xls').onclick = () => download(`comparacion-${(b.model.manifest.client || 'cluster').replace(/\W+/g, '_')}-${new Date().toISOString().slice(0, 10)}.xlsx`, xlsx(sheets(a.label, b.label, secs, hd)));
}
