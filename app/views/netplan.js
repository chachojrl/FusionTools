// Planificador de red de Fusion HCI (no necesita bundle).
import { state } from '../state.js';
import { html, icon, $, $$, statusEl, download, modal } from '../ui/dom.js';
import { bindSteps } from '../ui/steps.js';
import { store, uid } from '../core/store.js';
import { versions as mxVersions, spec } from '../core/matrix.js';
import { xlsx, csv } from '../core/xlsx.js';
import { ROLES, newPlan, generateNodes, compute, bindZone, windowsDns, verifyScript, switchChecklist, installSummary, sheets, EGRESS } from '../modules/netplan.js';

let plan = null;
let tab = 'val';
let saveT = null;

const get = (o, path) => path.split('.').reduce((a, k) => a?.[k], o);
function set(o, path, v) { const ks = path.split('.'); const last = ks.pop(); ks.reduce((a, k) => a[k], o)[last] = v; }
const fileBase = () => `red-hci-${(plan.cluster || 'cluster').replace(/\W/g, '_')}-${new Date().toISOString().slice(0, 10)}`;

function save() {
  clearTimeout(saveT);
  saveT = setTimeout(async () => { plan.updated = Date.now(); await store.put('plans', plan); await store.put('settings', { id: 'activePlan', value: plan.id }); }, 400);
}

/** Si el cliente activo tiene la URL de la API, propone nombre de clúster y dominio. */
async function fromClient(p) {
  const c = state.clientId ? await store.get('clients', state.clientId).catch(() => null) : null;
  const mm = c?.api?.match(/api\.([a-z0-9-]+)\.([a-z0-9.-]+?)(:\d+)?(\/|$)/i);
  if (mm) { p.cluster = mm[1].toLowerCase(); p.domain = mm[2].toLowerCase(); }
  if (c) p.name = `Red HCI — ${c.name}`;
  return p;
}

export async function render(el) {
  const plans = (await store.all('plans').catch(() => [])).sort((a, b) => b.updated - a.updated);
  const active = await store.get('settings', 'activePlan').catch(() => null);
  const mine = plans.filter((p) => !state.clientId || p.clientId === state.clientId || !p.clientId);
  const open = sessionStorage.getItem('fdt-open-plan'); sessionStorage.removeItem('fdt-open-plan');
  plan = plans.find((p) => p.id === (open || plan?.id || active?.value)) || mine[0] || null;
  if (plan && !plan.version) plan.version = state.settings.target;

  el.innerHTML = html`
    <div class="page-header">
      <div class="breadcrumb">Planificar</div>
      <h1 class="h-productive-05">Planificador de red HCI</h1>
      <p>Introduce rangos, VLANs y dominio: genera el plan de IPs, los registros DNS directos e inversos, el checklist para el equipo de red del cliente y un script para verificar que todo está listo antes de instalar. No necesita bundle.</p>
      <div class="actions">
        ${plans.length ? html`<select class="input" id="pick" style="width:auto;min-width:240px" aria-label="Plan">${plans.map((p) => html`<option value="${p.id}" ${p.id === plan?.id ? 'selected' : ''}>${p.name}</option>`)}</select>` : ''}
        <button class="btn ${plan ? 'secondary' : ''}" id="new">Nuevo plan ${icon('add')}</button>
        ${plan ? html`<button class="btn ghost" id="dup">Duplicar</button><button class="btn ghost" id="del" aria-label="Eliminar plan">${icon('trash')}</button>` : ''}
      </div>
    </div>
    ${plan ? html`<div id="form"></div><div class="section" id="out"></div>` : html`<div class="empty"><h3>Aún no hay planes de red</h3><p>Crea uno para empezar. Si el cliente activo tiene la URL de la API en su ficha, se rellenan el nombre del clúster y el dominio.</p></div>`}`;

  $('#new').onclick = async () => { plan = await fromClient(newPlan(state.clientId)); plan.nodes = generateNodes(plan); await store.put('plans', plan); render(el); };
  if (!plan) return;
  $('#pick') && ($('#pick').onchange = (e) => { plan = plans.find((p) => p.id === e.target.value); save(); render(el); });
  $('#dup').onclick = async () => { const c = JSON.parse(JSON.stringify(plan)); Object.assign(c, { id: uid(), name: plan.name + ' (copia)', created: Date.now(), updated: Date.now() }); plan = c; await store.put('plans', c); render(el); };
  $('#del').onclick = async () => {
    if (!await modal({ title: `Eliminar ${plan.name}`, body: '<p>Se eliminará este plan de red de este navegador.</p>', primary: 'Eliminar', danger: true })) return;
    await store.del('plans', plan.id); plan = null; render(el);
  };
  drawForm(el);
  drawOut();
}

