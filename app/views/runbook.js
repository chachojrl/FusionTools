// Generador de runbook, YAML de instalación y asistente air-gapped.
import { state } from '../state.js';
import { html, icon, $, $$, download, toast } from '../ui/dom.js';
import { bindSteps } from '../ui/steps.js';
import { store } from '../core/store.js';
import { versions as mxVersions, SERVICE_LABELS } from '../core/matrix.js';
import { defaults, fromSurvey, isAir, installYaml, iscYaml, installConfigFragment, phases, warnings, markdown, noProxy } from '../modules/runbook.js';

let inp = null;
let tab = 'rb';
let saveT = null;
const key = () => 'runbook:' + (state.clientId || 'none');
const save = () => { clearTimeout(saveT); saveT = setTimeout(() => store.put('settings', { id: key(), value: inp }), 400); };
const base = () => `fusion-${inp.version || ''}-${inp.deployment}-${(inp.cluster || 'cluster').replace(/\W/g, '_')}`;

export async function render(el) {
  const saved = await store.get('settings', key()).catch(() => null);
  inp = { ...defaults(state.settings.target), ...(saved?.value || {}) };
  if (!saved) Object.assign(inp, { deployment: state.settings.deployment || 'sds', services: [...(state.settings.services || [])] });
  const surveys = (await store.all('surveys').catch(() => [])).filter((s) => !state.clientId || s.clientId === state.clientId || !s.clientId).sort((a, b) => b.updated - a.updated);
  el.innerHTML = html`
    <div class="page-header">
      <div class="breadcrumb">Planificar</div>
      <h1 class="h-productive-05">Runbook e instalación</h1>
      <p>Pasos de instalación en orden con sus comandos, el YAML del operador de Fusion (SDS) y el asistente air-gapped con oc-mirror v2. Lo que depende de la versión (canal, catálogo, paquetes por servicio) se consulta en el clúster con el comando que se indica: no se supone.</p>
      ${surveys.length ? html`<div class="actions"><select class="input" id="sv" style="width:auto;min-width:260px" aria-label="Cuestionario">${surveys.map((s) => html`<option value="${s.id}">${s.name}</option>`)}</select><button class="btn secondary" id="fromSv">Rellenar desde el cuestionario ${icon('report')}</button></div>` : ''}
    </div>
    <div id="form"></div><div class="section" id="out"></div>`;
  $('#fromSv') && ($('#fromSv').onclick = () => {
    const s = surveys.find((x) => x.id === $('#sv').value);
    Object.assign(inp, fromSurvey(s.answers)); save(); drawForm(); drawOut(); toast('Datos del cuestionario aplicados');
  });
  drawForm();
  drawOut();
  bindSteps($('#out'));
}

const F = (k, label, o = {}) => html`<div class="field" style="flex:${o.flex || '1 1 200px'}"><label for="r_${k}">${label}</label>
  ${o.select ? html`<select class="input" id="r_${k}" data-k="${k}" ${o.redraw ? 'data-redraw' : ''}>${o.select.map(([v, l]) => html`<option value="${v}" ${String(inp[k]) === String(v) ? 'selected' : ''}>${l}</option>`)}</select>`
    : o.area ? html`<textarea class="input" id="r_${k}" data-k="${k}" rows="3" placeholder="${o.ph || ''}" spellcheck="false">${inp[k] || ''}</textarea>`
    : html`<input class="input" id="r_${k}" data-k="${k}" value="${inp[k] ?? ''}" placeholder="${o.ph || ''}" spellcheck="false" autocomplete="off">`}
  ${o.help ? html`<div class="helper">${o.help}</div>` : ''}</div>`;
const C = (k, label, redraw = true) => html`<label class="checkbox"><input type="checkbox" id="r_${k}" data-k="${k}" ${redraw ? 'data-redraw' : ''} ${inp[k] ? 'checked' : ''}> ${label}</label>`;

