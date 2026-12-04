// Preparación para la actualización de Fusion (upgrade readiness).
import { state } from '../state.js';
import { html, icon, $, $$, statusEl, download } from '../ui/dom.js';
import { stepsHtml, bindSteps } from '../ui/steps.js';
import { store } from '../core/store.js';
import { targets, defaultTarget, readiness, markdown } from '../modules/upgrade.js';

let o = null;
const key = () => 'upgrade:' + (state.clientId || 'none');

export async function render(el) {
  const m = state.model;
  el.innerHTML = html`<div class="page-header"><div class="breadcrumb">Analizar${m ? ` · ${m.manifest.client || 'Cliente'}` : ''}</div>
    <h1 class="h-productive-05">Preparación para la actualización</h1>
    <p>Comprueba si el clúster del bundle está listo para actualizar Fusion a otra versión: ruta y compatibilidad con OpenShift según la matriz, salud de OpenShift, operadores, catálogos, almacenamiento y backups. Incluye los pasos de la actualización con sus comandos.</p></div>
    <div id="upBody"></div>`;
  if (!m) {
    $('#upBody').innerHTML = html`<div class="empty"><h3>No hay ningún bundle cargado</h3><p>Carga un bundle reciente del clúster que se va a actualizar.</p><a class="btn" href="#/load">Cargar bundle ${icon('upload')}</a></div>`;
    return;
  }
  const saved = (await store.get('settings', key()).catch(() => null))?.value;
  const ts = targets(state.matrix, m.fusion.version);
  const deployment = saved?.deployment || state.settings.deployment || 'sds';
  o = { deployment, target: saved?.target || defaultTarget(state.matrix, m.fusion.version, deployment) || state.settings.target };
  if (ts.length && !ts.includes(o.target)) o.target = defaultTarget(state.matrix, m.fusion.version, deployment);
  draw();
}

function draw() {
  const m = state.model;
  const ts = targets(state.matrix, m.fusion.version);
  const r = readiness(m, state.results.health?.results || null, state.matrix, o);
  const box = $('#upBody');
  box.innerHTML = html`
    <div class="tile" style="margin-bottom:16px"><div class="form-row" style="align-items:flex-end">
      <div class="field" style="flex:0 1 300px"><span class="label-01">Versión instalada</span><div class="h-productive-03" style="min-height:40px;display:flex;align-items:center">Fusion ${m.fusion.version || 'n/d'} · OCP ${m.ocp?.version || 'n/d'}</div></div>
      <div class="field" style="flex:0 1 160px"><label for="u_t">Versión objetivo</label><select class="input" id="u_t">${(ts.length ? ts : [o.target]).map((v) => html`<option ${v === o.target ? 'selected' : ''}>${v}</option>`)}</select></div>
      <div class="field" style="flex:0 1 200px"><label for="u_d">Tipo</label><select class="input" id="u_d"><option value="sds" ${o.deployment === 'sds' ? 'selected' : ''}>Fusion SDS</option><option value="hci" ${o.deployment === 'hci' ? 'selected' : ''}>Fusion HCI</option></select></div>
      <div style="flex:1 1 auto;display:flex;justify-content:flex-end"><button class="btn sm" id="md">Informe y pasos (.md) ${icon('download')}</button></div>
    </div></div>
    ${!ts.length ? html`<div class="notification info">${icon('info')}<div>La matriz no tiene versiones posteriores a ${m.fusion.version || 'la instalada'}.</div></div>` : ''}
    <div class="grid cols-3" style="margin-bottom:16px">
      <div class="tile"><div class="label-01">Resultado</div><div class="h-productive-04" style="margin-top:8px">${r.ready ? html`<span style="color:var(--support-success)">Sin bloqueos</span>` : html`<span style="color:var(--support-error)">${r.fails} bloqueo(s)</span>`}</div></div>
      <div class="tile"><div class="label-01">Avisos</div><div class="h-productive-05" style="margin-top:8px">${r.warns}</div></div>
      <div class="tile"><div class="label-01">Datos del bundle</div><div class="h-productive-03" style="margin-top:8px">${m.manifest.collected_at ? new Date(m.manifest.collected_at).toLocaleString('es-ES') : 'n/d'}</div><div class="helper">Usa un bundle recogido justo antes de la ventana de cambio.</div></div>
    </div>
    <div class="h-productive-02" style="margin:8px 0">Comprobaciones</div>
    <div class="table-wrap"><table class="dt"><thead><tr><th style="width:110px">Estado</th><th style="width:130px">Área</th><th>Comprobación</th></tr></thead><tbody>
      ${r.checks.map((c) => html`<tr><td>${statusEl(c.status)}</td><td>${c.area}</td><td><b style="font-weight:600">${c.title}</b>${c.detail ? html`<div class="helper" style="margin-top:2px">${c.detail}</div>` : ''}${c.steps?.length && c.status !== 'ok' ? stepsHtml(c.steps) : ''}</td></tr>`)}
    </tbody></table></div>
    ${r.plan.map((p) => html`<div class="h-productive-02" style="margin:24px 0 8px">${p.title}</div>
      ${p.steps.map((s) => html`<div class="tile" style="margin-bottom:8px;padding:12px 16px">
        <div>${s.kind === 'fix' ? html`<span class="tag sm red">${icon('warn', 12)} modifica el clúster</span> ` : ''}<b style="font-weight:600">${s.title}</b>${s.note ? html`<div class="helper" style="margin-top:2px">${s.note}</div>` : ''}</div>
        ${s.cmds.length ? html`<div class="cmd" style="margin-top:8px"><pre>${s.cmds.join('\n')}</pre><button class="cmd-copy" type="button" title="Copiar" aria-label="Copiar">${icon('copy', 14)}</button></div>` : ''}</div>`)}`)}`;
  bindSteps(box);
  const upd = () => { o.target = $('#u_t').value; o.deployment = $('#u_d').value; store.put('settings', { id: key(), value: o }); draw(); };
  $('#u_t').onchange = upd; $('#u_d').onchange = upd;
  $('#md').onclick = () => download(`upgrade-fusion-${m.fusion.version || 'x'}-a-${o.target}-${(m.manifest.client || 'cluster').replace(/\W+/g, '_')}.md`, markdown(m, r, o), 'text/markdown');
}