// ------------------------------------------------------------------ formulario
const F = (k, label, opts = {}) => html`<div class="field" style="flex:${opts.flex || '1 1 180px'}"><label for="k_${k}">${label}</label>
  ${opts.select ? html`<select class="input" id="k_${k}" data-k="${k}">${opts.select.map(([v, l]) => html`<option value="${v}" ${String(get(plan, k)) === String(v) ? 'selected' : ''}>${l}</option>`)}</select>`
    : html`<input class="input" id="k_${k}" data-k="${k}" value="${get(plan, k) ?? ''}" placeholder="${opts.ph || ''}" ${opts.type ? `type="${opts.type}"` : ''} spellcheck="false" autocomplete="off">`}
  ${opts.help ? html`<div class="helper">${opts.help}</div>` : ''}</div>`;

function drawForm(el) {
  const p = plan;
  $('#form').innerHTML = html`
    <div class="grid cols-2">
      <div class="tile"><div class="h-productive-02" style="margin-bottom:12px">Clúster</div>
        <div class="form-row">${F('name', 'Nombre del plan', { flex: '1 1 100%' })}</div>
        <div class="form-row">${F('cluster', 'Nombre del clúster', { ph: 'fusion' })}${F('domain', 'Dominio base', { ph: 'cliente.com' })}</div>
        <div class="form-row">${F('version', 'Versión de Fusion', { select: mxVersions(state.matrix).map((v) => [v, v]), flex: '0 1 140px' })}${F('hostTpl', 'Plantilla de hostname', { help: '{role} {rack} {ru}. Valídalo con la guía de HCI de la versión.' })}</div>
      </div>
      <div class="tile"><div class="h-productive-02" style="margin-bottom:12px">Red de OpenShift (VLAN del cliente)</div>
        <div class="form-row">${F('machine.cidr', 'CIDR', { ph: '10.10.10.0/24' })}${F('machine.gw', 'Gateway', { ph: '10.10.10.1' })}</div>
        <div class="form-row">${F('machine.vlan', 'VLAN', { ph: '100', flex: '0 1 110px' })}${F('machine.mtu', 'MTU', { select: [[1500, '1500'], [9000, '9000 (jumbo)']], flex: '0 1 140px' })}${F('machine.start', 'Primera IP a usar', { ph: 'auto (.10)' })}</div>
        <div class="form-row">${F('machine.apiVip', 'API VIP', { ph: 'auto' })}${F('machine.ingressVip', 'Ingress VIP', { ph: 'auto' })}</div>
        <div class="form-row">${F('machine.reserved', 'IPs reservadas (no usar)', { ph: '10.10.10.2-9, 10.10.10.250', flex: '1 1 100%' })}</div>
      </div>
      <div class="tile"><div class="h-productive-02" style="margin-bottom:12px">Servicios del cliente</div>
        <div class="form-row">${F('dns', 'Servidores DNS', { ph: '10.0.0.53, 10.0.0.54' })}${F('ntp', 'Servidores NTP', { ph: '10.0.0.123, 10.0.0.124' })}</div>
        <div class="form-row">${F('proxy', 'Proxy (opcional)', { ph: 'http://proxy.cliente.com:8080' })}${F('registry', 'Registry espejo (air-gapped)', { ph: 'vacío si hay internet' })}</div>
        <div class="form-row">${F('clusterNet', 'Red de pods', { flex: '1 1 140px' })}${F('serviceNet', 'Red de servicios', { flex: '1 1 140px' })}</div>
      </div>
      <div class="tile"><div class="h-productive-02" style="margin-bottom:12px">Uplinks y red de gestión</div>
        <div class="form-row">${F('uplink.speed', 'Velocidad de uplink', { select: [['10', '10 GbE'], ['25', '25 GbE'], ['40', '40 GbE'], ['100', '100 GbE']] })}${F('uplink.ports', 'Puertos por switch', { type: 'number' })}
          <div class="field" style="flex:1 1 150px"><span class="label-01">Lado del cliente</span><label class="checkbox" style="min-height:40px"><input type="checkbox" data-k="uplink.mlag" ${p.uplink.mlag ? 'checked' : ''}> MLAG / vPC</label></div></div>
        <label class="checkbox" style="margin:8px 0"><input type="checkbox" data-k="bmc.enabled" id="bmcOn" ${p.bmc.enabled ? 'checked' : ''}> Acceso a BMC y switches desde una red de gestión del cliente</label>
        <div id="bmcBox" class="${p.bmc.enabled ? '' : 'hidden'}">
          <div class="form-row">${F('bmc.cidr', 'CIDR de gestión', { ph: '10.20.0.0/24' })}${F('bmc.gw', 'Gateway')}</div>
          <div class="form-row">${F('bmc.vlan', 'VLAN', { flex: '0 1 110px' })}${F('bmc.start', 'Primera IP', { ph: 'auto' })}${F('bmc.switches', 'Switches por rack con IP', { type: 'number', flex: '0 1 170px' })}</div>
        </div>
      </div>
    </div>

    <div class="tile" style="margin-top:16px"><div class="h-productive-02" style="margin-bottom:12px">Racks y nodos</div>
      <div class="table-wrap"><table class="dt compact"><thead><tr><th>Rack</th>${Object.values(ROLES).map((r) => html`<th class="num">${r.label}</th>`)}<th class="num">RU inicial</th><th></th></tr></thead>
        <tbody>${p.racks.map((r, i) => html`<tr><td>${i + 1}</td>${['control', 'compute', 'gpu', 'afm', 'startRu'].map((k) => html`<td class="num"><input class="input" style="width:80px;text-align:right" type="number" min="0" max="${k === 'startRu' ? 48 : 40}" data-rack="${i}" data-rk="${k}" value="${r[k]}" aria-label="${k} rack ${i + 1}"></td>`)}
          <td>${p.racks.length > 1 ? html`<button class="btn ghost sm" data-rmrack="${i}" aria-label="Quitar rack">${icon('trash')}</button>` : ''}</td></tr>`)}</tbody></table></div>
      <div class="btn-set" style="margin-top:12px"><button class="btn ghost sm" id="addRack">Añadir rack ${icon('add')}</button><button class="btn sm" id="gen">Regenerar nodos</button>
        <span class="helper" style="align-self:center;margin-left:12px">${p.nodes.length} nodos en el plan. Los nodos se colocan seguidos desde el RU inicial; ajusta RU, hostname o IP en la pestaña "Plan de IPs".</span></div>
    </div>

    <div class="tile" style="margin-top:16px"><div class="h-productive-02" style="margin-bottom:12px">VLANs adicionales <span class="helper">(VMs de OpenShift Virtualization, backup, NFS…)</span></div>
      ${p.extras.length ? html`<div class="table-wrap"><table class="dt compact"><thead><tr><th>Nombre</th><th>VLAN</th><th>CIDR</th><th>Gateway</th><th>Uso</th><th></th></tr></thead>
        <tbody>${p.extras.map((e, i) => html`<tr>${['name', 'vlan', 'cidr', 'gw', 'purpose'].map((k) => html`<td><input class="input" data-k="extras.${i}.${k}" value="${e[k] || ''}" aria-label="${k}" spellcheck="false"></td>`)}<td><button class="btn ghost sm" data-rmx="${i}" aria-label="Quitar VLAN">${icon('trash')}</button></td></tr>`)}</tbody></table></div>` : ''}
      <button class="btn ghost sm" id="addX" style="margin-top:8px">Añadir VLAN ${icon('add')}</button>
    </div>`;

  const f = $('#form');
  f.oninput = (e) => {
    const t = e.target;
    if (t.dataset.k) {
      const v = t.type === 'checkbox' ? t.checked : t.type === 'number' ? +t.value : t.tagName === 'SELECT' && /mtu/.test(t.dataset.k) ? +t.value : t.value.trim();
      set(plan, t.dataset.k, v);
      if (t.id === 'bmcOn') { $('#bmcBox').classList.toggle('hidden', !t.checked); if (t.checked) plan.nodes.forEach((n) => n.bmcIp = n.bmcIp || ''); }
      if (t.dataset.k === 'name') { const o = $('#pick option:checked'); if (o) o.textContent = t.value; }
    } else if (t.dataset.rack != null) {
      plan.racks[+t.dataset.rack][t.dataset.rk] = Math.max(0, +t.value || 0);
      return save(); // los nodos se regeneran con el botón
    } else return;
    save(); drawOut();
  };
  $('#addRack').onclick = () => { plan.racks.push({ control: 0, compute: 3, gpu: 0, afm: 0, startRu: plan.racks[0]?.startRu || 2 }); save(); drawForm(el); };
  $$('[data-rmrack]').forEach((b) => b.onclick = () => { plan.racks.splice(+b.dataset.rmrack, 1); save(); drawForm(el); });
  $('#gen').onclick = async () => {
    const custom = plan.nodes.some((n) => n.host || n.ip || n.bmcIp);
    if (custom && !await modal({ title: 'Regenerar nodos', body: '<p>Se perderán los hostnames, RU e IPs que hayas cambiado a mano en la tabla de nodos.</p>', primary: 'Regenerar', danger: true })) return;
    plan.nodes = generateNodes(plan); save(); drawForm(el); drawOut();
  };
  $('#addX').onclick = () => { plan.extras.push({ name: '', vlan: '', cidr: '', gw: '', purpose: '' }); save(); drawForm(el); };
  $$('[data-rmx]').forEach((b) => b.onclick = () => { plan.extras.splice(+b.dataset.rmx, 1); save(); drawForm(el); drawOut(); });
}

