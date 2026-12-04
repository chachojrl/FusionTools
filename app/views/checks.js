// Vista común para Preflight y Health check.
import { state, saveSettings, emit } from '../state.js';
import { html, icon, $, $$, statusEl, esc, download } from '../ui/dom.js';
import { stepsHtml, bindSteps } from '../ui/steps.js';
import { toShell } from '../core/steps.js';
import { scoreRing } from '../ui/charts.js';
import { runChecks, recordHistory } from '../actions.js';
import { exportChecks } from '../ui/report.js';
import { versions as mxVersions, spec } from '../core/matrix.js';

const META = {
  preflight: { title: 'Preflight', crumb: 'Analizar', desc: 'Validaciones antes de instalar IBM Storage Fusion: versiones, nodos, recursos, discos, red, NTP, proxy, registry y catálogos.' },
  health: { title: 'Health check', crumb: 'Analizar', desc: 'Estado de un clúster con Fusion instalado: operadores, nodos, pods, almacenamiento, CRs de Fusion, Ceph/Scale, capacidad, backups y eventos.' },
};
const SERVICES = [['gdp', 'Global Data Platform'], ['df', 'Data Foundation'], ['br', 'Backup & Restore'], ['dr', 'Disaster Recovery'], ['dcs', 'Data Cataloging'], ['cas', 'Content Aware Storage']];

let filter = 'problems';

