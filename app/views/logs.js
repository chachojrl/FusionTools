// Vista del Analizador de logs.
import { state, emit } from '../state.js';
import { html, raw, icon, $, $$, bindDropzone, toast, fmtNum, fmtTime, fmtDuration, sevTag, SEVERITY, esc, modal, copyText, download } from '../ui/dom.js';
import { timelineChart, componentBars } from '../ui/charts.js';
import { analyzeLogs, cancelLogs, searchLogs, fetchSample, toggleMuted } from '../actions.js';
import { exportLogs } from '../ui/report.js';
import { store } from '../core/store.js';
import { LEVELS } from '../logs/normalize.js';
import { stepsHtml, bindSteps } from '../ui/steps.js';
import { findingSteps } from '../core/steps.js';
import { templateToRegex, unknownErrors, podStates } from '../logs/noise.js';
import { incidents, narrative } from '../logs/incidents.js';
import { xlsx } from '../core/xlsx.js';


const LVL_LABEL = ['Debug', 'Info', 'Aviso', 'Error', 'Crítico'];
const LVL_TAG = ['gray', 'gray', 'yellow', 'orange', 'red'];
let tab = 'summary';
let searchState = { q: '', minLvl: 2, component: '', from: null, to: null, cluster: null, source: null };
let sevFilter = 'all';
let tplFilter = 'unknown';

export async function render(el) {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const bundleLogs = state.bundle?.logIndex?.size || 0;

  el.innerHTML = html`
    <div class="page-header">
      <div class="breadcrumb">Analizar</div>
      <h1 class="h-productive-05">Analizador de logs</h1>
      <p>Detecta problemas conocidos con la biblioteca de firmas, agrupa los errores en plantillas, dibuja la línea de tiempo, señala picos y correlaciona qué pasó antes de cada problema. Acepta bundles del collector, must-gather (OCP, Fusion, Data Foundation), snaps y ficheros de log sueltos.</p>
      <div class="actions" id="topActions"></div>
    </div>
    <div id="input"></div>
    <div id="progress"></div>
    <div id="out"></div>
  `;

  const drawInput = () => {
    $('#input').innerHTML = html`
      ${bundleLogs ? html`<div class="notification info">${icon('info')}<div style="flex:1"><b>El bundle cargado contiene ${bundleLogs} ficheros de log.</b>Puedes analizarlos directamente o añadir otros ficheros abajo.</div><button class="btn sm" id="useBundle">Analizar logs del bundle</button></div>` : ''}
      <div class="dropzone" id="dz" tabindex="0" role="button" aria-label="Seleccionar logs">
        ${icon('upload', 32)}
        <div class="dz-title">Arrastra logs, un must-gather (.tar.gz) o una carpeta</div>
        <div class="dz-sub">.tar.gz · .tgz · .gz · .log · .txt · carpetas completas. Varios ficheros a la vez.</div>
        <div style="margin-top:16px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
          <button class="btn tertiary sm" id="pickDir">${icon('folder')} Seleccionar carpeta</button>
          <button class="btn ghost sm" id="sample">${icon('play')} Probar con logs de ejemplo</button>
        </div>
        <input type="file" id="fileIn" multiple hidden>
        <input type="file" id="dirIn" webkitdirectory hidden>
      </div>`;
    bindDropzone($('#dz'), $('#fileIn'), run);
    const dirIn = $('#dirIn');
    $('#pickDir').onclick = (e) => { e.stopPropagation(); dirIn.click(); };
    dirIn.onchange = () => { if (dirIn.files.length) run([...dirIn.files]); dirIn.value = ''; };
    $('#sample').onclick = async (e) => { e.stopPropagation(); run([await fetchSample('must-gather-ejemplo.tar.gz')]); };
    const ub = $('#useBundle'); if (ub) ub.onclick = () => run(state.bundle.sources);
  };

  const run = async (files) => {
    $('#out').innerHTML = '';
    $('#progress').innerHTML = html`<div class="tile" style="margin-top:16px"><div style="display:flex;justify-content:space-between;gap:16px;align-items:center"><div><div class="h-productive-01">Analizando…</div><div class="helper mono" id="pFile">Preparando</div></div><div style="text-align:right"><div class="h-productive-03" id="pLines">0</div><div class="helper">líneas</div></div><button class="btn ghost sm" id="pCancel">Cancelar</button></div><div class="progress"><div></div></div></div>`;
    $('#pCancel').onclick = cancelLogs;
    try {
      await analyzeLogs(files, (p) => {
        const pl = $('#pLines'); if (pl) pl.textContent = fmtNum(p.lines);
        const pf = $('#pFile'); if (pf) pf.textContent = `${p.files} ficheros · ${p.file}`;
      });
      $('#progress').innerHTML = '';
      tab = 'summary';
      searchState = { q: '', minLvl: 2, component: '', from: null, to: null, cluster: null };
      toast(`Análisis completado: ${state.logs.findings.length} problemas conocidos`);
      drawOut();
    } catch (e) {
      $('#progress').innerHTML = html`<div class="notification error" style="margin-top:16px">${icon('error')}<div><b>Error en el análisis.</b>${e.message}</div></div>`;
    }
  };

  drawInput();
  if (state.logs) drawOut();
  else if (params.get('auto') && bundleLogs) run(state.bundle.sources);
}