// ------------------------------------------------------------------ resultados
const code = (txt) => html`<div class="cmd"><pre style="max-height:480px;overflow:auto">${txt}</pre><button class="cmd-copy" type="button" title="Copiar" aria-label="Copiar">${icon('copy', 14)}</button></div>`;

function drawOut() {
  const r = compute(plan, spec(state.matrix, plan.version, 'hci').network);
  const nf = r.checks.filter((c) => c.status === 'fail').length, nw = r.checks.filter((c) => c.status === 'warn').length;
  const items = switchChecklist(r);
  const done = items.filter((c) => plan.checks[c.id]).length;
  const T = [['val', 'Validación', nf ? html`<span class="tag sm red">${nf}</span>` : nw ? html`<span class="tag sm yellow">${nw}</span>` : html`<span class="tag sm green">OK</span>`],
    ['ips', 'Plan de IPs', ''], ['dns', 'DNS', html`<span class="tag sm gray">${r.records.length}</span>`], ['sw', 'Equipo de red', html`<span class="tag sm gray">${done}/${items.length}</span>`],
    ['ver', 'Verificación', ''], ['sum', 'Resumen para la instalación', '']];
  const out = $('#out');
  out.innerHTML = html`
    <div style="display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap;margin-bottom:8px">
      <h2 style="margin:0">Resultado</h2>
      <div class="btn-set">
        <button class="btn sm" id="xls">Excel (.xlsx) ${icon('download')}</button>
        <button class="btn secondary sm" id="zone">Zona DNS ${icon('download')}</button>
        <button class="btn secondary sm" id="ps">DNS Windows (.ps1) ${icon('download')}</button>
        <button class="btn secondary sm" id="vsh">Script de verificación ${icon('download')}</button>
      </div>
    </div>
    ${nf ? html`<div class="notification error">${icon('error')}<div><b>${nf} error(es) en el plan.</b> Revisa la pestaña Validación antes de pasarlo al cliente.</div></div>` : ''}
    <div class="tabs" role="tablist">${T.map(([k, l, b]) => html`<button role="tab" data-t="${k}" class="${tab === k ? 'active' : ''}" aria-selected="${tab === k}">${l} ${b}</button>`)}</div>
    <div id="tabBody">${body(r, items)}</div>`;

  $$('#out .tabs button').forEach((b) => b.onclick = () => { tab = b.dataset.t; drawOut(); });
  bindSteps(out);
  $('#xls').onclick = () => download(fileBase() + '.xlsx', xlsx(sheets(r)));
  $('#zone').onclick = () => download(fileBase() + '-zona-dns.txt', bindZone(r));
  $('#ps').onclick = () => download(fileBase() + '-dns-windows.ps1', windowsDns(r));
  $('#vsh').onclick = () => download(fileBase() + '-verificacion.sh', verifyScript(r), 'text/x-shellscript');
  $('#dnsCsv') && ($('#dnsCsv').onclick = () => download(fileBase() + '-dns.csv', csv(sheets(r)[2].rows), 'text/csv'));
  $('#ipCsv') && ($('#ipCsv').onclick = () => download(fileBase() + '-ips.csv', csv(sheets(r)[1].rows), 'text/csv'));
  $$('[data-chk]').forEach((c) => c.onchange = () => { plan.checks[c.dataset.chk] = c.checked; save(); drawOut(); });
  $$('[data-n]').forEach((i) => i.onchange = () => {
    const n = plan.nodes[+i.dataset.n]; const k = i.dataset.f;
    n[k] = k === 'ru' || k === 'rack' ? Math.max(1, +i.value || 1) : i.value.trim().toLowerCase();
    if (k === 'role') n.role = i.value;
    save(); drawOut();
  });
  $$('[data-rmn]').forEach((b) => b.onclick = () => { plan.nodes.splice(+b.dataset.rmn, 1); save(); drawOut(); });
}

