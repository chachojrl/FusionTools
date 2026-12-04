// Calculadora de sizing sin bundle.
import { state, saveSettings, emit } from '../state.js';
import { html, icon, $, $$, download, toast } from '../ui/dom.js';
import { store } from '../core/store.js';
import { xlsx } from '../core/xlsx.js';
import { versions as mxVersions, spec, SERVICE_LABELS } from '../core/matrix.js';
import { SCHEMES, defaults, size, toRacks, sheets } from '../modules/sizing.js';
import { newPlan, generateNodes } from '../modules/netplan.js';

let inp = null;
let saveT = null;
const key = () => 'sizing:' + (state.clientId || 'none');
const SVC = ['gdp', 'df', 'br', 'dr', 'dcs', 'cas'];
const fmt = (x) => (x == null ? 'sin datos' : Number(x).toLocaleString('es-ES', { maximumFractionDigits: 1 }));

function save() { clearTimeout(saveT); saveT = setTimeout(() => store.put('settings', { id: key(), value: inp }), 400); }

export async function render(el) {
  const saved = await store.get('settings', key()).catch(() => null);
  const vs = mxVersions(state.matrix);
  inp = saved?.value && vs.includes(saved.value.version) ? { ...defaults(state.matrix, saved.value.version, saved.value.deployment), ...saved.value } : defaults(state.matrix, state.settings.target || vs[0], state.settings.deployment || 'sds');
  el.innerHTML = html`
    <div class="page-header">
      <div class="breadcrumb">Planificar</div>
      <h1 class="h-productive-05">Calculadora de sizing</h1>
      <p>Cuántos nodos, discos, vCPU y memoria hacen falta para una capacidad y unos servicios dados, con los requisitos de la matriz de compatibilidad. No necesita bundle: sirve para la preventa y el diseño. Lo que la matriz no documenta se marca como "sin datos" y no se estima.</p>
    </div>
    <div id="form"></div><div class="section" id="out"></div>`;
  drawForm();
  drawOut();
}

const N = (k, label, o = {}) => html`<div class="field" style="flex:${o.flex || '1 1 140px'}"><label for="s_${k}">${label}</label>
  <input class="input" id="s_${k}" data-k="${k}" type="number" step="${o.step || 'any'}" min="${o.min ?? 0}" ${o.max ? `max="${o.max}"` : ''} value="${inp[k]}">${o.help ? html`<div class="helper">${o.help}</div>` : ''}</div>`;