// ---------------------------------------------------------------------------
function drawOut() {
  const r = state.logs;
  if (!r) return;
  $('#input').classList.add('hidden');
  $('#topActions').innerHTML = html`
    <button class="btn" id="expLogs">Exportar informe HTML ${icon('download')}</button>
    <button class="btn secondary" id="xlsLogs">Excel (.xlsx) ${icon('download')}</button>
    <button class="btn secondary" id="newAnalysis">Nuevo análisis ${icon('upload')}</button>`;
  $('#expLogs').onclick = () => exportLogs(r, { client: state.model?.manifest?.client });
  $('#xlsLogs').onclick = () => download(`logs-${(state.model?.manifest?.client || 'cliente').replace(/\W+/g, '_')}-${new Date().toISOString().slice(0, 10)}.xlsx`, xlsx(logSheets(r)));
  $('#newAnalysis').onclick = () => { $('#input').classList.remove('hidden'); $('#out').innerHTML = ''; $('#topActions').innerHTML = ''; state.logs = null; emit(); };

  const s = r.stats;
  const crit = r.findings.filter((f) => f.severity === 'critical').length;
  const high = r.findings.filter((f) => f.severity === 'high').length;
  const unknown = unknownErrors(r).length;
  $('#out').innerHTML = html`
    <div class="tabs" role="tablist">
      ${[['summary', 'Resumen'], ['findings', 'Problemas detectados', r.findings.length], ['templates', 'Errores agrupados', s.templates], ['search', 'Búsqueda'], ['files', 'Ficheros', s.files]].map(([k, l, n]) =>
        html`<button role="tab" data-t="${k}" class="${tab === k ? 'active' : ''}" aria-selected="${String(tab === k)}">${l}${n != null ? html`<span class="tag sm">${fmtNum(n)}</span>` : ''}</button>`)}
    </div>
    <div id="tabBody"></div>`;
  $$('#out .tabs button').forEach((b) => b.onclick = () => switchTab(b.dataset.t));
  switchTab(tab, { crit, high, unknown });
}

function switchTab(t, extra) {
  tab = t;
  $$('#out .tabs button').forEach((b) => { b.classList.toggle('active', b.dataset.t === t); b.setAttribute('aria-selected', b.dataset.t === t); });
  const body = $('#tabBody');
  ({ summary: drawSummary, findings: drawFindings, templates: drawTemplates, search: drawSearch, files: drawFiles })[t](body, extra);
}