function body(r, items) {
  const p = plan;
  if (tab === 'val') {
    const order = { fail: 0, warn: 1, info: 2, ok: 3 };
    return html`<div class="table-wrap"><table class="dt"><thead><tr><th style="width:120px">Estado</th><th>Comprobación</th><th>Detalle</th></tr></thead>
      <tbody>${[...r.checks].sort((a, b) => order[a.status] - order[b.status]).map((c) => html`<tr><td>${statusEl(c.status)}</td><td>${c.title}</td><td>${c.detail}</td></tr>`)}</tbody></table></div>
      <p class="helper" style="margin-top:12px">Se comprueban formatos, capacidad de las redes, IPs y hostnames duplicados, solapes con las redes internas de OpenShift y servicios básicos. No sustituye a la revisión con la guía de planificación de HCI.</p>`;
  }
  if (tab === 'ips') {
    return html`<div class="table-toolbar" style="margin-bottom:8px"><span class="helper">Deja hostname o IP vacíos para usar el valor automático (en gris). Los cambios se guardan al salir del campo.</span><button class="btn ghost sm" id="ipCsv">CSV ${icon('download')}</button></div>
      <div class="table-wrap"><table class="dt compact"><thead><tr><th>Rol</th><th class="num">Rack</th><th class="num">RU</th><th>Hostname</th><th>IP</th>${p.bmc.enabled ? html`<th>IP BMC</th>` : ''}<th>FQDN</th><th></th></tr></thead>
      <tbody>
        <tr><td>VIP</td><td></td><td></td><td class="mono">api / api-int</td><td class="mono">${r.apiVip || '—'}</td>${p.bmc.enabled ? html`<td></td>` : ''}<td class="mono">api.${r.fqdnBase}</td><td></td></tr>
        <tr><td>VIP</td><td></td><td></td><td class="mono">*.apps</td><td class="mono">${r.ingressVip || '—'}</td>${p.bmc.enabled ? html`<td></td>` : ''}<td class="mono">*.apps.${r.fqdnBase}</td><td></td></tr>
        ${r.rows.map((x, i) => html`<tr>
          <td><select class="input" style="min-width:170px" data-n="${i}" data-f="role" aria-label="Rol">${Object.entries(ROLES).map(([k, v]) => html`<option value="${k}" ${x.role === k ? 'selected' : ''}>${v.label}</option>`)}</select></td>
          <td class="num"><input class="input" style="width:64px;text-align:right" type="number" min="1" data-n="${i}" data-f="rack" value="${x.rack}" aria-label="Rack"></td>
          <td class="num"><input class="input" style="width:64px;text-align:right" type="number" min="1" max="48" data-n="${i}" data-f="ru" value="${x.ru}" aria-label="RU"></td>
          <td><input class="input mono" style="min-width:190px" data-n="${i}" data-f="host" value="${p.nodes[i].host || ''}" placeholder="${x.host}" aria-label="Hostname" spellcheck="false"></td>
          <td><input class="input mono" style="width:140px" data-n="${i}" data-f="ip" value="${p.nodes[i].ip || ''}" placeholder="${x.ip || 'SIN IP'}" aria-label="IP" spellcheck="false"></td>
          ${p.bmc.enabled ? html`<td><input class="input mono" style="width:140px" data-n="${i}" data-f="bmcIp" value="${p.nodes[i].bmcIp || ''}" placeholder="${x.bmc || 'SIN IP'}" aria-label="IP BMC" spellcheck="false"></td>` : ''}
          <td class="mono" style="white-space:nowrap">${x.fqdn}</td>
          <td><button class="btn ghost sm" data-rmn="${i}" aria-label="Quitar nodo">${icon('trash')}</button></td></tr>`)}
        ${r.bmcRows.map((x) => html`<tr><td>Switch (gestión)</td><td class="num">${x.rack}</td><td></td><td class="mono">${x.name}</td><td></td><td class="mono">${x.ip || 'SIN IP'}</td><td class="mono">${x.fqdn}</td><td></td></tr>`)}
      </tbody></table></div>`;
  }
  if (tab === 'dns') {
    return html`<div class="table-toolbar" style="margin-bottom:8px"><span class="helper">Pásalo al equipo de DNS del cliente. El wildcard *.apps no lleva PTR.</span><button class="btn ghost sm" id="dnsCsv">CSV ${icon('download')}</button></div>
      <div class="table-wrap"><table class="dt compact"><thead><tr><th>Nombre</th><th>Tipo</th><th>Valor</th><th>PTR</th><th>Uso</th></tr></thead>
        <tbody>${r.records.map((x) => html`<tr><td class="mono">${x.name}</td><td>${x.type}</td><td class="mono">${x.value}</td><td>${x.ptr ? 'sí' : '—'}</td><td>${x.note}</td></tr>`)}</tbody></table></div>
      <div class="grid cols-2" style="margin-top:16px">
        <div><div class="h-productive-01" style="margin-bottom:4px">Formato BIND (zona directa e inversa)</div>${code(bindZone(r))}</div>
        <div><div class="h-productive-01" style="margin-bottom:4px">DNS de Windows / Active Directory (PowerShell)</div>${code(windowsDns(r))}</div>
      </div>`;
  }
  if (tab === 'sw') {
    const cats = [...new Set(items.map((c) => c.cat))];
    return html`<p class="helper" style="margin-bottom:12px">Lista para revisar con el equipo de red del cliente antes de la instalación. Las marcas se guardan con el plan y salen en el Excel.</p>
      ${cats.map((cat) => html`<div class="h-productive-01" style="margin:16px 0 4px">${cat}</div>
        ${items.filter((c) => c.cat === cat).map((c) => html`<label class="checkbox" style="display:flex;align-items:flex-start;gap:8px;padding:6px 0"><input type="checkbox" data-chk="${c.id}" ${p.checks[c.id] ? 'checked' : ''} style="margin-top:3px"> <span>${c.text}</span></label>`)}`)}
      <div class="h-productive-01" style="margin:24px 0 4px">Destinos de salida (firewall)</div>
      <div class="table-wrap"><table class="dt compact"><thead><tr><th>Destino</th><th>Puerto</th><th>Uso</th></tr></thead><tbody>
        ${(p.registry ? [[p.registry, 'Registry espejo']] : EGRESS).map(([h, u]) => html`<tr><td class="mono">${h}</td><td>443/TCP${p.proxy ? ' (vía proxy)' : ''}</td><td>${u}</td></tr>`)}
        ${r.dns.map((d) => html`<tr><td class="mono">${d}</td><td>53/UDP+TCP</td><td>DNS</td></tr>`)}${r.ntp.map((n) => html`<tr><td class="mono">${n}</td><td>123/UDP</td><td>NTP</td></tr>`)}
      </tbody></table></div>
      ${p.registry ? '' : html`<p class="helper" style="margin-top:8px">Lista orientativa. La referencia es "Configuring your firewall" de OpenShift y los requisitos de red de la versión de Fusion.</p>`}`;
  }
  if (tab === 'ver') {
    return html`<p style="margin-bottom:12px;max-width:90ch">Ejecútalo desde un Linux en la red del cliente (el bastión, por ejemplo) <b>antes de la instalación</b>. Es de solo lectura y comprueba: DNS directo e inverso (incluido el wildcard), que las IPs del plan estén libres, gateway y MTU, NTP y acceso a los registries. Al final da el número de fallos.</p>
      ${code(verifyScript(r))}`;
  }
  return html`<p class="helper" style="margin-bottom:12px">Valores para el asistente de instalación de HCI y para el documento de diseño.</p>
    <div class="table-wrap"><table class="dt compact"><tbody>${installSummary(r).map(([k, v]) => html`<tr><th style="width:280px">${k}</th><td class="mono">${v}</td></tr>`)}</tbody></table></div>`;
}
