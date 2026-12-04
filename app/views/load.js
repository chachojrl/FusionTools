import { state } from '../state.js';
import { html, icon, $, bindDropzone, toast, fmtTime, esc } from '../ui/dom.js';
import { openBundle, fetchSample } from '../actions.js';
import { store } from '../core/store.js';

export async function render(el) {
  const clients = await store.all('clients').catch(() => []);
  el.innerHTML = html`
    <div class="page-header">
      <div class="breadcrumb">Recoger datos</div>
      <h1 class="h-productive-05">Cargar bundle</h1>
      <p>Arrastra el <code>.tar.gz</code> generado por el collector o selecciona la carpeta descomprimida. Se analiza en este navegador: no se sube a ningún servidor.</p>
    </div>

    <div class="tile" style="margin-bottom:16px">
      <div class="form-row">
        <div class="field"><label for="lClient">Asociar al cliente (para el historial)</label>
          <select class="input" id="lClient"><option value="">— Sin cliente —</option>${clients.map((c) => html`<option value="${c.id}" ${c.id === state.clientId ? 'selected' : ''}>${c.name}</option>`)}</select></div>
        <div class="field" style="flex:0 0 auto"><a class="btn ghost md" href="#/clients">${icon('add')} Nuevo cliente</a></div>
      </div>
    </div>

    <div class="dropzone" id="dz" tabindex="0" role="button" aria-label="Seleccionar bundle">
      ${icon('upload', 32)}
      <div class="dz-title">Arrastra aquí el bundle (.tar.gz) o una carpeta</div>
      <div class="dz-sub">o haz clic para seleccionar un fichero</div>
      <div style="margin-top:16px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
        <button class="btn tertiary sm" id="pickDir">${icon('folder')} Seleccionar carpeta</button>
        <button class="btn ghost sm" id="sample">${icon('play')} Cargar bundle de ejemplo</button>
      </div>
      <input type="file" id="fileIn" accept=".gz,.tgz,.tar" hidden>
      <input type="file" id="dirIn" webkitdirectory hidden>
    </div>
    <div id="status"></div>
    <div id="summary"></div>
  `;

  $('#lClient').onchange = async (e) => {
    state.clientId = e.target.value || null;
    await store.put('settings', { id: 'activeClient', value: state.clientId });
  };

  const go = async (files) => {
    $('#status').innerHTML = html`<div class="tile" style="margin-top:16px"><div>Leyendo ${files.length === 1 ? files[0].name : files.length + ' ficheros'}…</div><div class="progress"><div></div></div></div>`;
    try {
      await openBundle(files);
      toast('Bundle cargado y analizado');
      $('#status').innerHTML = '';
      showSummary();
    } catch (e) {
      console.error(e);
      $('#status').innerHTML = html`<div class="notification error" style="margin-top:16px">${icon('error')}<div><b>No se pudo cargar.</b>${e.message}</div></div>`;
    }
  };
  bindDropzone($('#dz'), $('#fileIn'), go);
  const dirIn = $('#dirIn');
  $('#pickDir').onclick = (e) => { e.stopPropagation(); dirIn.click(); };
  dirIn.onchange = () => { if (dirIn.files.length) go([...dirIn.files]); dirIn.value = ''; };
  $('#sample').onclick = async (e) => { e.stopPropagation(); go([await fetchSample('fusion-bundle-ejemplo-all.tar.gz')]); };

  if (state.model) showSummary();
}

function showSummary() {
  const m = state.model, pf = state.results.preflight, hc = state.results.health;
  const files = state.bundle.files.size, logs = state.bundle.logIndex.size;
  const col = m.collected;
  $('#summary').innerHTML = html`
    <div class="section">
      <h2>Contenido del bundle</h2>
      ${state.bundle.skipped?.length ? html`<div class="notification warning">${icon('warn')}<div><b>Ficheros omitidos por tamaño (más de 200 MB).</b>${state.bundle.skipped.map((s) => `${s.path} (${(s.size / 1048576).toFixed(0)} MB)`).join(', ')}. Las comprobaciones que dependen de ellos saldrán "sin datos". Si es <code>operators/csv.json</code>, vuelve a generar el bundle con la última versión del collector, que excluye los CSV copiados en cada namespace.</div></div>` : ''}
      ${!m.collected.cluster && !m.collected.nodes && files ? html`<div class="notification error">${icon('error')}<div><b>No se reconoce la estructura del bundle.</b>No aparecen cluster/ ni nodes/ en la raíz. Primeros ficheros: ${[...state.bundle.files.keys()].slice(0, 5).join(', ')}</div></div>` : ''}
      <div class="grid cols-4">
        <div class="stat"><div class="label-01">Cliente</div><div class="value" style="font-size:24px">${m.manifest.client || '—'}</div><div class="sub">${m.manifest.mode ? 'modo ' + m.manifest.mode : ''} · ${fmtTime(Date.parse(m.manifest.collected_at))}</div></div>
        <div class="stat"><div class="label-01">OpenShift</div><div class="value" style="font-size:24px">${m.ocp?.version || '—'}</div><div class="sub">${m.infra?.platform || ''} · ${m.nodes.length} nodos</div></div>
        <div class="stat"><div class="label-01">IBM Storage Fusion</div><div class="value" style="font-size:24px">${m.fusion.version || (m.fusion.installed ? 'Instalado' : 'No instalado')}</div><div class="sub">${Object.entries(m.fusion.services).filter(([, v]) => v).length} servicios detectados</div></div>
        <div class="stat"><div class="label-01">Ficheros</div><div class="value" style="font-size:24px">${files}</div><div class="sub">${logs} ficheros de log</div></div>
      </div>
      <div class="table-wrap" style="margin-top:16px"><table class="dt compact">
        <thead><tr><th>Sección</th><th>Estado</th></tr></thead>
        <tbody>${[['Clúster', col.cluster], ['Nodos', col.nodes], ['Comprobaciones de nodo (--node-checks)', col.nodeChecks], ['Operadores', col.operators], ['Almacenamiento (PVC/PV)', col.storage], ['Pods y eventos', col.health], ['CRs de Fusion / Scale / DF / Backup / DR', col.fusion], ['Logs', logs > 0]].map(([k, v]) =>
          html`<tr><td>${k}</td><td>${v ? html`<span class="tag green">${icon('check', 12)} Incluido</span>` : html`<span class="tag">No incluido</span>`}</td></tr>`)}</tbody>
      </table></div>
      <div class="btn-set" style="margin-top:16px">
        <a class="btn" href="#/preflight">Ver preflight (${pf?.score ?? '—'}/100) ${icon('chev')}</a>
        <a class="btn secondary" href="#/health">Ver health check (${hc?.score ?? '—'}/100) ${icon('chev')}</a>
        ${logs ? html`<a class="btn secondary" href="#/logs?auto=1">Analizar ${logs} logs ${icon('logs')}</a>` : ''}
        <a class="btn ghost" href="#/inventory">Inventario ${icon('inventory')}</a>
      </div>
    </div>`;
}