function drawForm() {
  const vs = mxVersions(state.matrix);
  const hci = inp.deployment === 'hci';
  const hw = spec(state.matrix, inp.version, 'hci').hardware || {};
  const has = (s) => inp.services.includes(s);
  $('#form').innerHTML = html`
    <div class="grid cols-2">
      <div class="tile"><div class="h-productive-02" style="margin-bottom:12px">Despliegue</div>
        <div class="form-row">
          <div class="field" style="flex:0 1 140px"><label for="s_version">Versión</label><select class="input" id="s_version" data-k="version" data-redraw>${vs.map((v) => html`<option ${v === inp.version ? 'selected' : ''}>${v}</option>`)}</select></div>
          <div class="field" style="flex:1 1 200px"><label for="s_dep">Tipo</label><select class="input" id="s_dep" data-k="deployment" data-redraw><option value="sds" ${!hci ? 'selected' : ''}>Fusion SDS (software)</option><option value="hci" ${hci ? 'selected' : ''}>Fusion HCI (appliance)</option></select></div>
          ${has('br') ? html`<div class="field" style="flex:0 1 140px"><label for="s_br">Backup &amp; Restore</label><select class="input" id="s_br" data-k="brRole"><option value="hub" ${inp.brRole !== 'spoke' ? 'selected' : ''}>Hub</option><option value="spoke" ${inp.brRole === 'spoke' ? 'selected' : ''}>Spoke</option></select></div>` : ''}
        </div>
        <div class="field"><span class="label-01">Servicios</span>
          <div style="display:flex;gap:16px;flex-wrap:wrap;min-height:40px;align-items:center">${SVC.map((s) => html`<label class="checkbox"><input type="checkbox" class="svc" value="${s}" ${has(s) ? 'checked' : ''}> ${SERVICE_LABELS[s].split(' (')[0]}</label>`)}</div></div>
        ${!hci ? html`<div style="display:flex;gap:20px;flex-wrap:wrap;margin-top:8px">
          <label class="checkbox"><input type="checkbox" data-k="compact" ${inp.compact ? 'checked' : ''}> Control plane en los mismos nodos (compacto)</label>
          <label class="checkbox"><input type="checkbox" data-k="power" ${inp.power ? 'checked' : ''}> IBM Power</label></div>` : ''}
      </div>
      <div class="tile"><div class="h-productive-02" style="margin-bottom:12px">Capacidad</div>
        ${has('df') || has('gdp') ? html`
          <div class="form-row">
            ${has('df') ? N('usableDf', 'Útil Data Foundation (TiB)', { help: 'Réplica 3' }) : ''}
            ${has('gdp') ? html`${N('usableGdp', 'Útil Global Data Platform (TiB)')}
              <div class="field" style="flex:1 1 180px"><label for="s_sch">Protección de GDP</label><select class="input" id="s_sch" data-k="gdpScheme">${Object.entries(SCHEMES).map(([k, s]) => html`<option value="${k}" ${inp.gdpScheme === k ? 'selected' : ''}>${s.label} · ${Math.round(s.eff * 100)} %</option>`)}</select></div>` : ''}
          </div>
          <div class="form-row">${N('growthPct', 'Crecimiento (%)')}${N('fill', 'Llenado objetivo (%)', { min: 30, max: 95 })}
            ${hci && hw.nvme_sizes_tb ? html`<div class="field" style="flex:1 1 140px"><label for="s_disk">NVMe (TB)</label><select class="input" id="s_disk" data-k="diskTB">${hw.nvme_sizes_tb.map((t) => html`<option value="${t}" ${+inp.diskTB === t ? 'selected' : ''}>${t}</option>`)}</select></div>` : N('diskTB', 'Tamaño de disco (TB)')}
            ${N('disksPerNode', hci ? 'NVMe por servidor' : 'Discos por nodo', { min: 1, step: 1, help: hci && hw.nvme_per_server ? `${hw.nvme_per_server[0]}–${hw.nvme_per_server[1]} en HCI ${inp.version}` : '' })}</div>`
        : html`<p class="muted">Sin servicios de almacenamiento (Data Foundation o Global Data Platform) seleccionados.</p>`}
      </div>
      <div class="tile"><div class="h-productive-02" style="margin-bottom:12px">${hci ? 'Servidores' : 'Nodos worker'}</div>
        <div class="form-row">${N('nodeCpu', 'vCPU por nodo', { step: 1 })}${N('nodeMem', 'Memoria por nodo (GiB)', { step: 1 })}${hci ? N('gpuNodes', 'Nodos GPU', { step: 1 }) : ''}</div>
        <div class="form-row">${N('sysCpu', 'Reserva de sistema (vCPU)', { help: 'kubelet y SO, por nodo' })}${N('sysMem', 'Reserva de sistema (GiB)')}${N('util', 'Uso objetivo (%)', { min: 30, max: 95 })}</div>
        <label class="checkbox"><input type="checkbox" data-k="nPlus1" ${inp.nPlus1 ? 'checked' : ''}> Un nodo de margen por fallo (N+1)</label>
      </div>
      <div class="tile"><div class="h-productive-02" style="margin-bottom:12px">Cargas del cliente</div>
        <div class="form-row">${N('appCpu', 'vCPU (requests)')}${N('appMem', 'Memoria (GiB)')}</div>
        <p class="helper">Aplicaciones o máquinas virtuales que correrán en el mismo clúster. Déjalo a 0 para dimensionar solo la plataforma.</p>
      </div>
    </div>`;

  const f = $('#form');
  f.oninput = (e) => {
    const t = e.target;
    if (t.classList.contains('svc')) inp.services = $$('.svc').filter((c) => c.checked).map((c) => c.value);
    else if (t.dataset.k) inp[t.dataset.k] = t.type === 'checkbox' ? t.checked : t.type === 'number' || t.dataset.k === 'diskTB' ? +t.value : t.value;
    else return;
    if (t.dataset.k === 'deployment' || t.dataset.k === 'version') {
      const d = defaults(state.matrix, inp.version, inp.deployment);
      if (t.dataset.k === 'deployment') Object.assign(inp, { diskTB: d.diskTB, disksPerNode: d.disksPerNode, gdpScheme: d.gdpScheme, compact: false, power: false });
    }
    save();
    if (t.hasAttribute('data-redraw') || t.classList.contains('svc')) drawForm();
    drawOut();
  };
}

