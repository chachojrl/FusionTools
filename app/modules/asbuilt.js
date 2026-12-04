// Documento de entrega (as-built) o de diseño: junta el bundle (inventario y health check), el plan de red,
// el cuestionario de sitio y el sizing en bloques para el generador de documentos HTML.
import { fmtTime } from '../ui/dom.js';
import { counts } from '../core/rules.js';
import { SERVICE_LABELS } from '../core/matrix.js';
import { FILL } from '../core/htmldoc.js';
import { ROLES } from './netplan.js';

const ST = { fail: 'Fallo', warn: 'Aviso', ok: 'OK', info: 'Info', skip: 'Sin datos' };
const st = (s) => ({ t: ST[s] || s, fill: FILL[s], b: s === 'fail' });
const yn = { si: 'Sí', no: 'No', nose: 'No lo sé' };
const filled = (v) => v != null && String(v).trim() !== '';

/** Secciones del inventario (también las usa la vista de Inventario). */
export function inventorySections(m) {
  const S = [];
  S.push({ id: 'cluster', title: 'Clúster', kv: [
    ['Cliente', m.manifest.client], ['API', m.manifest.api_server || m.infra?.apiURL], ['OpenShift', m.ocp?.version], ['Canal', m.ocp?.channel],
    ['Plataforma', m.infra?.platform], ['Topología', [m.infra?.controlPlaneTopology, m.infra?.topology].filter(Boolean).join(' / ')], ['Cluster ID', m.ocp?.clusterID],
    ['Red', m.network ? `${m.network.type} · MTU ${m.network.mtu ?? 'n/d'}` : ''], ['Cluster network', m.network?.clusterNetwork.join(', ')], ['Service network', m.network?.serviceNetwork.join(', ')],
    ['Proxy', m.proxy?.enabled ? m.proxy.https || m.proxy.http : 'No'], ['Mirrors (air-gapped)', m.mirrors.length ? m.mirrors.map((x) => x.name).join(', ') : 'No'],
    ['Datos recogidos', fmtTime(Date.parse(m.manifest.collected_at)) + (m.manifest.collected_by ? ` por ${m.manifest.collected_by}` : '')],
  ].filter(([, v]) => v) });
  if (m.ocp?.history?.length) S.push({ id: 'history', title: 'Historial de versiones de OpenShift', table: { head: ['Versión', 'Estado', 'Completado'], rows: m.ocp.history.map((h) => [h.version, h.state, h.completed ? fmtTime(Date.parse(h.completed)) : '—']) } });
  const f = m.fusion;
  S.push({ id: 'fusion', title: 'IBM Storage Fusion', kv: [['Instalado', f.installed ? 'Sí' : 'No'], ['Versión', f.version || '—'], ['Operador', f.csv ? `${f.csv.name} (${f.csv.phase})` : '—'],
    ...Object.entries(f.services).map(([k, v]) => [k, v ? 'Detectado' : 'No detectado'])] });
  const totCpu = m.nodes.reduce((a, n) => a + n.cpu, 0), totMem = m.nodes.reduce((a, n) => a + n.memGi, 0);
  S.push({ id: 'nodes', title: `Nodos (${m.nodes.length} · ${totCpu} vCPU · ${totMem.toFixed(0)} GiB)`, table: { head: ['Nodo', 'Roles', 'Estado', 'vCPU', 'Memoria GiB', 'IP', 'Zona', 'SO / kernel', 'Etiquetas de almacenamiento'],
    rows: m.nodes.map((n) => [n.name, n.roles.join(','), n.ready ? 'Ready' : 'NotReady', n.cpu, n.memGi.toFixed(0), n.addresses.join(', '), n.zone || '—', `${n.os || ''} / ${n.kernel || ''}`, n.storageLabels.join(', ') || '—']) } });
  if (m.nodes.some((n) => n.disks)) S.push({ id: 'disks', title: 'Discos por nodo', table: { head: ['Nodo', 'Disco', 'Tamaño GB', 'Tipo', 'Libre', 'Modelo'], rows: m.nodes.flatMap((n) => (n.disks || []).map((d) => [n.name, d.name, d.sizeGB, d.rota ? 'HDD' : 'SSD/NVMe', d.free ? 'Sí' : 'No', d.model])) } });
  const ibmCsv = m.csvs.filter((c) => /ibm|isf|fusion|scale|odf|ocs|oadp|ramen|odr|mcg|noobaa|rook|ceph|backup|cert/i.test(c.name + c.display));
  S.push({ id: 'operators', title: `Operadores relevantes (${ibmCsv.length} de ${m.csvs.length})`, table: { head: ['Namespace', 'Operador', 'Versión', 'Fase'], rows: ibmCsv.map((c) => [c.ns, c.display, c.version, c.phase]) } });
  if (m.subscriptions.length) S.push({ id: 'subs', title: 'Suscripciones', table: { head: ['Namespace', 'Suscripción', 'Canal', 'Catálogo', 'Aprobación', 'CSV instalado'], rows: m.subscriptions.filter((s) => /ibm|isf|fusion|scale|odf|ocs|oadp|odr|backup/i.test(s.name + s.source)).map((s) => [s.ns, s.name, s.channel, s.source, s.approval, s.installed]) } });
  S.push({ id: 'sc', title: 'StorageClasses', table: { head: ['Nombre', 'Provisioner', 'Reclaim', 'Binding', 'Expansión', 'Default'], rows: m.storageClasses.map((s) => [s.name, s.provisioner, s.reclaim, s.binding, s.expansion ? 'Sí' : 'No', s.isDefault ? 'Sí' : '']) } });
  if (m.snapshotClasses.length) S.push({ id: 'vsc', title: 'VolumeSnapshotClasses', table: { head: ['Nombre', 'Driver', 'Deletion policy'], rows: m.snapshotClasses.map((s) => [s.name, s.driver, s.policy]) } });
  if (m.pvcs.length) {
    const bySc = {};
    m.pvcs.forEach((p) => { const k = p.sc || '(sin SC)'; bySc[k] = bySc[k] || { n: 0, gi: 0 }; bySc[k].n++; bySc[k].gi += p.sizeGi; });
    S.push({ id: 'cap', title: 'Capacidad solicitada por StorageClass (PVCs)', table: { head: ['StorageClass', 'PVCs', 'Capacidad (GiB)'], rows: Object.entries(bySc).sort((a, b) => b[1].gi - a[1].gi).map(([k, v]) => [k, v.n, v.gi.toFixed(0)]) } });
  }
  if (m.crs.length) {
    const byKind = {};
    m.crs.forEach((c) => { const k = `${c.kind || c.crd}`; byKind[k] = byKind[k] || { n: 0, group: c.group }; byKind[k].n++; });
    S.push({ id: 'crs', title: 'Recursos de Fusion / Scale / DF / Backup / DR', table: { head: ['Tipo', 'Grupo', 'Cantidad'], rows: Object.entries(byKind).sort().map(([k, v]) => [k, v.group, v.n]) } });
  }
  return S;
}

