// Ajustes: matriz de compatibilidad, copia de seguridad de datos locales, borrado.
import { state, emit } from '../state.js';
import { html, icon, $, toast, download, modal } from '../ui/dom.js';
import { store } from '../core/store.js';
import { VERSION } from '../main.js';

export async function render(el) {
  el.innerHTML = html`
    <div class="page-header">
      <div class="breadcrumb">Gestionar</div>
      <h1 class="h-productive-05">Ajustes</h1>
    </div>

    <div class="section">
      <h2>Matriz de compatibilidad</h2>
      ${state.matrix._custom ? html`<div class="notification info">${icon('info')}<div><b>Usando una matriz personalizada</b>guardada en este navegador (no la del repositorio).</div></div>` : ''}
      ${!state.matrix.verified ? html`<div class="notification warning">${icon('warn')}<div><b>Sin verificar.</b>Revisa versiones y mínimos contra la documentación oficial y pon <code>"verified": true</code>. Lo ideal es corregirla en <code>data/compat-matrix.json</code> del repositorio para que la use todo el equipo.</div></div>` : ''}
      <div class="tile">
        <div class="field"><label for="mx">JSON de la matriz (formato v2: por versión, bloques sds y hci con OCP, plataformas, upgrade, recursos, hardware y red)</label>
          <textarea class="input mono" id="mx" rows="18" spellcheck="false"></textarea></div>
        <div class="btn-set" style="margin-top:16px">
          <button class="btn" id="mxSave">Guardar en este navegador</button>
          <button class="btn secondary" id="mxDown">Descargar JSON ${icon('download')}</button>
          <button class="btn ghost" id="mxReset">Volver a la del repositorio</button>
        </div>
      </div>
    </div>

    <div class="section">
      <h2>Datos locales</h2>
      <p class="muted" style="margin:-8px 0 16px">Clientes, historial, firmas propias y ajustes se guardan en el almacenamiento de este navegador (IndexedDB). Exporta una copia para no perderlos o para moverlos a otro equipo.</p>
      <div class="btn-set">
        <button class="btn secondary" id="bkExp">Exportar todos los datos ${icon('download')}</button>
        <button class="btn ghost" id="bkImp">${icon('upload')} Importar copia</button>
        <input type="file" id="bkIn" accept=".json" hidden>
        <button class="btn danger" id="wipe">Borrar todos los datos locales ${icon('trash')}</button>
      </div>
    </div>

    <div class="section">
      <h2>Acerca de</h2>
      <div class="tile"><dl class="kv">
        <dt>Versión</dt><dd>${VERSION}</dd>
        <dt>Privacidad</dt><dd>Los bundles y logs se procesan en el navegador. La página no envía datos a ningún servidor.</dd>
        <dt>Sin conexión</dt><dd>Tras la primera visita, la app funciona sin conexión (service worker).</dd>
        <dt>Tipografía</dt><dd>IBM Plex (SIL Open Font License), incluida en vendor/fonts.</dd>
      </dl></div>
    </div>`;

  const mx = $('#mx');
  const { _custom, ...clean } = state.matrix;
  mx.value = JSON.stringify(clean, null, 2);
  $('#mxSave').onclick = async () => {
    try {
      const j = JSON.parse(mx.value);
      if (!j.fusion_versions || typeof j.fusion_versions !== 'object') throw new Error('falta fusion_versions');
      await store.put('settings', { id: 'matrix', value: j });
      state.matrix = { ...j, _custom: true };
      state.results = { preflight: null, health: null };
      toast('Matriz guardada. Vuelve a abrir el preflight para recalcular.');
      emit(); render(el);
    } catch (e) { toast('JSON no válido: ' + e.message, 'error'); }
  };
  $('#mxDown').onclick = () => download('compat-matrix.json', mx.value, 'application/json');
  $('#mxReset').onclick = async () => {
    await store.del('settings', 'matrix');
    state.matrix = await fetch('data/compat-matrix.json', { cache: 'reload' }).then((r) => r.json());
    state.results = { preflight: null, health: null };
    toast('Usando la matriz del repositorio'); emit(); render(el);
  };
  $('#bkExp').onclick = async () => download(`fusion-toolkit-datos-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(await store.exportAll(), null, 2), 'application/json');
  $('#bkImp').onclick = () => $('#bkIn').click();
  $('#bkIn').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { await store.importAll(JSON.parse(await f.text())); toast('Datos importados. Recargando…'); setTimeout(() => location.reload(), 800); }
    catch (err) { toast('Fichero no válido: ' + err.message, 'error'); }
  };
  $('#wipe').onclick = async () => {
    if (!await modal({ title: 'Borrar todos los datos locales', body: '<p>Se eliminarán clientes, historial, firmas propias y ajustes de este navegador. Exporta antes una copia si la necesitas.</p>', primary: 'Borrar todo', danger: true })) return;
    indexedDB.deleteDatabase('fusion-toolkit');
    toast('Datos borrados. Recargando…'); setTimeout(() => location.reload(), 800);
  };
}