function drawOut() {
  const r = size(inp, state.matrix);
  const S = r.sum, hci = inp.deployment === 'hci';
  const incomplete = r.missing.length > 0;
  $('#out').innerHTML = html`
    <div style="display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap;margin-bottom:16px">
      <h2 style="margin:0">Resultado</h2>
      <div class="btn-set">
        <button class="btn sm" id="xls">Excel (.xlsx) ${icon('download')}</button>
        <button class="btn secondary sm" id="pf" title="Usa versión, tipo, servicios y OSD en el preflight">Usar en el preflight ${icon('checklist')}</button>
        ${hci ? html`<button class="btn secondary sm" id="np">Crear plan de red HCI ${icon('network')}</button>` : ''}
      </div>
    </div>
    ${r.warnings.map((w) => html`<div class="notification warning">${icon('warn')}<div>${w}</div></div>`)}
    ${incomplete ? html`<div class="notification warning">${icon('warn')}<div><b>CPU/RAM incompletos.</b> La matriz no documenta: ${r.missing.join(', ')}. El total de vCPU y memoria no los incluye.</div></div>` : ''}
    <div class="grid cols-3">
      <div class="tile"><div class="label-01">${hci ? 'Servidores' : 'Nodos'}</div>
        <div class="h-productive-05" style="margin:8px 0">${S.servers}</div>
        <div class="helper">${S.workers} ${hci ? 'compute-storage (incluye 3 de control)' : inp.compact ? 'nodos (control + worker)' : 'workers'}${S.controlNodes ? ` + ${S.controlNodes} de control` : ''}${S.gpu ? ` + ${S.gpu} GPU` : ''}${S.racks ? ` · ${S.racks} rack(s)` : ''}</div>
        <div class="helper" style="margin-top:4px">Lo determina: <b>${S.driver.join(', ')}</b></div></div>
      <div class="tile"><div class="label-01">CPU y memoria (requests)</div>
        <div class="h-productive-04" style="margin:8px 0">${fmt(S.cpu)} vCPU · ${fmt(S.mem)} GiB</div>
        <div class="helper">Uso resultante: CPU ${S.cpuUse ?? '—'} % · memoria ${S.memUse ?? '—'} %</div>
        <div class="helper">Útil por nodo tras reservas: ${fmt(S.effCpu)} vCPU / ${fmt(S.effMem)} GiB</div></div>
      <div class="tile"><div class="label-01">Almacenamiento</div>
        ${r.pools.length ? html`<div class="h-productive-04" style="margin:8px 0">${fmt(S.usableTiB)} TiB útiles</div>
          <div class="helper">${S.disks} discos de ${inp.diskTB} TB · ${fmt(S.rawTiB)} TiB brutos</div>
          <div class="helper">${S.storageNodes} nodos de almacenamiento · ${fmt(S.disksPerNodeReal)} discos/nodo de media</div>` : html`<div class="helper" style="margin-top:8px">Sin almacenamiento local en este cálculo.</div>`}</div>
    </div>

    <div class="h-productive-02" style="margin:24px 0 8px">Qué determina el número de nodos</div>
    <div class="table-wrap"><table class="dt compact"><thead><tr><th>Restricción</th><th class="num">Nodos</th><th>Cálculo</th></tr></thead><tbody>
      <tr><td>Almacenamiento</td><td class="num">${S.storageNodes}</td><td>${r.pools.length ? `${S.disks} discos / ${inp.disksPerNode} por nodo, mínimo ${Math.max(...r.pools.map((p) => p.min))} por el esquema de protección` : '—'}</td></tr>
      <tr><td>CPU</td><td class="num">${S.cpuNodes + (inp.nPlus1 ? 1 : 0)}</td><td>${fmt(S.cpu)} vCPU / (${fmt(S.effCpu)} útiles × ${inp.util} %)${inp.nPlus1 ? ' + 1' : ''}</td></tr>
      <tr><td>Memoria</td><td class="num">${S.memNodes + (inp.nPlus1 ? 1 : 0)}</td><td>${fmt(S.mem)} GiB / (${fmt(S.effMem)} útiles × ${inp.util} %)${inp.nPlus1 ? ' + 1' : ''}</td></tr>
      <tr><td>Mínimo de la plataforma</td><td class="num">${S.minNodes}</td><td>${hci ? 'mínimo de nodos de HCI' : inp.compact ? 'clúster compacto de 3 nodos' : 'workers mínimos de OpenShift'}</td></tr>
    </tbody></table></div>

    ${r.pools.length ? html`<div class="h-productive-02" style="margin:24px 0 8px">Capacidad</div>
      <div class="table-wrap"><table class="dt compact"><thead><tr><th>Servicio</th><th>Protección</th><th class="num">Útil pedida</th><th class="num">Con crecimiento</th><th class="num">Bruta necesaria</th><th class="num">Discos</th><th class="num">Útil real</th><th class="num">Mín. nodos</th></tr></thead>
        <tbody>${r.pools.map((p) => html`<tr><td>${p.label}</td><td>${SCHEMES[p.scheme].label} (${p.effPct} %)</td><td class="num">${fmt(p.usable)} TiB</td><td class="num">${fmt(p.target)} TiB</td><td class="num">${fmt(p.raw)} TiB</td><td class="num">${p.disks}</td><td class="num">${fmt(p.usableReal)} TiB</td><td class="num">${p.min}</td></tr>`)}</tbody></table></div>` : ''}

    <div class="h-productive-02" style="margin:24px 0 8px">CPU y memoria por componente</div>
    <div class="table-wrap"><table class="dt compact"><thead><tr><th>Componente</th><th class="num">vCPU</th><th class="num">GiB</th><th>Nota</th></tr></thead>
      <tbody>${r.rows.map((x) => html`<tr><td>${x.item}</td><td class="num">${fmt(x.cpu)}</td><td class="num">${fmt(x.mem)}</td><td class="helper">${x.note || ''}</td></tr>`)}
        ${r.missing.map((m) => html`<tr><td>${m}</td><td class="num muted">sin datos</td><td class="num muted">sin datos</td><td class="helper">No documentado en la matriz para esta versión</td></tr>`)}
        <tr><th>Total</th><th class="num">${fmt(S.cpu)}</th><th class="num">${fmt(S.mem)}</th><th></th></tr></tbody></table></div>

    <div class="h-productive-02" style="margin:24px 0 8px">Supuestos y notas</div>
    <ul class="detail">${r.notes.map((n) => html`<li>${n}</li>`)}</ul>
    <p class="helper" style="margin-top:8px">Es un dimensionamiento orientativo para preventa y diseño, no sustituye a la herramienta oficial de sizing de IBM ni a la validación con el equipo técnico.</p>`;

  $('#xls').onclick = () => download(`sizing-fusion-${inp.version}-${inp.deployment}-${new Date().toISOString().slice(0, 10)}.xlsx`, xlsx(sheets(r)));
  $('#pf').onclick = async () => {
    Object.assign(state.settings, { target: inp.version, deployment: inp.deployment, services: [...inp.services], brRole: inp.brRole, osdCount: S.osd });
    state.results.preflight = null;
    await saveSettings(); emit();
    toast('Ajustes aplicados al preflight');
  };
  $('#np') && ($('#np').onclick = async () => {
    const p = newPlan(state.clientId, `Red HCI — sizing ${inp.version}`);
    p.racks = toRacks(r); p.nodes = generateNodes(p);
    await store.put('plans', p);
    sessionStorage.setItem('fdt-open-plan', p.id);
    location.hash = '#/netplan';
  });
}