function drawForm() {
  const sds = inp.deployment === 'sds', air = isAir(inp);
  $('#form').innerHTML = html`
    <div class="grid cols-2">
      <div class="tile"><div class="h-productive-02" style="margin-bottom:12px">Despliegue</div>
        <div class="form-row" style="align-items:flex-start">${F('deployment', 'Tipo', { select: [['sds', 'Fusion SDS'], ['hci', 'Fusion HCI']], redraw: true })}${F('version', 'Versión de Fusion', { select: mxVersions(state.matrix).map((v) => [v, v]), flex: '0 1 130px' })}${F('ocpVersion', 'OpenShift', { ph: '4.16', flex: '0 1 110px' })}</div>
        <div class="field"><span class="label-01">Servicios</span><div style="display:flex;gap:16px;flex-wrap:wrap;min-height:40px;align-items:center">${Object.entries(SERVICE_LABELS).map(([s, l]) => html`<label class="checkbox"><input type="checkbox" class="svc" value="${s}" ${inp.services.includes(s) ? 'checked' : ''}> ${l.split(' (')[0]}</label>`)}</div></div>
        <div class="form-row" style="align-items:flex-start">${F('cluster', 'Clúster', { ph: 'fusion' })}${F('domain', 'Dominio base', { ph: 'cliente.com' })}</div>
        <div class="form-row" style="align-items:flex-start">${F('client', 'Cliente', { ph: 'para la cabecera del runbook' })}${F('author', 'Autor')}</div>
        ${sds ? html`<div style="margin-top:8px">${C('ocpNew', 'OpenShift se instala nuevo (genera el fragmento de install-config.yaml)')}</div>` : ''}
      </div>
      <div class="tile"><div class="h-productive-02" style="margin-bottom:12px">Conectividad</div>
        <div class="form-row" style="align-items:flex-start">${F('internet', 'Salida a internet', { select: [['direct', 'Directa'], ['proxy', 'Proxy'], ['airgap', 'Air-gapped (registry espejo)']], redraw: true })}
          ${inp.internet === 'proxy' ? F('proxy', 'URL del proxy', { ph: 'http://proxy.cliente.com:8080' }) : ''}
          ${air ? F('registry', 'Registry espejo (host:puerto)', { ph: 'registry.cliente.com:5000' }) : ''}</div>
        ${inp.internet === 'proxy' ? html`<div class="form-row" style="align-items:flex-start">${F('noProxy', 'noProxy adicional', { ph: '10.0.0.0/8, .cliente.com', help: `Resultado: ${noProxy(inp)}`, flex: '1 1 100%' })}</div>` : ''}
        ${air ? html`<div class="form-row" style="align-items:flex-start">${F('regUser', 'Usuario del registry', { flex: '0 1 200px' })}${F('mirrorMode', 'Modo de réplica', { select: [['m2d', 'A disco (transferencia física)'], ['m2m', 'Directo al registry']], redraw: true })}${F('workdir', 'Directorio de trabajo', { flex: '0 1 200px' })}</div>` : ''}
        <div style="margin-top:8px">${C('hasCA', 'Hay una CA corporativa que debe ser de confianza (proxy con inspección TLS, S3 o registry internos)')}</div>
      </div>
      ${sds || air ? html`<div class="tile"><div class="h-productive-02" style="margin-bottom:12px">Catálogo y suscripción</div>
        <div class="form-row" style="align-items:flex-start">${F('catalogImage', 'Imagen del catálogo', { help: 'Compruébala en la guía de instalación de la versión.', flex: '1 1 100%' })}</div>
        ${sds ? html`<div class="form-row" style="align-items:flex-start">${F('catalogName', 'Nombre del CatalogSource')}${F('channel', 'Canal de la suscripción', { ph: 'consúltalo en el clúster', help: 'Primer paso de "Instalar el operador".' })}${F('approval', 'Aprobación', { select: [['Manual', 'Manual'], ['Automatic', 'Automática']], flex: '0 1 180px' })}</div>` : ''}
      </div>` : ''}
      ${air ? html`<div class="tile"><div class="h-productive-02" style="margin-bottom:12px">Contenido a replicar</div>
        <div class="form-row" style="align-items:flex-start">${F('ibmPackages', 'Paquetes del catálogo de IBM', { area: true, help: 'isf-operator más los que la guía air-gapped indique para cada servicio.' })}${F('rhPackages', 'Paquetes del catálogo de Red Hat', { area: true, ph: 'opcional' })}</div>
        <div class="form-row" style="align-items:flex-start">${F('extraImages', 'Imágenes adicionales', { area: true, ph: 'una por línea', flex: '1 1 100%' })}</div>
        <div style="margin:4px 0 8px">${C('mirrorOcp', 'Replicar también OpenShift (instalación o actualización)')}</div>
        ${inp.mirrorOcp ? html`<div class="form-row" style="align-items:flex-start">${F('ocpMin', 'Versión mínima', { ph: '4.16.20', help: 'Versión completa 4.X.Z' })}${F('ocpMax', 'Versión máxima', { ph: 'igual a la mínima', help: 'Versión completa 4.X.Z' })}</div>` : ''}
      </div>` : ''}
    </div>`;
  $('#form').oninput = (e) => {
    const t = e.target;
    if (t.classList.contains('svc')) inp.services = $$('.svc').filter((c) => c.checked).map((c) => c.value);
    else if (t.dataset.k) inp[t.dataset.k] = t.type === 'checkbox' ? t.checked : t.value.trim();
    else return;
    save();
    if (t.hasAttribute('data-redraw')) drawForm();
    else if (t.dataset.k === 'noProxy') { const h = t.parentElement.querySelector('.helper'); if (h) h.textContent = `Resultado: ${noProxy(inp)}`; }
    drawOut();
  };
}

const code = (txt, max = 560) => html`<div class="cmd"><pre style="max-height:${max}px;overflow:auto">${txt}</pre><button class="cmd-copy" type="button" title="Copiar" aria-label="Copiar">${icon('copy', 14)}</button></div>`;

