// Documento de entrega (as-built) o de diseño en HTML (imprimible a PDF).
import { state } from '../state.js';
import { html, icon, $, $$, download, toast } from '../ui/dom.js';
import { store } from '../core/store.js';
import { spec } from '../core/matrix.js';
import { htmlDoc } from '../core/htmldoc.js';
import { parts, buildDoc } from '../modules/asbuilt.js';
import { compute } from '../modules/netplan.js';
import { evaluate } from '../modules/survey.js';
import { size } from '../modules/sizing.js';

let o = null;
let data = null;
let saveT = null;
const key = () => 'asbuilt:' + (state.clientId || 'none');
const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { store.put('settings', { id: key(), value: o }); store.put('settings', { id: 'asbuilt:author', value: o.author }); }, 400); };

async function load() {
  const mine = (x) => !state.clientId || x.clientId === state.clientId || !x.clientId;
  const plans = (await store.all('plans').catch(() => [])).filter(mine).sort((a, b) => b.updated - a.updated);
  const surveys = (await store.all('surveys').catch(() => [])).filter(mine).sort((a, b) => b.updated - a.updated);
  const sz = (await store.get('settings', 'sizing:' + (state.clientId || 'none')).catch(() => null))?.value;
  return { plans, surveys, sizingInput: sz || null };
}

function sources() {
  const plan = data.plans.find((p) => p.id === o.plan);
  const sv = data.surveys.find((s) => s.id === o.survey);
  let sizing = null;
  if (o.useSizing && data.sizingInput) { try { sizing = size(data.sizingInput, state.matrix); } catch { sizing = null; } }
  return {
    m: state.model || null,
    health: state.results.health || null,
    preflight: state.results.preflight || null,
    net: plan ? compute(plan, spec(state.matrix, plan.version, 'hci').network) : null,
    survey: sv ? { answers: sv.answers, ev: evaluate(sv, state.matrix) } : null,
    sizing,
  };
}

export async function render(el) {
  data = await load();
  const saved = (await store.get('settings', key()).catch(() => null))?.value;
  const author = (await store.get('settings', 'asbuilt:author').catch(() => null))?.value || '';
  o = { kind: state.model ? 'asbuilt' : 'design', client: '', author, docVersion: '1.0', changes: '', notes: '', plan: data.plans[0]?.id || '', survey: data.surveys[0]?.id || '', useSizing: !!data.sizingInput, exclude: [], ...(saved || {}) };
  if (!state.model && o.kind === 'asbuilt') o.kind = 'design';
  if (o.plan && !data.plans.some((p) => p.id === o.plan)) o.plan = '';
  if (o.survey && !data.surveys.some((s) => s.id === o.survey)) o.survey = '';
  draw(el);
}