// ---------------- Resumen ----------------
function drawSummary(el) {
  const r = state.logs, s = r.stats;
  const crit = r.findings.filter((f) => f.severity === 'critical');
  const high = r.findings.filter((f) => f.severity === 'high');
  const unknown = unknownErrors(r);
  const muted = r.templates.filter((t) => t.muted).length;
  const top = r.findings.slice(0, 6);
  const incs = incidents(r);
  el.innerHTML = html`
    ${s.indexTruncated ? html`<div class="notification warning">${icon('warn')}<div><b>Volumen muy alto.</b>La búsqueda guarda las primeras ${fmtNum(s.indexed)} líneas de aviso/error; los recuentos, firmas y plantillas sí incluyen todas las líneas.</div></div>` : ''}
    <div class="grid cols-4">
      <div class="stat"><div class="label-01">${icon('error')} Problemas críticos</div><div class="value">${crit.length}</div><div class="sub">${high.length} de severidad alta</div></div>
      <div class="stat"><div class="label-01">${icon('tag')} Problemas conocidos</div><div class="value">${r.findings.length}</div><div class="sub">de ${state.library.reduce((a, l) => a + l.signatures.length, 0) + state.custom.length} firmas evaluadas</div></div>
      <div class="stat"><div class="label-01">${icon('warn')} Errores sin firma</div><div class="value">${unknown.length}</div><div class="sub">plantillas de error no reconocidas${muted ? ` · ${muted} silenciadas` : ''}</div></div>
      <div class="stat"><div class="label-01">${icon('logs')} Líneas analizadas</div><div class="value">${fmtNum(s.lines)}</div><div class="sub">${s.files} ficheros · ${(s.ms / 1000).toFixed(1)} s · ${fmtNum(s.levels[3] + s.levels[4])} errores</div></div>
    </div>

    ${incs.length ? html`<div class="section"><h2 style="margin-bottom:4px">Incidentes</h2>
      <p class="muted" style="margin:0 0 16px">Problemas que empiezan seguidos (menos de 15 min entre uno y el siguiente), en el orden en que aparecen. El primero es el mejor sitio para empezar a mirar; coincidir en el tiempo no prueba la causa.</p>
      ${incs.slice(0, 4).map((inc, k) => html`<div class="tile" style="margin-bottom:8px">
        <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;justify-content:space-between">
          <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">${sevTag(inc.severity)}<b style="font-weight:600">${fmtTime(inc.start)} → ${fmtTime(inc.end, false)}</b><span class="helper">${inc.findings.length} problema(s) · ${fmtNum(inc.errors)} errores en la ventana${inc.pods.length ? ` · ${inc.pods.length} pod(s)` : ''}</span></div>
          <button class="btn ghost sm" data-win="${k}">${icon('search')} Ver líneas de la ventana</button></div>
        <p style="margin:8px 0">${narrative(inc, (t) => new Date(t).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }))}</p>
        <ol class="detail" style="margin:0">${inc.findings.slice(0, 8).map((f) => html`<li><span class="helper mono">+${f.delta} min</span> ${sevTag(f.severity)} <a href="#" data-fid="${f.id}">${f.title}</a> <span class="helper">(${fmtNum(f.count)}${f.components[0] ? ` · ${f.components[0]}` : ''})</span></li>`)}</ol>
      </div>`)}
      ${incs.length > 4 ? html`<div class="helper">${incs.length - 4} incidente(s) más, de menor gravedad.</div>` : ''}
    </div>` : ''}

    <div class="section">
      <div style="display:flex;justify-content:space-between;align-items:baseline;gap:16px;flex-wrap:wrap"><h2 style="margin-bottom:8px">Línea de tiempo</h2><span class="helper">${fmtTime(s.minT)} – ${fmtTime(s.maxT)} (${fmtDuration(s.maxT - s.minT)})</span></div>
      <div class="chart" id="tl"></div>
      ${r.spikes.length ? html`<div class="notification warning" style="margin-top:16px">${icon('warn')}<div><b>${r.spikes.length} pico(s) de errores detectados.</b>${r.spikes.slice(0, 5).map((p) => `${fmtTime(p.t)} (${fmtNum(p.count)} errores)`).join(' · ')}. Marcados con ▼ en la gráfica.</div></div>` : ''}
    </div>

    <div class="section grid cols-2">
      <div>
        <h2>Principales problemas</h2>
        ${top.length ? html`<div class="table-wrap"><table class="dt">
          <thead><tr><th>Severidad</th><th>Problema</th><th class="num">Ocurrencias</th></tr></thead>
          <tbody>${top.map((f) => html`<tr class="clickable" data-fid="${f.id}"><td>${sevTag(f.severity)}</td><td>${f.title}<div class="helper">${f.components.slice(0, 2).map((c) => c[0]).join(', ')}</div></td><td class="num">${fmtNum(f.count)}</td></tr>`)}</tbody>
        </table></div>` : html`<div class="empty"><h3>Sin problemas conocidos</h3><p>Ninguna firma coincide. Revisa "Errores agrupados" para ver errores no catalogados.</p></div>`}
      </div>
      <div>
        <h2>Componentes con más errores</h2>
        <div class="tile" id="comps"></div>
      </div>
    </div>`;

  timelineChart($('#tl'), r.timeline, {
    step: s.step, marks: r.spikes.map((p) => ({ t: p.t, label: `Pico: ${p.count} errores` })),
    onSelect: (t0, t1) => { searchState = { ...searchState, q: '', from: t0, to: t1, cluster: null }; switchTab('search'); },
  });
  componentBars($('#comps'), r.components, { onClick: (c) => { searchState = { ...searchState, q: '', component: c, from: null, to: null, cluster: null }; switchTab('search'); } });
  $$('[data-win]', el).forEach((b) => b.onclick = () => { const inc = incs[+b.dataset.win]; searchState = { q: '', minLvl: 2, component: '', from: inc.start - 60000, to: inc.end + 60000, cluster: null, source: null }; switchTab('search'); });
  $$('a[data-fid]', el).forEach((a) => a.onclick = (e) => { e.preventDefault(); openFinding(a.dataset.fid); });
  $$('tr[data-fid]', el).forEach((tr) => tr.onclick = () => openFinding(tr.dataset.fid));
}