/** Partes del documento que se pueden incluir, según los datos disponibles. */
export function parts(src) {
  return [
    ['summary', 'Resumen', true],
    ['scope', 'Alcance y contactos (cuestionario)', !!src.survey],
    ['cluster', 'Arquitectura y nodos (bundle)', !!src.m],
    ['network', 'Red', !!(src.m || src.net)],
    ['fusion', 'IBM Storage Fusion y almacenamiento (bundle)', !!src.m],
    ['sizing', 'Dimensionamiento (sizing)', !!src.sizing],
    ['health', 'Estado en la entrega (health check / preflight)', !!(src.health || src.preflight)],
    ['ops', 'Operación y soporte (cuestionario)', !!src.survey],
    ['notes', 'Observaciones y pendientes', true],
    ['annex', 'Anexos (historial, catálogos, mirrors)', !!src.m],
  ].map(([id, label, available]) => ({ id, label, available }));
}

const secBlocks = (s) => [{ h2: s.title }, ...(s.kv ? [{ kv: s.kv }] : []), ...(s.table ? [{ table: s.table }] : [])];

/**
 * src: { m (modelo del bundle), health, preflight, net (resultado de compute del plan de red), survey: { answers, ev }, sizing }
 * o: { author, docVersion, client, kind: 'asbuilt'|'design', include: Set, notes, changes }
 */
