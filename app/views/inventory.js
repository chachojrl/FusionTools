// Inventario / as-built del clúster.
import { state } from '../state.js';
import { html, icon, $, esc, fmtTime } from '../ui/dom.js';
import { exportInventory } from '../ui/report.js';

function sections(m) {
  const S = [];
  S.push({ title: 'Clúster', kv: [
    ['Cliente', m.manifest.client], ['API', m.manifest.api_server || m.infra?.apiURL], ['OpenShift', m.ocp?.version], ['Canal', m.ocp?.channel],
    ['Plataforma', m.infra?.platform], ['Topología', [m.infra?.controlPlaneTopology, m.infra?.topology].filter(Boolean).join(' / ')], ['Cluster ID', m.ocp?.clusterID],
    ['Red', m.network ? `${m.network.type} · MTU ${m.network.mtu ?? 'n/d'}` : ''], ['Cluster network', m.network?.clusterNetwork.join(', ')], ['Service network', m.network?.serviceNetwork.join(', ')],
    ['Proxy', m.proxy?.enabled ? m.proxy.https || m.proxy.http : 'No'], ['Mirrors (air-gapped)', m.mirrors.length ? m.mirrors.map((x) => x.name).join(', ') : 'No'],
    ['Datos recogidos', fmtTime(Date.parse(m.manifest.collected_at)) + (m.manifest.collected_by ? ` por ${m.manifest.collected_by}` : '')],
  ].filter(([, v]) => v) });
  if (m.ocp?.history?.length) S.push({ title: 'Historial de versiones de OpenShift', table: { head: ['Versión', 'Estado', 'Completado'], rows: m.ocp.history.map((h) => [h.version, h.state, h.completed ? fmtTime(Date.parse(h.completed)) : '—']) } });
  const f = m.fusion;
  S.push({ title: 'IBM Storage Fusion', kv: [['Instalado', f.installed ? 'Sí' : 'No'], ['Versión', f.version || '—'], ['Operador', f.csv ? `${f.csv.name} (${f.csv.phase})` : '—'],
    ...Object.entries(f.services).map(([k, v]) => [k, v ? 'Detectado' : 'No detectado'])] });
  const totCpu = m.nodes.reduce((a, n) => a + n.cpu, 0), totMem = m.nodes.reduce((a, n) => a + n.memGi, 0);
  S.push({ title: `Nodos (${m.nodes.length} · ${totCpu} vCPU · ${totMem.toFixed(0)} GiB)`, table: { head: ['Nodo', 'Roles', 'Estado', 'vCPU', 'Memoria GiB', 'IP', 'Zona', 'SO / kernel', 'Etiquetas de almacenamiento'],
    rows: m.nodes.map((n) => [n.name, n.roles.join(','), n.ready ? 'Ready' : 'NotReady', n.cpu, n.memGi.toFixed(0), n.addresses.join(', '), n.zone || '—', `${n.os || ''} / ${n.kernel || ''}`, n.storageLabels.join(', ') || '—']) } });
  if (m.nodes.some((n) => n.disks)) S.push({ title: 'Discos por nodo', table: { head: ['Nodo', 'Disco', 'Tamaño GB', 'Tipo', 'Libre', 'Modelo'], rows: m.nodes.flatMap((n) => (n.disks || []).map((d) => [n.name, d.name, d.sizeGB, d.rota ? 'HDD' : 'SSD/NVMe', d.free ? 'Sí' : 'No', d.model])) } });
  const ibmCsv = m.csvs.filter((c) => /ibm|isf|fusion|scale|odf|ocs|oadp|ramen|odr|mcg|noobaa|rook|ceph|backup|cert/i.test(c.name + c.display));
  S.push({ title: `Operadores relevantes (${ibmCsv.length} de ${m.csvs.length})`, table: { head: ['Namespace', 'Operador', 'Versión', 'Fase'], rows: ibmCsv.map((c) => [c.ns, c.display, c.version, c.phase]) } });
  if (m.subscriptions.length) S.push({ title: 'Subscripciones', table: { head: ['Namespace', 'Subscripción', 'Canal', 'Catálogo', 'Aprobación', 'CSV instalado'], rows: m.subscriptions.filter((s) => /ibm|isf|fusion|scale|odf|ocs|oadp|odr|backup/i.test(s.name + s.source)).map((s) => [s.ns, s.name, s.channel, s.source, s.approval, s.installed]) } });
  S.push({ title: 'StorageClasses', table: { head: ['Nombre', 'Provisioner', 'Reclaim', 'Binding', 'Expansión', 'Default'], rows: m.storageClasses.map((s) => [s.name, s.provisioner, s.reclaim, s.binding, s.expansion ? 'Sí' : 'No', s.isDefault ? 'Sí' : '']) } });
  if (m.snapshotClasses.length) S.push({ title: 'VolumeSnapshotClasses', table: { head: ['Nombre', 'Driver', 'Deletion policy'], rows: m.snapshotClasses.map((s) => [s.name, s.driver, s.policy]) } });
  if (m.pvcs.length) {
    const bySc = {};
    m.pvcs.forEach((p) => { const k = p.sc || '(sin SC)'; bySc[k] = bySc[k] || { n: 0, gi: 0 }; bySc[k].n++; bySc[k].gi += p.sizeGi; });
    S.push({ title: 'Capacidad solicitada por StorageClass (PVCs)', table: { head: ['StorageClass', 'PVCs', 'Capacidad (GiB)'], rows: Object.entries(bySc).sort((a, b) => b[1].gi - a[1].gi).map(([k, v]) => [k, v.n, v.gi.toFixed(0)]) } });
  }
  if (m.crs.length) {
    const byKind = {};
    m.crs.forEach((c) => { const k = `${c.kind || c.crd}`; byKind[k] = byKind[k] || { n: 0, group: c.group }; byKind[k].n++; });
    S.push({ title: 'Recursos de Fusion / Scale / DF / Backup / DR', table: { head: ['Tipo', 'Grupo', 'Cantidad'], rows: Object.entries(byKind).sort().map(([k, v]) => [k, v.group, v.n]) } });
  }
  return S;
}