function draw(el) {
  const src = sources();
  const P = parts(src);
  const m = state.model;
  el.innerHTML = html`
    <div class="page-header">
      <div class="breadcrumb">Analizar${m ? ` · ${m.manifest.client || 'Cliente'}` : ''}</div>
      <h1 class="h-productive-05">Documento as-built</h1>
      <p>Genera el documento de entrega en HTML con el inventario y el estado del clúster del bundle cargado, el plan de red, el cuestionario de sitio y el sizing. Sin bundle, genera el documento de diseño. Es un único fichero que se abre en cualquier navegador y se imprime a PDF en A4 con cabecera, pie y número de página. Se crea en tu navegador; ningún dato sale del equipo.</p>
      <div class="actions"><button class="btn" id="gen">Descargar HTML ${icon('download')}</button><button class="btn secondary" id="view">Ver en otra pestaña ${icon('doc')}</button></div>
    </div>
    ${!m ? html`<div class="notification info">${icon('info')}<div>No hay ningún bundle cargado: el documento será de <b>diseño</b> (cuestionario, plan de red y sizing). <a href="#/load">Carga un bundle</a> para el as-built.</div></div>` : ''}
    ${m && !state.results.health ? html`<div class="notification warning">${icon('warn')}<div>No se ha ejecutado el health check: el documento no tendrá la sección de estado en la entrega. <a href="#/health">Ejecútalo</a> antes de generar.</div></div>` : ''}
    <div class="grid cols-2">
      <div class="tile"><div class="h-productive-02" style="margin-bottom:12px">Documento</div>
        <div class="form-row" style="align-items:flex-start">
          <div class="field" style="flex:1 1 200px"><label for="a_kind">Tipo</label><select class="input" id="a_kind" data-k="kind" data-redraw><option value="asbuilt" ${o.kind === 'asbuilt' ? 'selected' : ''} ${m ? '' : 'disabled'}>As-built (entrega)</option><option value="design" ${o.kind === 'design' ? 'selected' : ''}>Diseño (antes de instalar)</option></select></div>
          <div class="field" style="flex:1 1 200px"><label for="a_client">Cliente</label><input class="input" id="a_client" data-k="client" value="${o.client}" placeholder="${m?.manifest?.client || src.survey?.answers?.client || 'Cliente'}"></div></div>
        <div class="form-row" style="align-items:flex-start">
          <div class="field" style="flex:1 1 200px"><label for="a_author">Autor</label><input class="input" id="a_author" data-k="author" value="${o.author}" placeholder="Nombre y empresa"></div>
          <div class="field" style="flex:0 1 120px"><label for="a_ver">Versión</label><input class="input" id="a_ver" data-k="docVersion" value="${o.docVersion}"></div></div>
        <div class="form-row"><div class="field" style="flex:1 1 100%"><label for="a_chg">Cambios de esta versión</label><input class="input" id="a_chg" data-k="changes" value="${o.changes}" placeholder="${o.kind === 'asbuilt' ? 'Entrega tras la instalación' : 'Diseño inicial'}"></div></div>
      </div>
      <div class="tile"><div class="h-productive-02" style="margin-bottom:12px">Fuentes</div>
        <div class="field"><span class="label-01">Bundle</span><div style="min-height:32px;display:flex;align-items:center">${m ? html`<span>${m.manifest.client || 'Cliente'} · OCP ${m.ocp?.version || 'n/d'} · ${m.nodes.length} nodos · health check ${state.results.health ? 'ejecutado' : 'no ejecutado'}</span>` : html`<span class="muted">Ninguno</span>`}</div></div>
        <div class="form-row" style="align-items:flex-start">
          <div class="field" style="flex:1 1 200px"><label for="a_plan">Plan de red</label><select class="input" id="a_plan" data-k="plan" data-redraw><option value="">— ninguno —</option>${data.plans.map((p) => html`<option value="${p.id}" ${o.plan === p.id ? 'selected' : ''}>${p.name}</option>`)}</select></div>
          <div class="field" style="flex:1 1 200px"><label for="a_sv">Cuestionario de sitio</label><select class="input" id="a_sv" data-k="survey" data-redraw><option value="">— ninguno —</option>${data.surveys.map((s) => html`<option value="${s.id}" ${o.survey === s.id ? 'selected' : ''}>${s.name}</option>`)}</select></div></div>
        <label class="checkbox"><input type="checkbox" id="a_sz" data-k="useSizing" data-redraw ${o.useSizing ? 'checked' : ''} ${data.sizingInput ? '' : 'disabled'}> Incluir el sizing guardado${data.sizingInput ? ` (${data.sizingInput.version} ${String(data.sizingInput.deployment).toUpperCase()})` : ' (no hay ninguno)'}</label>
      </div>
    </div>
    <div class="grid cols-2" style="margin-top:16px">
      <div class="tile"><div class="h-productive-02" style="margin-bottom:12px">Secciones</div>
        ${P.map((p) => html`<label class="checkbox" style="display:flex;padding:4px 0"><input type="checkbox" data-part="${p.id}" ${p.available ? '' : 'disabled'} ${p.available && !o.exclude.includes(p.id) ? 'checked' : ''}> <span>${p.label}${p.available ? '' : html` <span class="helper" style="display:inline">· sin datos</span>`}</span></label>`)}
      </div>
      <div class="tile"><div class="h-productive-02" style="margin-bottom:12px">Observaciones y pendientes</div>
        <textarea class="input" id="a_notes" data-k="notes" rows="9" placeholder="Una por línea: acciones pendientes del cliente, decisiones, desviaciones respecto al diseño…">${o.notes}</textarea>
      </div>
    </div>`;

  el.oninput = (e) => {
    const t = e.target;
    if (t.dataset.part) { o.exclude = $$('[data-part]').filter((c) => !c.disabled && !c.checked).map((c) => c.dataset.part); return save(); }
    if (!t.dataset.k) return;
    o[t.dataset.k] = t.type === 'checkbox' ? t.checked : t.value;
    save();
    if (t.hasAttribute('data-redraw')) draw(el);
  };
  const make = () => {
    const s = sources();
    const include = new Set(parts(s).filter((p) => p.available && !o.exclude.includes(p.id)).map((p) => p.id));
    const kind = o.kind === 'asbuilt' && s.m ? 'asbuilt' : 'design';
    const client = (o.client || s.m?.manifest?.client || s.survey?.answers?.client || 'cliente').replace(/[^\w-]+/g, '_');
    return { name: `${kind === 'asbuilt' ? 'as-built' : 'diseno'}-fusion-${client}-${new Date().toISOString().slice(0, 10)}.html`, html: htmlDoc(buildDoc(s, { ...o, include, kind })) };
  };
  $('#gen').onclick = () => { const d = make(); download(d.name, d.html, 'text/html'); toast('Documento generado'); };
  $('#view').onclick = () => { const d = make(); const u = URL.createObjectURL(new Blob([d.html], { type: 'text/html' })); window.open(u, '_blank'); setTimeout(() => URL.revokeObjectURL(u), 60000); };
}