function openFinding(id) {
  sevFilter = 'all';
  switchTab('findings');
  setTimeout(() => { const d = document.getElementById('f-' + id); if (d) { d.open = true; d.scrollIntoView({ block: 'start', behavior: 'smooth' }); } }, 50);
}

// ---------------- Problemas detectados ----------------
function drawFindings(el) {
  const r = state.logs;
  const list = r.findings.filter((f) => sevFilter === 'all' || f.severity === sevFilter);
  const srcName = (id) => r.sources[id]?.path || '';
  el.innerHTML = html`
    <div class="table-toolbar" style="margin-bottom:1px">
      <div class="title"><h3>Problemas detectados</h3><p>Coincidencias con la biblioteca de firmas, ordenadas por severidad y ocurrencias.</p></div>
      <div style="display:flex;align-items:center;padding:0 16px"><select class="input" id="sevF" style="width:180px" aria-label="Filtrar por severidad">
        <option value="all">Todas las severidades</option>${Object.entries(SEVERITY).map(([k, v]) => html`<option value="${k}" ${sevFilter === k ? 'selected' : ''}>${v.label}</option>`)}</select></div>
    </div>
    ${list.length ? list.map((f) => html`
      <details class="result" id="f-${f.id}">
        <summary>${sevTag(f.severity)}
          <div><div class="r-title">${f.title} ${f.custom ? html`<span class="tag sm purple">propia</span>` : ''}${f.scope === 'validate' ? html` <span class="tag sm" title="Firma genérica pendiente de validar con casos reales">por validar</span>` : ''}</div>
          <div class="r-sum">${fmtNum(f.count)} ocurrencias · ${f.components.length} componente(s) · ${fmtTime(f.first)} → ${fmtTime(f.last)}</div></div>
          <span class="chev">${icon('chev')}</span></summary>
        <div class="r-body">
          <div class="r-id">${f.id} · ${f.component}</div>
          <div class="grid cols-2" style="margin-top:12px">
            <div>
              ${f.cause.length ? html`<div class="h-productive-01">Causas probables</div><ul class="detail">${f.cause.map((c) => html`<li>${c}</li>`)}</ul>` : ''}
              ${f.fix ? html`<div class="fixbox"><b>Qué hacer</b>${f.fix}</div>` : ''}
              ${f.precededBy?.length ? html`<div class="h-productive-01" style="margin-top:16px">Empezó después de</div><ul class="detail">${f.precededBy.map((p) => html`<li>${p.title} (${p.deltaMin} min antes)</li>`)}</ul>` : ''}
              ${f.related.length ? html`<div class="helper" style="margin-top:12px">Relacionado: ${f.related.join(', ')}</div>` : ''}
              ${f.refs.length ? html`<div class="helper" style="margin-top:4px">Referencias: ${raw(f.refs.map((u) => /^https?:/.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(u)}</a>` : esc(u)).join(', '))}</div>` : ''}
            </div>
            <div>
              <div class="h-productive-01">Componentes afectados</div>
              <ul class="detail">${f.components.slice(0, 8).map(([c, n]) => html`<li><span class="mono">${c}</span> — ${fmtNum(n)}</li>`)}</ul>
              ${f.extracted.length ? html`<div class="h-productive-01" style="margin-top:12px">Valores extraídos</div><ul class="detail">${f.extracted.slice(0, 8).map(([k, n]) => html`<li><span class="mono">${k}</span> — ${fmtNum(n)}</li>`)}</ul>` : ''}
            </div>
          </div>
          ${podBlock(f)}
          ${stepsHtml(findingSteps(f))}
          <div class="h-productive-01" style="margin-top:16px">Ejemplos</div>
          ${f.samples.slice(0, 3).map((sm) => html`<div class="logbox"><div class="helper mono">${srcName(sm.src)}:${sm.lineNo}</div>${sm.before.map((b) => html`<div class="logline ctx">${b}</div>`)}<div class="logline">${sm.line}</div></div>`)}
          <div class="btn-set" style="margin-top:12px">
            <button class="btn ghost sm" data-search="${f.id}">${icon('search')} Ver todas las líneas</button>
          </div>
        </div>
      </details>`) : html`<div class="empty"><h3>Sin problemas en este filtro</h3></div>`}`;
  $('#sevF').onchange = (e) => { sevFilter = e.target.value; drawFindings(el); };
  bindSteps(el);
  $$('[data-search]', el).forEach((b) => b.onclick = () => {
    const sig = [...state.library.flatMap((l) => l.signatures), ...state.custom].find((s) => s.id === b.dataset.search);
    searchState = { q: sig?.pattern || '', minLvl: 0, component: '', from: null, to: null, cluster: null };
    switchTab('search');
  });
}

function podBlock(f) {
  const ps = podStates(state.model, f.pods);
  if (!ps.length) return '';
  return html`<div class="h-productive-01" style="margin-top:16px">Estado de los pods en el bundle</div>
    <div class="table-wrap"><table class="dt compact"><thead><tr><th>Pod</th><th>Nodo</th><th>Fase</th><th class="num">Reinicios</th><th>Esperando</th><th>Última terminación</th></tr></thead>
    <tbody>${ps.slice(0, 12).map((p) => html`<tr><td class="mono" style="word-break:break-all">${p.bad ? html`<span class="tag sm red">revisar</span> ` : ''}${p.key}</td><td>${p.node || '—'}</td><td>${p.phase}${p.ready ? '' : ' · no Ready'}</td><td class="num">${p.restarts}</td><td>${p.waiting || '—'}</td><td>${p.lastTerm || '—'}</td></tr>`)}</tbody></table></div>`;
}

// ---------------- Errores agrupados (plantillas) ----------------
function drawTemplates(el) {
  const r = state.logs;
  const list = r.templates.filter((t) => tplFilter === 'all' || (tplFilter === 'unknown' && !t.matched && !t.muted && t.lvl >= 3) || (tplFilter === 'errors' && t.lvl >= 3) || (tplFilter === 'warn' && t.lvl === 2) || (tplFilter === 'muted' && t.muted));
  el.innerHTML = html`
    <div class="table-toolbar" style="margin-bottom:1px">
      <div class="title"><h3>Errores agrupados</h3><p>Mensajes parecidos agrupados en plantillas (las partes variables aparecen como &lt;*&gt;, &lt;NUM&gt;, &lt;IP&gt;…). Los errores sin firma son candidatos a nuevas firmas; los que sean ruido conocido se pueden silenciar (se recuerda para los próximos análisis).</p></div>
      <div style="display:flex;align-items:center;padding:0 16px"><select class="input" id="tplF" style="width:220px" aria-label="Filtrar plantillas">
        ${[['unknown', 'Errores sin firma conocida'], ['errors', 'Todos los errores'], ['warn', 'Avisos'], ['muted', `Silenciadas (${r.templates.filter((t) => t.muted).length})`], ['all', 'Todas']].map(([k, l]) => html`<option value="${k}" ${tplFilter === k ? 'selected' : ''}>${l}</option>`)}</select></div>
    </div>
    <div class="table-wrap"><table class="dt">
      <thead><tr><th>Nivel</th><th>Plantilla</th><th class="num">Ocurrencias</th><th>Máx./min</th><th>Componentes</th><th></th></tr></thead>
      <tbody>${list.slice(0, 300).map((t) => html`<tr>
        <td><span class="tag sm ${LVL_TAG[t.lvl]}">${LVL_LABEL[t.lvl]}</span>${t.matched ? html`<div class="helper" style="margin-top:4px">con firma</div>` : ''}${t.muted ? html`<div class="helper" style="margin-top:4px">silenciada</div>` : ''}</td>
        <td><div class="logline">${t.template}</div><div class="helper" style="margin-top:4px">${fmtTime(t.first)} → ${fmtTime(t.last)}</div></td>
        <td class="num">${fmtNum(t.count)}</td>
        <td class="num" title="${t.burst.at ? fmtTime(t.burst.at) : ''}">${fmtNum(t.burst.perMin)}</td>
        <td class="helper">${t.components.slice(0, 3).map((c) => c[0]).join(', ')}</td>
        <td style="white-space:nowrap"><button class="btn ghost sm" data-lines="${t.id}" title="Ver líneas">${icon('search')}</button><button class="btn ghost sm" data-sig="${t.id}" title="Crear firma a partir de esta plantilla">${icon('add')} Firma</button><button class="btn ghost sm" data-mute="${t.id}" title="${t.muted ? 'Dejar de silenciar' : 'Silenciar: ruido conocido, no cuenta como error sin firma'}">${t.muted ? 'Reactivar' : 'Silenciar'}</button></td>
      </tr>`)}</tbody>
    </table></div>
    ${list.length > 300 ? html`<div class="helper" style="margin-top:8px">Mostrando 300 de ${fmtNum(list.length)} plantillas.</div>` : ''}
    ${!list.length ? html`<div class="empty"><h3>Sin plantillas en este filtro</h3></div>` : ''}`;
  $('#tplF').onchange = (e) => { tplFilter = e.target.value; drawTemplates(el); };
  $$('[data-lines]', el).forEach((b) => b.onclick = () => { searchState = { q: '', minLvl: 0, component: '', from: null, to: null, cluster: +b.dataset.lines }; switchTab('search'); });
  $$('[data-sig]', el).forEach((b) => b.onclick = () => createSignature(r.templates.find((t) => t.id === +b.dataset.sig)));
  $$('[data-mute]', el).forEach((b) => b.onclick = async () => {
    const t = r.templates.find((x) => x.id === +b.dataset.mute);
    const entry = (state.muted || []).find((m) => { try { return new RegExp(m.re, 'i').test(t.sample || ''); } catch { return false; } }) || { re: templateToRegex(t.template), template: t.template };
    await toggleMuted(entry);
    drawTemplates(el);
  });
}

export { templateToRegex };

async function createSignature(t) {
  const pattern = templateToRegex(t.template);
  const comp = (t.components[0]?.[0] || 'general').split('/')[0];
  const dlg = await modal({
    title: 'Crear firma a partir de un error',
    primary: 'Guardar firma',
    body: html`
      <p class="helper" style="margin:0">La firma se guarda en este navegador (Firmas de logs → Propias). Puedes exportarla y añadirla al repositorio para que la use todo el equipo.</p>
      <div class="field"><label>Ejemplo</label><div class="logbox" style="margin:0"><div class="logline">${t.sample}</div></div></div>
      <div class="form-row">
        <div class="field"><label for="sId">ID</label><input class="input" id="sId" value="CUSTOM-${String(Date.now()).slice(-6)}"></div>
        <div class="field"><label for="sSev">Severidad</label><select class="input" id="sSev">${Object.entries(SEVERITY).map(([k, v]) => html`<option value="${k}" ${k === (t.lvl >= 4 ? 'critical' : t.lvl >= 3 ? 'high' : 'medium') ? 'selected' : ''}>${v.label}</option>`)}</select></div>
        <div class="field"><label for="sComp">Componente</label><input class="input" id="sComp" value="${comp}"></div>
      </div>
      <div class="field"><label for="sTitle">Título</label><input class="input" id="sTitle" placeholder="Qué problema es"></div>
      <div class="field"><label for="sPat">Patrón (expresión regular, sin distinguir mayúsculas)</label><textarea class="input mono" id="sPat" rows="3">${pattern}</textarea><div class="helper" id="sTest"></div></div>
      <div class="field"><label for="sCause">Causas probables (una por línea)</label><textarea class="input" id="sCause" rows="2"></textarea></div>
      <div class="field"><label for="sFix">Qué hacer</label><textarea class="input" id="sFix" rows="2"></textarea></div>`,
    onOpen: (m) => {
      const test = () => {
        try { const ok = new RegExp(m.querySelector('#sPat').value, 'i').test(t.sample); m.querySelector('#sTest').innerHTML = ok ? '✓ El patrón coincide con el ejemplo' : '✕ El patrón NO coincide con el ejemplo'; }
        catch (e) { m.querySelector('#sTest').textContent = 'Expresión regular no válida: ' + e.message; }
      };
      m.querySelector('#sPat').addEventListener('input', test); test();
    },
  });
  if (!dlg) return;
  const v = (id) => dlg.querySelector(id).value.trim();
  try { new RegExp(v('#sPat'), 'i'); } catch { toast('Expresión regular no válida', 'error'); return; }
  const sig = { id: v('#sId'), title: v('#sTitle') || 'Firma propia', severity: v('#sSev'), component: v('#sComp'), pattern: v('#sPat'), cause: v('#sCause').split('\n').map((x) => x.trim()).filter(Boolean), fix: v('#sFix'), created: Date.now() };
  await store.put('signatures', sig);
  state.custom = await store.all('signatures');
  toast('Firma guardada. Vuelve a analizar para aplicarla.');
}

// ---------------- Búsqueda ----------------
function drawSearch(el) {
  const r = state.logs;
  const comps = r.components.map((c) => c.component).sort();
  el.innerHTML = html`
    <div class="tile">
      <div class="form-row">
        <div class="search" style="flex:3 1 320px">${icon('search')}<input id="q" placeholder="Texto o expresión regular (p. ej. quorum|expel)" value="${searchState.q}" aria-label="Buscar"></div>
        <div class="field" style="flex:0 1 160px"><select class="input" id="lvl" aria-label="Nivel mínimo">${[[0, 'Todos los niveles'], [2, 'Aviso o superior'], [3, 'Error o superior'], [4, 'Solo críticos']].map(([v, l]) => html`<option value="${v}" ${searchState.minLvl === v ? 'selected' : ''}>${l}</option>`)}</select></div>
        <div class="field" style="flex:1 1 220px"><select class="input" id="comp" aria-label="Componente"><option value="">Todos los componentes</option>${comps.map((c) => html`<option ${c === searchState.component ? 'selected' : ''}>${c}</option>`)}</select></div>
        <button class="btn md" id="go">Buscar</button>
      </div>
      <div id="chips" style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap"></div>
      <div class="helper" style="margin-top:8px">La búsqueda recorre las líneas de aviso, error y críticas de todos los ficheros (texto o expresión regular). Se muestran como máximo 500 resultados. El botón de cada línea muestra su contexto en el mismo fichero (±5 min).</div>
    </div>
    <div id="results" style="margin-top:16px"></div>`;
  const chips = () => {
    const c = [];
    if (searchState.from) c.push(html`<span class="tag blue">${icon('info', 12)} ${fmtTime(searchState.from)} – ${fmtTime(searchState.to, false)} <button class="icon-btn" style="width:18px;height:18px;color:inherit" data-clear="time" aria-label="Quitar filtro de tiempo">${icon('close', 12)}</button></span>`);
    if (searchState.source != null) c.push(html`<span class="tag blue">${(r.sources[searchState.source]?.path || '').split('/').slice(-3).join('/')} <button class="icon-btn" style="width:18px;height:18px;color:inherit" data-clear="source" aria-label="Quitar filtro de fichero">${icon('close', 12)}</button></span>`);
    if (searchState.cluster != null) c.push(html`<span class="tag blue">Plantilla #${searchState.cluster} <button class="icon-btn" style="width:18px;height:18px;color:inherit" data-clear="cluster" aria-label="Quitar filtro de plantilla">${icon('close', 12)}</button></span>`);
    $('#chips').innerHTML = c.join('');
    $$('[data-clear]').forEach((b) => b.onclick = () => { if (b.dataset.clear === 'time') { searchState.from = searchState.to = null; } else if (b.dataset.clear === 'source') searchState.source = null; else searchState.cluster = null; go(); });
  };
  const go = async () => {
    searchState.q = $('#q').value;
    searchState.minLvl = +$('#lvl').value;
    searchState.component = $('#comp').value;
    chips();
    $('#results').innerHTML = '<div class="progress"><div></div></div>';
    const res = await searchLogs({ ...searchState, limit: 500 });
    let hl = null;
    if (searchState.q) { try { hl = new RegExp(`(${searchState.q})`, 'gi'); } catch { hl = null; } }
    const mark = (s) => { const e = esc(s); if (!hl) return e; try { return e.replace(hl, '<mark>$1</mark>'); } catch { return e; } };
    $('#results').innerHTML = html`
      <div class="table-toolbar" style="margin-bottom:1px"><div class="title"><h3>${fmtNum(res.total)} líneas</h3><p>${res.total > res.rows.length ? `Mostrando las primeras ${res.rows.length}` : ''}</p></div>
        ${res.rows.length ? html`<div style="display:flex;align-items:center;padding:0 16px"><button class="btn ghost sm" id="copyRes">${icon('copy')} Copiar resultados</button></div>` : ''}</div>
      <div class="table-wrap"><table class="dt compact">
        <thead><tr><th style="width:150px">Hora</th><th style="width:80px">Nivel</th><th>Línea</th><th style="width:48px"></th></tr></thead>
        <tbody>${res.rows.map((e) => html`<tr><td class="mono">${fmtTime(e.t)}</td><td><span class="tag sm ${LVL_TAG[e.l]}">${LVL_LABEL[e.l]}</span></td>
          <td><div class="helper mono">${r.sources[e.s]?.component} · ${(r.sources[e.s]?.path || '').split('/').slice(-3).join('/')}:${e.n}</div><div class="logline">${raw(mark(e.m))}</div></td><td><button class="btn ghost sm" data-ctx="${e.s}:${e.t || ''}" title="Contexto: avisos y errores del mismo fichero 5 min antes y después">${icon('logs')}</button></td></tr>`)}</tbody>
      </table></div>`;
    $$('[data-ctx]').forEach((b) => b.onclick = () => {
      const [src, t] = b.dataset.ctx.split(':');
      searchState = { q: '', minLvl: 0, component: '', cluster: null, source: +src, from: t ? +t - 300000 : null, to: t ? +t + 300000 : null };
      $('#q').value = ''; $('#lvl').value = '0'; $('#comp').value = '';
      go();
    });
    const cr = $('#copyRes'); if (cr) cr.onclick = () => copyText(res.rows.map((e) => `${fmtTime(e.t)} [${LVL_LABEL[e.l]}] ${r.sources[e.s]?.component}: ${e.m}`).join('\n'));
  };
  $('#go').onclick = go;
  $('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  $('#lvl').onchange = go; $('#comp').onchange = go;
  go();
}