export async function render(el) {
  if (!state.model) {
    el.innerHTML = html`<div class="page-header"><div class="breadcrumb">Analizar</div><h1 class="h-productive-05">Inventario</h1><p>Resumen as-built del clúster a partir del bundle.</p></div>
      <div class="empty"><h3>No hay ningún bundle cargado</h3><p>Carga un bundle en modo <code>full</code> o <code>all</code> para generar el inventario.</p><a class="btn" href="#/load">Cargar bundle ${icon('upload')}</a></div>`;
    return;
  }
  const S = sections(state.model);
  el.innerHTML = html`
    <div class="page-header">
      <div class="breadcrumb">Analizar · ${state.model.manifest.client || 'Cliente'}</div>
      <h1 class="h-productive-05">Inventario del clúster</h1>
      <p>Base para el documento de entrega (as-built). Exporta a HTML y pégalo en tu plantilla, o imprímelo a PDF.</p>
      <div class="actions"><button class="btn" id="exp">Exportar HTML ${icon('download')}</button><button class="btn secondary" id="prn">Imprimir / PDF ${icon('report')}</button></div>
    </div>
    ${S.map((s) => html`<div class="section"><h2>${s.title}</h2>
      ${s.kv ? html`<div class="tile"><dl class="kv">${s.kv.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl></div>` : ''}
      ${s.table ? (s.table.rows.length ? html`<div class="table-wrap"><table class="dt compact"><thead><tr>${s.table.head.map((h) => html`<th>${h}</th>`)}</tr></thead><tbody>${s.table.rows.map((r) => html`<tr>${r.map((c) => html`<td>${c}</td>`)}</tr>`)}</tbody></table></div>` : html`<div class="tile muted">Sin datos.</div>`) : ''}
    </div>`)}`;
  $('#exp').onclick = () => exportInventory(state.model, S.map((s) => `<h2>${esc(s.title)}</h2>` +
    (s.kv ? `<table>${s.kv.map(([k, v]) => `<tr><th style="width:240px">${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>` : '') +
    (s.table ? `<table><tr>${s.table.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${s.table.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>` : '')).join(''));
  $('#prn').onclick = () => print();
}