export async function render(el, kind) {
  const meta = META[kind];
  if (!state.model) {
    el.innerHTML = html`<div class="page-header"><div class="breadcrumb">${meta.crumb}</div><h1 class="h-productive-05">${meta.title}</h1><p>${meta.desc}</p></div>
      <div class="empty"><h3>No hay ningún bundle cargado</h3><p>Carga un bundle del collector para ejecutar las comprobaciones.</p><a class="btn" href="#/load">Cargar bundle ${icon('upload')}</a></div>`;
    return;
  }
  const res = state.results[kind] || runChecks(kind);
  const m = state.model;
  const versions = mxVersions(state.matrix);
  const st = state.settings;
  const sp = kind === 'preflight' ? spec(state.matrix, st.target, st.deployment || 'sds') : null;

  el.innerHTML = html`
    <div class="page-header">
      <div class="breadcrumb">${meta.crumb} · ${m.manifest.client || 'Cliente'}</div>
      <h1 class="h-productive-05">${meta.title}</h1>
      <p>${meta.desc}</p>
      <div class="actions">
        <button class="btn" id="exp">Exportar informe HTML ${icon('download')}</button>
        <button class="btn secondary" id="prn">Imprimir / PDF ${icon('report')}</button>
        <button class="btn ghost" id="plan" ${res.results.some((r) => r.steps?.length) ? '' : 'disabled'} title="Script con todos los comandos: diagnósticos activos y correcciones comentadas">Plan de remediación (.sh) ${icon('download')}</button>
      </div>
    </div>

    ${kind === 'preflight' && !state.matrix?.verified ? html`<div class="notification warning">${icon('warn')}<div><b>Matriz de compatibilidad sin verificar.</b>Revisa los datos contra la documentación oficial en <code>data/compat-matrix.json</code> o en <a href="#/settings">Ajustes</a>. Los valores no documentados se muestran como "sin datos" y nunca se estiman.</div></div>` : ''}

    ${kind === 'preflight' ? html`
      <div class="tile no-print" style="margin-bottom:16px">
        <div class="form-row">
          <div class="field" style="flex:0 1 160px"><label for="target">Versión de Fusion</label>
            <select class="input" id="target">${versions.map((v) => html`<option ${v === st.target ? 'selected' : ''}>${v}</option>`)}</select></div>
          <div class="field" style="flex:0 1 220px"><label for="dep">Tipo de despliegue</label>
            <select class="input" id="dep"><option value="sds" ${st.deployment !== 'hci' ? 'selected' : ''}>Fusion SDS (software)</option><option value="hci" ${st.deployment === 'hci' ? 'selected' : ''}>Fusion HCI (appliance)</option></select></div>
          <div class="field" style="flex:0 1 180px"><label for="brRole">Rol de Backup &amp; Restore</label>
            <select class="input" id="brRole" ${st.services.includes('br') ? '' : 'disabled'}><option value="hub" ${st.brRole !== 'spoke' ? 'selected' : ''}>Hub</option><option value="spoke" ${st.brRole === 'spoke' ? 'selected' : ''}>Spoke</option></select></div>
          <div class="field" style="flex:0 1 160px"><label for="osd">Nº de OSD (Data Foundation)</label>
            <input class="input" type="number" min="1" max="200" id="osd" value="${st.osdCount || 3}" ${st.services.includes('df') ? '' : 'disabled'}></div>
        </div>
        <div class="field" style="margin-top:12px"><span class="label-01">Servicios a desplegar</span>
          <div style="display:flex;gap:20px;flex-wrap:wrap;min-height:40px;align-items:center">${SERVICES.map(([k, l]) => html`<label class="checkbox"><input type="checkbox" value="${k}" class="svc" ${st.services.includes(k) ? 'checked' : ''}> ${l}</label>`)}</div></div>
        ${sp ? html`<details class="result" style="margin-top:12px"><summary>${statusEl(sp.exists ? 'info' : 'skip')}<div><div class="r-title">Datos de la matriz: Fusion ${st.target} ${(st.deployment || 'sds').toUpperCase()}</div><div class="r-sum">${sp.exists ? `OCP ${(sp.ocp || []).join(', ') || 'sin datos'}${sp.upgradeFrom?.length ? ' · upgrade desde ' + sp.upgradeFrom.join(', ') : ''}` : 'Esta versión no tiene datos para este tipo de despliegue'}</div></div><span class="chev">${icon('chev')}</span></summary>
          <div class="r-body">
            <p class="helper">Publicada: ${sp.releaseDate || 'sin datos'} · Fin de soporte: ${sp.endOfSupport || 'sin datos'}</p>
            ${[].concat(sp.notes || []).filter(Boolean).length ? html`<ul class="detail">${[].concat(sp.notes).filter(Boolean).map((n) => html`<li>${n}</li>`)}</ul>` : ''}
            ${sp.doc ? html`<p style="margin-top:8px">Documentación: <a href="${sp.doc}" target="_blank" rel="noopener">${sp.doc}</a></p>` : ''}
            ${sp.sources?.length ? html`<p class="helper" style="margin-top:8px">Fuentes:</p><ul class="detail">${sp.sources.map((u) => html`<li>${/^https?:/.test(String(u)) ? html`<a href="${u}" target="_blank" rel="noopener">${u}</a>` : String(u)}</li>`)}</ul>` : ''}
          </div></details>` : ''}
      </div>` : ''}

    <div class="score">
      ${{ __raw: true, s: scoreRing(res.score) }}
      <div style="flex:1;min-width:200px">
        <div class="h-productive-03">${res.score == null ? 'Sin datos suficientes' : res.score >= 85 ? 'En buen estado' : res.score >= 60 ? 'Requiere atención' : 'Problemas importantes'}</div>
        <div class="helper">${res.results.length} comprobaciones · OCP ${m.ocp?.version || 'n/d'} · ${m.nodes.length} nodos${kind === 'preflight' ? ` · Fusion objetivo ${res.ctx.target} ${(res.ctx.deployment || 'sds').toUpperCase()}` : ''}</div>
      </div>
      <div class="counts">
        <div><div class="n">${res.counts.fail}</div>${statusEl('fail')}</div>
        <div><div class="n">${res.counts.warn}</div>${statusEl('warn')}</div>
        <div><div class="n">${res.counts.ok}</div>${statusEl('ok')}</div>
        <div><div class="n">${res.counts.info + res.counts.skip}</div>${statusEl('info')}</div>
      </div>
    </div>

    <div class="tabs no-print" role="tablist" style="margin-top:24px">
      ${[['problems', 'Fallos y avisos', res.counts.fail + res.counts.warn], ['all', 'Todas', res.results.length], ['ok', 'OK', res.counts.ok], ['other', 'Info y sin datos', res.counts.info + res.counts.skip]].map(([k, l, n]) =>
        html`<button role="tab" data-f="${k}" class="${filter === k ? 'active' : ''}" aria-selected="${String(filter === k)}">${l}<span class="tag sm">${n}</span></button>`)}
    </div>
    <div id="list"></div>
  `;

  const drawList = () => {
    const sel = res.results.filter((r) => filter === 'all' || (filter === 'problems' && ['fail', 'warn'].includes(r.status)) || (filter === 'ok' && r.status === 'ok') || (filter === 'other' && ['info', 'skip'].includes(r.status)));
    const order = { fail: 0, warn: 1, info: 2, ok: 3, skip: 4 };
    const cats = [...new Set(sel.map((r) => r.category))];
    $('#list').innerHTML = sel.length ? cats.map((cat) => {
      const rs = sel.filter((r) => r.category === cat).sort((a, b) => order[a.status] - order[b.status]);
      return html`<div class="cat-head"><h3>${cat}</h3><span class="helper">${rs.length} comprobaciones</span></div>
        ${rs.map((r) => html`<details class="result" ${r.status === 'fail' ? 'open' : ''}>
          <summary>${statusEl(r.status)}<div><div class="r-title">${r.title}</div><div class="r-sum">${r.summary}</div></div><span class="chev">${icon('chev')}</span></summary>
          <div class="r-body">
            <div class="r-id">${r.id}</div>
            ${r.detail.length ? html`<ul class="detail">${r.detail.slice(0, 50).map((d) => html`<li>${d}</li>`)}</ul>` : ''}
            ${r.table ? html`<div class="table-wrap" style="margin-top:12px"><table class="dt compact"><thead><tr>${r.table.head.map((h) => html`<th>${h}</th>`)}</tr></thead><tbody>${r.table.rows.map((row) => html`<tr>${row.map((c) => html`<td>${c}</td>`)}</tr>`)}</tbody></table></div>` : ''}
            ${r.fix ? html`<div class="fixbox"><b>Recomendación</b>${r.fix}</div>` : ''}
            ${stepsHtml(r.steps)}
          </div></details>`)}`;
    }).join('') : html`<div class="empty"><h3>Nada que mostrar</h3><p>No hay comprobaciones en este filtro.</p></div>`;
  };
  drawList();

  $$('.tabs button').forEach((b) => b.onclick = () => { filter = b.dataset.f; $$('.tabs button').forEach((x) => { x.classList.toggle('active', x === b); x.setAttribute('aria-selected', x === b); }); drawList(); });
  $('#exp').onclick = () => exportChecks(kind, state.results[kind], state.model);
  bindSteps($('#list'));
  $('#plan').onclick = () => {
    const client = (m.manifest.client || 'cliente').replace(/\W/g, '_');
    const probs = res.results.filter((r) => ['fail', 'warn'].includes(r.status)).sort((a, b) => (a.status === 'fail' ? 0 : 1) - (b.status === 'fail' ? 0 : 1));
    download(`remediacion-${kind}-${client}-${new Date().toISOString().slice(0, 10)}.sh`, toShell(`Plan de remediación (${meta.title}) — ${m.manifest.client || 'cliente'} — ${m.manifest.api_server || ''}`, probs), 'text/x-shellscript');
  };
  $('#prn').onclick = () => { $$('details.result').forEach((d) => d.open = true); print(); };

  if (kind === 'preflight') {
    const rerun = async () => {
      state.settings.target = $('#target').value;
      state.settings.deployment = $('#dep').value;
      state.settings.brRole = $('#brRole').value;
      state.settings.osdCount = Math.max(1, parseInt($('#osd').value) || 3);
      state.settings.services = $$('.svc').filter((c) => c.checked).map((c) => c.value);
      await saveSettings();
      runChecks('preflight');
      await recordHistory();
      emit();
      render(el, kind);
    };
    ['#target', '#dep', '#brRole', '#osd'].forEach((q) => $(q).onchange = rerun);
    $$('.svc').forEach((c) => c.onchange = rerun);
  }
}