// ---------------- Ficheros ----------------
function drawFiles(el) {
  const r = state.logs;
  const rows = [...r.sources].sort((a, b) => (b.critical * 1e6 + b.error * 1e3 + b.warn) - (a.critical * 1e6 + a.error * 1e3 + a.warn));
  el.innerHTML = html`
    <div class="table-wrap"><table class="dt compact">
      <thead><tr><th>Fichero</th><th>Namespace</th><th>Componente</th><th>Pod en el bundle</th><th class="num">Líneas</th><th class="num">Críticos</th><th class="num">Errores</th><th class="num">Avisos</th></tr></thead>
      <tbody>${rows.map((s) => html`<tr class="clickable" data-src="${s.id}"><td class="mono" style="word-break:break-all">${s.path}${s.previous ? html` <span class="tag sm">anterior</span>` : ''}</td><td>${s.ns || '—'}</td><td class="mono">${s.component}</td>
        <td>${podCell(s)}</td>
        <td class="num">${fmtNum(s.lines)}</td><td class="num">${fmtNum(s.critical)}</td><td class="num">${fmtNum(s.error)}</td><td class="num">${fmtNum(s.warn)}</td></tr>`)}</tbody>
    </table></div>`;
  $$('tr[data-src]', el).forEach((tr) => tr.onclick = () => { searchState = { q: '', minLvl: 2, component: r.sources[+tr.dataset.src].component, from: null, to: null, cluster: null }; switchTab('search'); });
}

