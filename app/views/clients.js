// Workspace de clientes: ficha + historial de análisis.
import { state, emit } from '../state.js';
import { html, icon, $, $$, modal, toast, fmtTime, esc } from '../ui/dom.js';
import { store, uid } from '../core/store.js';

const FIELDS = [
  ['name', 'Nombre del cliente', 'input'], ['project', 'Proyecto / referencia', 'input'],
  ['vpn', 'VPN / acceso (tipo de cliente VPN, portal, MFA…)', 'input'], ['bastion', 'Bastión / jump host / VDI', 'input'],
  ['api', 'URL de la API de OpenShift', 'input'], ['fusion', 'Versión de Fusion / tipo (HCI, SDS)', 'input'],
  ['contacts', 'Contactos (nombre, rol, cómo contactar)', 'textarea'], ['windows', 'Ventanas de mantenimiento / restricciones', 'textarea'],
  ['notes', 'Notas y pendientes', 'textarea'],
];

export async function render(el) {
  const clients = (await store.all('clients')).sort((a, b) => a.name.localeCompare(b.name));
  const hist = await store.all('history');
  const sel = clients.find((c) => c.id === state.clientId) || null;

  el.innerHTML = html`
    <div class="page-header">
      <div class="breadcrumb">Gestionar</div>
      <h1 class="h-productive-05">Clientes</h1>
      <p>Una ficha por cliente con cómo acceder y a quién llamar, y el historial de bundles analizados. Se guarda en este navegador; usa Ajustes → Exportar datos para hacer copia o pasarlo a otro equipo.</p>
      <div class="actions"><button class="btn" id="add">Nuevo cliente ${icon('add')}</button></div>
    </div>
    ${clients.length ? html`
      <div class="table-wrap"><table class="dt">
        <thead><tr><th></th><th>Cliente</th><th>Proyecto</th><th>Acceso</th><th>Fusion</th><th class="num">Análisis</th><th></th></tr></thead>
        <tbody>${clients.map((c) => html`<tr>
          <td style="width:48px">${c.id === state.clientId ? html`<span class="tag sm blue">activo</span>` : ''}</td>
          <td><b style="font-weight:600">${c.name}</b></td><td>${c.project || '—'}</td><td>${c.vpn || '—'}${c.bastion ? html`<div class="helper">${c.bastion}</div>` : ''}</td><td>${c.fusion || '—'}</td>
          <td class="num">${hist.filter((h) => h.clientId === c.id).length}</td>
          <td style="white-space:nowrap;text-align:right">
            ${c.id !== state.clientId ? html`<button class="btn ghost sm" data-act="${c.id}">Activar</button>` : ''}
            <button class="btn ghost sm" data-view="${c.id}">Ver</button>
            <button class="btn ghost sm" data-edit="${c.id}" aria-label="Editar">${icon('edit')}</button>
            <button class="btn ghost sm" data-del="${c.id}" aria-label="Eliminar">${icon('trash')}</button></td></tr>`)}</tbody>
      </table></div>` : html`<div class="empty"><h3>Aún no hay clientes</h3><p>Crea la ficha del primer cliente para guardar sus accesos y el historial de análisis.</p></div>`}
    <div id="detail"></div>`;

  $('#add').onclick = () => edit(null, el);
  $$('[data-edit]').forEach((b) => b.onclick = () => edit(clients.find((c) => c.id === b.dataset.edit), el));
  $$('[data-act]').forEach((b) => b.onclick = async () => { state.clientId = b.dataset.act; await store.put('settings', { id: 'activeClient', value: state.clientId }); emit(); render(el); });
  $$('[data-del]').forEach((b) => b.onclick = async () => {
    const c = clients.find((x) => x.id === b.dataset.del);
    if (!await modal({ title: `Eliminar ${c.name}`, body: '<p>Se eliminará la ficha y su historial de este navegador. No se puede deshacer.</p>', primary: 'Eliminar', danger: true })) return;
    await store.del('clients', c.id);
    for (const h of hist.filter((h) => h.clientId === c.id)) await store.del('history', h.id);
    if (state.clientId === c.id) { state.clientId = null; await store.put('settings', { id: 'activeClient', value: null }); }
    emit(); render(el);
  });
  $$('[data-view]').forEach((b) => b.onclick = () => showDetail(clients.find((c) => c.id === b.dataset.view), hist));
  if (sel) showDetail(sel, hist);
}

function showDetail(c, hist) {
  const h = hist.filter((x) => x.clientId === c.id).sort((a, b) => b.at - a.at);
  $('#detail').innerHTML = html`
    <div class="section"><h2>${c.name}</h2>
      <div class="grid cols-2">
        <div class="tile"><dl class="kv">${FIELDS.filter(([k]) => k !== 'name' && c[k]).map(([k, l]) => html`<dt>${l.split(' (')[0]}</dt><dd style="white-space:pre-wrap">${c[k]}</dd>`)}</dl>
          ${FIELDS.every(([k]) => k === 'name' || !c[k]) ? html`<div class="muted">Ficha sin datos. Pulsa editar para completarla.</div>` : ''}</div>
        <div>
          <div class="h-productive-02" style="margin-bottom:8px">Evolución</div>
          ${h.length ? html`<div class="table-wrap"><table class="dt compact">
            <thead><tr><th>Fecha</th><th>Bundle</th><th>OCP</th><th>Fusion</th><th class="num">Preflight</th><th class="num">Health</th><th class="num">Logs</th></tr></thead>
            <tbody>${h.map((x, i) => {
              const prev = h[i + 1];
              const d = (a, b) => (a == null || b == null ? '' : a > b ? ' ▲' : a < b ? ' ▼' : '');
              return html`<tr><td>${fmtTime(x.at)}</td><td class="mono">${x.bundle}</td><td>${x.ocp || '—'}</td><td>${x.fusion || '—'}</td>
                <td class="num">${x.preflight?.score ?? '—'}${d(x.preflight?.score, prev?.preflight?.score)}</td>
                <td class="num">${x.health?.score ?? '—'}${d(x.health?.score, prev?.health?.score)}</td>
                <td class="num">${x.logs ? `${x.logs.findings} (${x.logs.critical} crít.)` : '—'}</td></tr>`;
            })}</tbody></table></div>` : html`<div class="tile muted">Sin análisis todavía. Activa el cliente y carga un bundle.</div>`}
        </div>
      </div></div>`;
}

async function edit(c, el) {
  const dlg = await modal({
    title: c ? `Editar ${c.name}` : 'Nuevo cliente',
    body: FIELDS.map(([k, l, t]) => `<div class="field"><label for="f_${k}">${esc(l)}</label>${t === 'textarea' ? `<textarea class="input" id="f_${k}" rows="3">${esc(c?.[k] || '')}</textarea>` : `<input class="input" id="f_${k}" value="${esc(c?.[k] || '')}">`}</div>`).join('') +
      '<div class="notification warning" style="margin:0"><span>No guardes contraseñas ni tokens aquí.</span></div>',
  });
  if (!dlg) return;
  const obj = { id: c?.id || uid(), created: c?.created || Date.now(), updated: Date.now() };
  FIELDS.forEach(([k]) => obj[k] = dlg.querySelector('#f_' + k).value.trim());
  if (!obj.name) { toast('El nombre es obligatorio', 'error'); return; }
  await store.put('clients', obj);
  if (!state.clientId) { state.clientId = obj.id; await store.put('settings', { id: 'activeClient', value: obj.id }); }
  emit(); toast('Cliente guardado'); render(el);
}