function drawOut() {
  const sds = inp.deployment === 'sds', air = isAir(inp);
  const P = phases(inp);
  const steps = P.flatMap((p) => p.steps);
  const done = steps.filter((s) => inp.checks[s.id]).length;
  const T = [['rb', 'Runbook', html`<span class="tag sm gray">${done}/${steps.length}</span>`], ...(sds ? [['yaml', 'YAML del operador', '']] : []), ...(air ? [['air', 'Air-gapped', '']] : []),
    ...(sds && (inp.ocpNew) ? [['ic', 'install-config', '']] : [])];
  if (!T.some((t) => t[0] === tab)) tab = 'rb';
  const w = warnings(inp, state.matrix);
  $('#out').innerHTML = html`
    <div style="display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap;margin-bottom:8px">
      <h2 style="margin:0">Resultado</h2>
      <div class="btn-set">
        <button class="btn sm" id="md">Runbook (.md) ${icon('download')}</button>
        ${sds ? html`<button class="btn secondary sm" id="dy">fusion-install.yaml ${icon('download')}</button>` : ''}
        ${air ? html`<button class="btn secondary sm" id="di">imageset-config.yaml ${icon('download')}</button>` : ''}
      </div>
    </div>
    ${w.map((x) => html`<div class="notification warning">${icon('warn')}<div>${x}</div></div>`)}
    <div class="tabs" role="tablist">${T.map(([k, l, b]) => html`<button role="tab" data-t="${k}" class="${tab === k ? 'active' : ''}" aria-selected="${tab === k}">${l} ${b}</button>`)}</div>
    <div>${body(P)}</div>`;
  $$('#out .tabs button').forEach((b) => b.onclick = () => { tab = b.dataset.t; drawOut(); });
  $('#md').onclick = () => download(`runbook-${base()}.md`, markdown(inp, inp.checks, state.matrix), 'text/markdown');
  $('#dy') && ($('#dy').onclick = () => download('fusion-install.yaml', installYaml(inp), 'application/yaml'));
  $('#di') && ($('#di').onclick = () => download('imageset-config.yaml', iscYaml(inp), 'application/yaml'));
  $$('[data-chk]').forEach((c) => c.onchange = () => { inp.checks[c.dataset.chk] = c.checked; save(); drawOut(); });
}

function body(P) {
  if (tab === 'yaml') return html`<p class="helper" style="margin-bottom:12px;max-width:90ch">Namespace, ${isAir(inp) ? '' : 'CatalogSource, '}OperatorGroup y Subscription del operador de Fusion. Aplícalo con <span class="mono">oc apply -f fusion-install.yaml</span> después de preparar el pull secret.</p>${code(installYaml(inp))}`;
  if (tab === 'air') return html`
    <p class="helper" style="margin-bottom:12px;max-width:90ch">ImageSetConfiguration para <b>oc-mirror v2</b>. Los pasos y comandos están en el runbook (fase "Air-gapped"). IBM documenta también un procedimiento con el plugin <span class="mono">oc ibm-pak</span>: sigue el que indique la guía de la versión que instalas.</p>
    ${code(iscYaml(inp))}
    <div class="h-productive-01" style="margin:16px 0 4px">Comprobar que una imagen está en el registry espejo</div>
    ${code(`skopeo inspect --no-tags docker://${inp.registry || '<REGISTRY>:<PUERTO>'}/cpopen/ibm-operator-catalog:latest | jq '.Digest'\noc get catalogsource -n openshift-marketplace -o wide\noc get packagemanifest -n openshift-marketplace | grep -i isf`, 200)}`;
  if (tab === 'ic') return html`<p class="helper" style="margin-bottom:12px;max-width:90ch">Añade estas secciones al install-config.yaml de la instalación de OpenShift. El resto del fichero depende de la plataforma.</p>${code(installConfigFragment(inp))}`;
  return P.map((p) => html`<div class="h-productive-02" style="margin:24px 0 8px">${p.title}</div>
    ${p.steps.map((s) => html`<div class="tile" style="margin-bottom:8px;padding:12px 16px">
      <label class="checkbox" style="align-items:flex-start;gap:10px"><input type="checkbox" data-chk="${s.id}" ${inp.checks[s.id] ? 'checked' : ''} style="margin-top:3px">
        <span>${s.kind === 'fix' ? html`<span class="tag sm red">${icon('warn', 12)} modifica el clúster</span> ` : s.kind === 'write' ? html`<span class="tag sm yellow">escribe en disco o registry</span> ` : s.kind === 'host' ? html`<span class="tag sm yellow">modifica el bastión</span> ` : ''}<b style="font-weight:600">${s.title}</b>${s.note ? html`<div class="helper" style="margin-top:2px">${s.note}</div>` : ''}</span></label>
      ${s.cmds.length ? html`<div style="margin-top:8px">${code(s.cmds.join('\n'), 300)}</div>` : ''}</div>`)}`);
}