export function buildDoc(src, o) {
  const { m, health, preflight, net, survey, sizing } = src;
  const a = survey?.answers || {};
  const inc = (id) => o.include.has(id);
  const asbuilt = o.kind === 'asbuilt';
  const client = o.client || m?.manifest?.client || a.client || 'Cliente';
  const fusionV = m?.fusion?.version || a.version || sizing?.input?.version || '';
  const dep = String(a.deployment || sizing?.input?.deployment || '').toUpperCase();
  const fromApi = (m?.manifest?.api_server || m?.infra?.apiURL || '').replace(/^https?:\/\/api\./, '').replace(/:\d+.*$/, '');
  const clusterFqdn = (asbuilt && fromApi) || (net ? net.fqdnBase : a.cluster && a.domain ? `${a.cluster}.${a.domain}` : fromApi);
  const title = asbuilt ? 'Documento de entrega (as-built)' : 'Documento de diseño';
  const date = new Date().toLocaleDateString('es-ES');
  const B = [];
  let n = 0;
  const H1 = (t) => B.push({ h1: `${++n}. ${t}` });

  // Portada y control
  B.push({ title, subtitle: `${client} · IBM Storage Fusion ${fusionV} ${dep}`.trim() });
  B.push({ kv: [['Cliente', client], ['Clúster', clusterFqdn], ['IBM Storage Fusion', `${fusionV} ${dep}`.trim()], ['OpenShift', m?.ocp?.version || a.ocpVersion || ''], ['Fecha', date], ['Autor', o.author], ['Versión del documento', o.docVersion]] });
  B.push({ pagebreak: true }, { h2: 'Control del documento' });
  B.push({ table: { head: ['Versión', 'Fecha', 'Autor', 'Cambios'], rows: [[o.docVersion || '1.0', date, o.author || '', o.changes || (asbuilt ? 'Entrega tras la instalación' : 'Diseño inicial')]], widths: [0.12, 0.16, 0.24, 0.48] } });
  B.push({ h2: 'Índice' }, { toc: true }, { pagebreak: true });

  if (inc('summary')) {
    H1('Resumen');
    const svc = m ? Object.entries(m.fusion.services).filter(([, v]) => v).map(([k]) => k) : String(a.services || '').split(',').filter(Boolean).map((s) => SERVICE_LABELS[s] || s);
    const parts = [];
    if (asbuilt && m) parts.push(`Este documento recoge la configuración de IBM Storage Fusion ${fusionV || ''} en el clúster de OpenShift ${m.ocp?.version || ''} de ${client}, sobre ${m.infra?.platform || 'la plataforma del cliente'}, con ${m.nodes.length} nodos (${m.nodes.filter((x) => x.isMaster).length} de control).`);
    else parts.push(`Este documento recoge el diseño de la instalación de IBM Storage Fusion ${fusionV} ${dep} para ${client}.`);
    if (svc.length) parts.push(`Servicios: ${svc.join(', ')}.`);
    if (m) parts.push(`Datos recogidos el ${fmtTime(Date.parse(m.manifest.collected_at))} con el collector de solo lectura de Fusion Delivery Toolkit.`);
    B.push({ p: parts.join(' ') });
    if (health) { const c = counts(health.results); B.push({ p: [{ t: 'Estado en la entrega: ', b: true }, `${c.fail} fallo(s), ${c.warn} aviso(s) y ${c.ok} comprobaciones correctas en el health check. El detalle está en la sección "Estado en la entrega".`] }); }
  }

  if (inc('scope') && survey) {
    H1('Alcance y contactos');
    B.push({ kv: [['Tipo de despliegue', a.deployment === 'hci' ? 'Fusion HCI' : a.deployment === 'sds' ? 'Fusion SDS' : ''], ['Versión', a.version], ['Servicios', String(a.services || '').split(',').filter(Boolean).map((s) => SERVICE_LABELS[s] || s).join(', ')],
      ['Entorno', { prod: 'Producción', pre: 'Preproducción', dev: 'Desarrollo / pruebas', poc: 'PoC' }[a.env] || ''], ['Sitio', a.site], ['Fecha de instalación', a.date ? new Date(a.date).toLocaleDateString('es-ES') : ''], ['Ventanas de cambio', a.windows]] });
    const C = [['Jefe de proyecto', a.c_pm], ['Redes', a.c_net], ['Seguridad', a.c_sec], ['Centro de datos', a.c_dc], ['OpenShift / plataforma', a.c_ocp], ['Backup y almacenamiento', a.c_bkp]].filter(([, v]) => filled(v));
    if (C.length) B.push({ h2: 'Contactos del cliente' }, { table: { head: ['Área', 'Contacto'], rows: C, widths: [0.3, 0.7] } });
  }

  if (inc('cluster') && m) {
    H1('Arquitectura del clúster');
    const S = inventorySections(m);
    for (const id of ['cluster', 'nodes', 'disks']) { const s = S.find((x) => x.id === id); if (s) B.push(...secBlocks(s)); }
    const mc = m.mcps;
    if (mc.length) B.push({ h2: 'MachineConfigPools' }, { table: { head: ['Pool', 'Máquinas', 'Listas', 'Estado'], rows: mc.map((p) => [p.name, p.machineCount ?? '', p.ready ?? '', p.degraded ? st('fail') : p.updating ? st('warn') : st('ok')]) } });
  }

  if (inc('network') && (m || net)) {
    H1('Red');
    if (m?.network) B.push({ h2: 'Red de OpenShift' }, { kv: [['Tipo', m.network.type], ['MTU del clúster', m.network.mtu], ['Red de pods', m.network.clusterNetwork.join(', ')], ['Red de servicios', m.network.serviceNetwork.join(', ')], ['Proxy', m.proxy?.enabled ? `${m.proxy.https || m.proxy.http}` : 'No'], ['noProxy', m.proxy?.enabled ? m.proxy.noProxy : '']] });
    if (net) {
      const p = net.plan;
      B.push({ h2: 'Plan de red' }, { kv: [['Clúster', net.fqdnBase], ['Red de nodos', `${p.machine.cidr} · gateway ${p.machine.gw} · VLAN ${p.machine.vlan || '—'} · MTU ${p.machine.mtu}`], ['API VIP', net.apiVip], ['Ingress VIP', net.ingressVip], ['DNS', net.dns.join(', ')], ['NTP', net.ntp.join(', ')], ['Proxy', p.proxy], ['Registry espejo', p.registry], ['Uplinks', `${p.uplink.speed} GbE × ${p.uplink.ports} por switch${p.uplink.mlag ? ' · MLAG/vPC' : ''}`], ['Gestión (BMC)', p.bmc.enabled ? `${p.bmc.cidr} · gateway ${p.bmc.gw} · VLAN ${p.bmc.vlan}` : '']] });
      B.push({ h3: 'Direcciones IP' }, { table: { head: ['Rol', 'Rack', 'RU', 'Hostname', 'IP', ...(p.bmc.enabled ? ['IP BMC'] : [])], rows: [['VIP', '', '', 'api / api-int', net.apiVip || '', ...(p.bmc.enabled ? [''] : [])], ['VIP', '', '', '*.apps', net.ingressVip || '', ...(p.bmc.enabled ? [''] : [])], ...net.rows.map((r) => [ROLES[r.role]?.label || r.role, r.rack, r.ru, r.fqdn, r.ip || '', ...(p.bmc.enabled ? [r.bmc || ''] : [])])] } });
      B.push({ h3: 'Registros DNS' }, { table: { head: ['Nombre', 'Tipo', 'Valor', 'PTR', 'Uso'], rows: net.records.map((r) => [r.name, r.type, r.value, r.ptr ? 'Sí' : '—', r.note]) } });
      if (p.extras.length) B.push({ h3: 'VLANs adicionales' }, { table: { head: ['Nombre', 'VLAN', 'CIDR', 'Gateway', 'Uso'], rows: p.extras.map((e) => [e.name, e.vlan, e.cidr, e.gw, e.purpose]) } });
    }
  }

  if (inc('fusion') && m) {
    H1('IBM Storage Fusion y almacenamiento');
    const S = inventorySections(m);
    for (const id of ['fusion', 'operators', 'subs', 'sc', 'vsc', 'cap', 'crs']) { const s = S.find((x) => x.id === id); if (s) B.push(...secBlocks(s)); }
  }

  if (inc('sizing') && sizing) {
    H1('Dimensionamiento');
    const Sm = sizing.sum, I = sizing.input;
    B.push({ kv: [['Despliegue', `${I.version} ${I.deployment.toUpperCase()}`], ['Servicios', I.services.map((s) => SERVICE_LABELS[s] || s).join(', ')], ['Nodos / servidores', `${Sm.servers} (determinado por ${Sm.driver.join(', ')})`], ['Racks', Sm.racks], ['vCPU / memoria requeridas', `${Sm.cpu} vCPU · ${Sm.mem} GiB`], ['Capacidad útil', `${Sm.usableTiB} TiB (${Sm.disks} discos de ${I.diskTB} TB)`]] });
    if (sizing.pools.length) B.push({ table: { head: ['Servicio', 'Protección', 'Útil pedida (TiB)', 'Discos', 'Útil real (TiB)'], rows: sizing.pools.map((p) => [p.label, p.scheme, p.usable, p.disks, Math.round(p.usableReal * 10) / 10]) } });
    B.push({ note: 'Dimensionamiento orientativo calculado con los requisitos de la matriz de compatibilidad; no sustituye a la herramienta oficial de sizing de IBM.' });
  }

  if (inc('health') && (health || preflight)) {
    H1('Estado en la entrega');
    for (const [label, r] of [['Health check', health], ['Preflight', preflight]]) {
      if (!r) continue;
      const c = counts(r.results);
      B.push({ h2: label }, { p: `${c.fail} fallo(s) · ${c.warn} aviso(s) · ${c.ok} OK · ${c.skip} sin datos.` });
      const issues = r.results.filter((x) => x.status === 'fail' || x.status === 'warn').sort((x, y) => (x.status === 'fail' ? 0 : 1) - (y.status === 'fail' ? 0 : 1));
      B.push(issues.length ? { table: { head: ['Estado', 'Categoría', 'Comprobación', 'Resultado'], rows: issues.map((x) => [st(x.status), x.category || '', x.title, x.summary]), widths: [0.1, 0.16, 0.3, 0.44] } } : { p: 'Sin fallos ni avisos.' });
      const okRows = r.results.filter((x) => x.status === 'ok');
      if (okRows.length) B.push({ h3: 'Comprobaciones correctas' }, { table: { head: ['Comprobación', 'Resultado'], rows: okRows.map((x) => [x.title, x.summary]), widths: [0.4, 0.6] } });
    }
  }

  if (inc('ops') && survey) {
    H1('Operación y soporte');
    B.push({ kv: [['Número de cliente IBM (ICN)', a.icn], ['Call Home', yn[a.callhome]], ['SMTP para alertas', a.smtp], ['Monitorización', a.syslog], ['Proveedor de identidad', { ldap: 'LDAP / Active Directory', oidc: 'OIDC / SSO', htpasswd: 'Usuarios locales' }[a.idp] || ''], ['Operación de la plataforma', a.handover],
      ['Destino de backup (S3)', a.s3], ['Retención', a.retention], ['RPO / RTO', a.rpo], ['Aplicaciones protegidas', a.apps], ['Sitio secundario (DR)', a.drSite]] });
    B.push({ h2: 'Soporte de IBM' }, { bullets: ['Abrir casos en IBM Support con el número de cliente (ICN) indicado arriba.', 'Adjuntar el bundle del collector de Fusion Delivery Toolkit o un must-gather de Fusion según pida el caso.'] });
  }

  if (inc('notes')) {
    H1('Observaciones y pendientes');
    const lines = String(o.notes || '').split('\n').map((l) => l.replace(/^[-*•]\s*/, '').trim()).filter(Boolean);
    const fails = survey?.ev?.flags?.filter((f) => f.status === 'fail') || [];
    if (lines.length) B.push({ bullets: lines });
    if (fails.length && !asbuilt) B.push({ h2: 'Puntos abiertos del cuestionario' }, { table: { head: ['Tema', 'Detalle'], rows: fails.map((f) => [f.title, f.detail]), widths: [0.35, 0.65] } });
    if (!lines.length && !(fails.length && !asbuilt)) B.push({ p: 'Sin observaciones.' });
  }

  if (inc('annex') && m) {
    H1('Anexos');
    const S = inventorySections(m);
    const h = S.find((x) => x.id === 'history'); if (h) B.push(...secBlocks(h));
    if (m.catalogSources.length) B.push({ h2: 'Catálogos de operadores' }, { table: { head: ['Nombre', 'Namespace', 'Imagen', 'Estado'], rows: m.catalogSources.map((c) => [c.name, c.ns, c.image, c.state]) } });
    if (m.mirrors.length) B.push({ h2: 'Mirrors de imágenes' }, { table: { head: ['Tipo', 'Nombre', 'Origen', 'Espejo'], rows: m.mirrors.flatMap((x) => x.entries.map((e) => [x.kind, x.name, e.source, (e.mirrors || []).join(', ')])) } });
  }

  return { title: `${title} — ${client}`, author: o.author, header: `${client} · IBM Storage Fusion · ${asbuilt ? 'As-built' : 'Diseño'}`, footer: `${title} v${o.docVersion || '1.0'}`, blocks: B };
}