function podCell(s) {
  if (!s.pod || !state.model?.pods?.length) return '—';
  const [p] = podStates(state.model, [`${s.ns}/${s.pod}`]);
  if (!p) return html`<span class="helper">no está en el bundle</span>`;
  return html`${p.bad ? html`<span class="tag sm red">revisar</span> ` : ''}${p.phase}${p.restarts ? ` · ${p.restarts} reinicios` : ''}${p.lastTerm ? ` · ${p.lastTerm}` : ''}${p.waiting ? ` · ${p.waiting}` : ''}`;
}

// ---------------- Excel ----------------
function logSheets(r) {
  const T = (t) => (t ? new Date(t).toISOString().replace('T', ' ').slice(0, 19) : '');
  const SEVL = Object.fromEntries(Object.entries(SEVERITY).map(([k, v]) => [k, v.label]));
  return [
    { name: 'Incidentes', rows: [['Gravedad', 'Inicio (UTC)', 'Fin (UTC)', 'Resumen', 'Secuencia', 'Componentes', 'Errores en la ventana'],
      ...incidents(r).map((i) => [SEVL[i.severity] || i.severity, T(i.start), T(i.end), narrative(i, (t) => T(t).slice(11, 16)), i.findings.map((f) => `+${f.delta} min ${f.title}`).join('\n'), i.components.slice(0, 8).join(', '), i.errors])] },
    { name: 'Problemas', rows: [['Severidad', 'ID', 'Problema', 'Componente', 'Ocurrencias', 'Primera (UTC)', 'Última (UTC)', 'Componentes afectados', 'Pods', 'Causas probables', 'Qué hacer', 'Ejemplo'],
      ...r.findings.map((f) => [SEVL[f.severity] || f.severity, f.id, f.title, f.component, f.count, T(f.first), T(f.last), f.components.map((c) => `${c[0]} (${c[1]})`).join(', '), (f.pods || []).join(', '), f.cause.join('\n'), f.fix, f.samples[0]?.line || ''])] },
    { name: 'Errores agrupados', rows: [['Nivel', 'Plantilla', 'Ocurrencias', 'Máx./min', 'Primera (UTC)', 'Última (UTC)', 'Componentes', 'Con firma', 'Silenciada', 'Ejemplo'],
      ...r.templates.filter((t) => t.lvl >= 2).slice(0, 1000).map((t) => [LVL_LABEL[t.lvl], t.template, t.count, t.burst.perMin, T(t.first), T(t.last), t.components.slice(0, 4).map((c) => c[0]).join(', '), t.matched ? 'Sí' : 'No', t.muted ? 'Sí' : 'No', t.sample])] },
    { name: 'Ficheros', rows: [['Fichero', 'Namespace', 'Componente', 'Líneas', 'Críticos', 'Errores', 'Avisos'], ...r.sources.map((s) => [s.path, s.ns || '', s.component, s.lines, s.critical, s.error, s.warn])] },
  ];
}
