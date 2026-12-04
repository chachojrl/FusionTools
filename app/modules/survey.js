// Cuestionario de sitio (site survey): lo que hay que saber del cliente antes de instalar Fusion.
// Las preguntas se filtran por tipo de despliegue y servicios; las respuestas se validan con reglas
// prudentes (solo avisan de lo que bloquea o suele retrasar una instalación) y con la matriz cuando
// documenta algo para la versión elegida (VLANs reservadas y NTP de HCI).
import { uid } from '../core/store.js';
import { SERVICE_LABELS, spec } from '../core/matrix.js';
import { parseCidr, overlaps, isIp, isDomain, isLabel } from '../core/ipv4.js';

const YN = [['si', 'Sí'], ['no', 'No'], ['nose', 'No lo sé']];
export const AREAS = {
  proyecto: 'Dirección del proyecto', dc: 'Centro de datos', red: 'Redes', seg: 'Seguridad', ocp: 'OpenShift / infraestructura',
  alm: 'Almacenamiento y backup', ops: 'Operación y soporte',
};

/**
 * Preguntas. type: text | textarea | yesno | select | multi | date | number.
 * when(a): si se muestra. req: hace falta antes de instalar. area: quién suele responderla.
 */
export const SECTIONS = [
  { id: 'proj', title: 'Proyecto', qs: [
    { id: 'client', q: 'Cliente', type: 'text', area: 'proyecto', req: true },
    { id: 'site', q: 'Sitio / centro de datos (dirección)', type: 'text', area: 'proyecto', req: true, why: 'Para la entrega del hardware y el acceso del equipo de instalación.' },
    { id: 'env', q: 'Entorno', type: 'select', opts: [['prod', 'Producción'], ['pre', 'Preproducción'], ['dev', 'Desarrollo / pruebas'], ['poc', 'PoC']], area: 'proyecto' },
    { id: 'date', q: 'Fecha objetivo de instalación', type: 'date', area: 'proyecto', req: true },
    { id: 'windows', q: 'Ventanas de cambio y restricciones (horario, congelaciones, aprobaciones)', type: 'textarea', area: 'proyecto', why: 'Los cambios de red, DNS y firewall suelen necesitar un cambio aprobado con días de antelación.' },
    { id: 'c_pm', q: 'Contacto: jefe de proyecto del cliente', type: 'text', area: 'proyecto', req: true, ph: 'nombre, correo, teléfono' },
    { id: 'c_net', q: 'Contacto: redes (switches, VLANs, DNS)', type: 'text', area: 'proyecto', req: true },
    { id: 'c_sec', q: 'Contacto: seguridad (firewall, proxy, certificados)', type: 'text', area: 'proyecto', req: true },
    { id: 'c_dc', q: 'Contacto: centro de datos (espacio, energía, accesos)', type: 'text', area: 'proyecto', when: (a) => a.deployment === 'hci', req: true },
    { id: 'c_ocp', q: 'Contacto: OpenShift / plataforma', type: 'text', area: 'proyecto' },
    { id: 'c_bkp', q: 'Contacto: backup y almacenamiento', type: 'text', area: 'proyecto', when: (a) => has(a, 'br') || has(a, 'dr') },
  ] },
  { id: 'scope', title: 'Alcance', qs: [
    { id: 'deployment', q: 'Tipo de despliegue', type: 'select', opts: [['hci', 'Fusion HCI (appliance)'], ['sds', 'Fusion SDS (software sobre OpenShift)']], area: 'proyecto', req: true },
    { id: 'version', q: 'Versión de Fusion', type: 'select', opts: 'versions', area: 'proyecto', req: true },
    { id: 'services', q: 'Servicios de Fusion', type: 'multi', opts: Object.entries(SERVICE_LABELS), area: 'proyecto', req: true },
    { id: 'brRole', q: 'Backup & Restore: rol de este clúster', type: 'select', opts: [['hub', 'Hub'], ['spoke', 'Spoke']], area: 'proyecto', when: (a) => has(a, 'br') },
    { id: 'ocpExisting', q: '¿Hay ya un clúster de OpenShift donde instalar Fusion?', type: 'yesno', area: 'ocp', when: (a) => a.deployment === 'sds', req: true },
    { id: 'platform', q: 'Infraestructura de OpenShift', type: 'select', opts: [['baremetal', 'Bare metal'], ['vsphere', 'VMware vSphere'], ['power', 'IBM Power'], ['z', 'IBM Z / LinuxONE'], ['cloud', 'Nube pública'], ['other', 'Otra']], area: 'ocp', when: (a) => a.deployment === 'sds', req: true },
    { id: 'ocpVersion', q: 'Versión de OpenShift (actual o prevista)', type: 'text', area: 'ocp', ph: '4.16', why: 'Se cruza con la matriz de compatibilidad de la versión de Fusion.' },
  ] },
  { id: 'dc', title: 'Centro de datos', when: (a) => a.deployment === 'hci', qs: [
    { id: 'racks', q: 'Racks: ¿racks de IBM o se montan en racks del cliente?', type: 'select', opts: [['ibm', 'Racks de IBM'], ['client', 'Racks del cliente'], ['nose', 'No lo sé']], area: 'dc', req: true },
    { id: 'ru', q: 'Espacio libre (RU) y ubicación de los racks', type: 'text', area: 'dc', when: (a) => a.racks === 'client' },
    { id: 'power', q: 'Alimentación disponible (voltaje, tipo de conector de la PDU, potencia por rack)', type: 'textarea', area: 'dc', req: true, why: 'Hay que confirmarlo con la especificación de la PDU del pedido.' },
    { id: 'powerAB', q: '¿Hay dos circuitos de alimentación independientes (A/B) por rack?', type: 'yesno', area: 'dc', req: true },
    { id: 'cooling', q: 'Refrigeración y disposición (pasillo frío/caliente)', type: 'text', area: 'dc' },
    { id: 'floor', q: 'Carga admitida del suelo y restricciones de peso', type: 'text', area: 'dc' },
    { id: 'delivery', q: 'Entrega: muelle, ascensor, dimensiones de puertas, horario de recepción', type: 'textarea', area: 'dc', req: true, why: 'Un rack montado no siempre cabe por puertas o ascensores estándar.' },
    { id: 'access', q: 'Acceso del equipo de instalación (acreditación, horario, acompañamiento)', type: 'text', area: 'dc', req: true },
    { id: 'cabling', q: 'Cableado hasta los switches del cliente: distancia, tipo (fibra/DAC), ópticas, quién lo aporta', type: 'textarea', area: 'red', req: true },
  ] },
  { id: 'net', title: 'Red', qs: [
    { id: 'cluster', q: 'Nombre del clúster', type: 'text', area: 'red', req: true, ph: 'fusion', why: 'Forma parte de los nombres de la API y de las aplicaciones: api.<clúster>.<dominio>.' },
    { id: 'domain', q: 'Dominio base', type: 'text', area: 'red', req: true, ph: 'cliente.com' },
    { id: 'cidr', q: 'Red (CIDR) para los nodos de OpenShift', type: 'text', area: 'red', req: true, ph: '10.10.10.0/24' },
    { id: 'gw', q: 'Gateway de esa red', type: 'text', area: 'red', req: true },
    { id: 'vlan', q: 'VLAN de esa red', type: 'text', area: 'red', req: true, when: (a) => a.deployment === 'hci' },
    { id: 'vips', q: 'IPs para API VIP e Ingress VIP (o rango reservado)', type: 'text', area: 'red', req: true, when: (a) => a.deployment === 'hci' || a.platform === 'baremetal' || a.platform === 'vsphere' },
    { id: 'mtu', q: 'MTU de la red', type: 'select', opts: [['1500', '1500'], ['9000', '9000 (jumbo)'], ['nose', 'No lo sé']], area: 'red' },
    { id: 'jumboPath', q: '¿Toda la ruta (puertos, port-channel, gateway) admite jumbo frames?', type: 'yesno', area: 'red', when: (a) => a.mtu === '9000' },
    { id: 'dns', q: 'Servidores DNS', type: 'text', area: 'red', req: true, ph: '10.0.0.53, 10.0.0.54' },
    { id: 'dnsCreate', q: '¿Se pueden crear los registros DNS (A, PTR y el comodín *.apps) antes de instalar?', type: 'yesno', area: 'red', req: true },
    { id: 'dnsLead', q: 'Plazo para crear registros DNS', type: 'text', area: 'red', when: (a) => a.dnsCreate === 'si' },
    { id: 'ntp', q: 'Servidores NTP', type: 'text', area: 'red', req: true, ph: '10.0.0.123, 10.0.0.124' },
    { id: 'internalNets', q: 'Redes internas del cliente que ya están en uso y podrían solaparse', type: 'textarea', area: 'red', ph: '10.128.0.0/14, 172.30.0.0/16…', why: 'OpenShift usa por defecto 10.128.0.0/14 (pods) y 172.30.0.0/16 (servicios). Si se solapan con redes del cliente hay que cambiarlas al instalar.' },
    { id: 'uplink', q: 'Velocidad de los uplinks hacia la red del cliente', type: 'select', opts: [['10', '10 GbE'], ['25', '25 GbE'], ['40', '40 GbE'], ['100', '100 GbE'], ['nose', 'No lo sé']], area: 'red', when: (a) => a.deployment === 'hci', req: true },
    { id: 'mlag', q: '¿Los switches del cliente admiten MLAG/vPC y LACP?', type: 'yesno', area: 'red', when: (a) => a.deployment === 'hci', req: true },
    { id: 'switches', q: 'Modelo de los switches del cliente', type: 'text', area: 'red', when: (a) => a.deployment === 'hci' },
    { id: 'mgmt', q: 'Red de gestión para BMC y switches (CIDR, gateway, VLAN), si se quiere acceso desde la red del cliente', type: 'text', area: 'red', when: (a) => a.deployment === 'hci' },
    { id: 'extraVlans', q: 'VLANs adicionales (máquinas virtuales, backup, NFS…)', type: 'textarea', area: 'red' },
  ] },
  { id: 'sec', title: 'Seguridad', qs: [
    { id: 'internet', q: 'Salida a internet desde el clúster', type: 'select', opts: [['direct', 'Directa'], ['proxy', 'A través de proxy'], ['airgap', 'Sin salida (air-gapped)'], ['nose', 'No lo sé']], area: 'seg', req: true },
    { id: 'proxy', q: 'URL del proxy', type: 'text', area: 'seg', ph: 'http://proxy.cliente.com:8080', when: (a) => a.internet === 'proxy', req: true },
    { id: 'proxyTls', q: '¿El proxy inspecciona TLS (rompe y vuelve a cifrar el tráfico)?', type: 'yesno', area: 'seg', when: (a) => a.internet === 'proxy', req: true },
    { id: 'registry', q: 'Registry espejo para las imágenes (URL)', type: 'text', area: 'seg', when: (a) => a.internet === 'airgap', req: true, ph: 'registry.cliente.com:5000' },
    { id: 'firewall', q: '¿Se pueden abrir los destinos de salida que piden OpenShift e IBM (cp.icr.io, registry.redhat.io, quay.io…)?', type: 'yesno', area: 'seg', when: (a) => a.internet !== 'airgap', req: true },
    { id: 'fwLead', q: 'Plazo para cambios de firewall', type: 'text', area: 'seg' },
    { id: 'ca', q: '¿Hay una CA corporativa que se deba añadir como de confianza?', type: 'yesno', area: 'seg' },
    { id: 'certs', q: '¿Certificados propios para la API y las aplicaciones (*.apps)?', type: 'yesno', area: 'seg' },
    { id: 'idp', q: 'Proveedor de identidad para OpenShift', type: 'select', opts: [['ldap', 'LDAP / Active Directory'], ['oidc', 'OIDC / SSO'], ['htpasswd', 'Usuarios locales'], ['nose', 'No lo sé']], area: 'seg' },
    { id: 'fips', q: '¿Requisitos de cumplimiento (FIPS, cifrado en reposo, normativa)?', type: 'textarea', area: 'seg', why: 'FIPS en OpenShift se decide al instalar y no se puede activar después.' },
    { id: 'remote', q: 'Acceso remoto del consultor', type: 'select', opts: [['vpn', 'VPN'], ['vdi', 'VDI / escritorio remoto'], ['bastion', 'Bastión / jump host'], ['onsite', 'Solo presencial'], ['none', 'Ninguno']], area: 'seg', req: true },
    { id: 'collector', q: '¿Se permite ejecutar un script de solo lectura (oc get) para recoger datos del clúster?', type: 'yesno', area: 'seg' },
  ] },
  { id: 'stor', title: 'Almacenamiento', qs: [
    { id: 'usableGdp', q: 'Capacidad útil necesaria en Global Data Platform (TiB)', type: 'number', area: 'alm', when: (a) => has(a, 'gdp'), req: true },
    { id: 'usableDf', q: 'Capacidad útil necesaria en Data Foundation (TiB)', type: 'number', area: 'alm', when: (a) => has(a, 'df'), req: true },
    { id: 'growth', q: 'Crecimiento previsto (%) en el horizonte del proyecto', type: 'number', area: 'alm' },
    { id: 'workloads', q: 'Cargas que usarán el almacenamiento (bases de datos, VMs, IA, ficheros…)', type: 'textarea', area: 'alm' },
    { id: 's3', q: 'Destino de backup (S3): tipo y endpoint', type: 'text', area: 'alm', when: (a) => has(a, 'br'), req: true, ph: 'IBM COS, MinIO, AWS S3… https://s3.cliente.com' },
    { id: 's3Cert', q: '¿El S3 usa un certificado firmado por una CA interna?', type: 'yesno', area: 'alm', when: (a) => has(a, 'br') },
    { id: 'retention', q: 'Retención y frecuencia de backup', type: 'text', area: 'alm', when: (a) => has(a, 'br') },
    { id: 'apps', q: 'Aplicaciones / namespaces a proteger', type: 'textarea', area: 'alm', when: (a) => has(a, 'br') || has(a, 'dr') },
    { id: 'drSite', q: 'Sitio secundario: ubicación, latencia y ancho de banda entre sitios', type: 'textarea', area: 'red', when: (a) => has(a, 'dr'), req: true, why: 'El tipo de DR posible depende de la latencia entre sitios: confírmalo con la documentación de la versión.' },
    { id: 'rpo', q: 'RPO / RTO objetivo', type: 'text', area: 'alm', when: (a) => has(a, 'dr') || has(a, 'br') },
  ] },
  { id: 'ops', title: 'Soporte', qs: [
    { id: 'pullSecret', q: '¿Está disponible el pull secret de Red Hat?', type: 'yesno', area: 'ocp', req: true, when: (a) => a.deployment === 'hci' || a.ocpExisting !== 'si' },
    { id: 'entitlement', q: '¿Está disponible la entitlement key de IBM (cp.icr.io)?', type: 'yesno', area: 'ops', req: true },
    { id: 'icn', q: 'Número de cliente IBM (ICN) para soporte', type: 'text', area: 'ops' },
    { id: 'callhome', q: '¿Se permite Call Home hacia IBM?', type: 'yesno', area: 'ops', when: (a) => a.deployment === 'hci' },
    { id: 'smtp', q: 'Servidor SMTP para alertas', type: 'text', area: 'ops' },
    { id: 'syslog', q: 'Monitorización existente (syslog, SNMP, Prometheus externo, SIEM)', type: 'text', area: 'ops' },
    { id: 'handover', q: 'Quién operará la plataforma y formación necesaria', type: 'text', area: 'ops' },
    { id: 'notes', q: 'Otras observaciones', type: 'textarea', area: 'proyecto' },
  ] },
];

export const has = (a, s) => String(a.services || '').split(',').includes(s);
const list = (s) => String(s || '').split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
const filled = (v) => v != null && String(v).trim() !== '';

export function newSurvey(clientId = null, target = null) {
  return { id: uid(), clientId, name: 'Cuestionario de sitio', created: Date.now(), updated: Date.now(), answers: { deployment: 'hci', version: target || '', services: 'gdp,br', brRole: 'hub' } };
}

/** Secciones y preguntas visibles con las respuestas actuales. */
export function visible(a) {
  return SECTIONS.filter((s) => !s.when || s.when(a)).map((s) => ({ ...s, qs: s.qs.filter((q) => !q.when || q.when(a)) })).filter((s) => s.qs.length);
}

export function optionsOf(q, versions) { return q.opts === 'versions' ? versions.map((v) => [v, v]) : q.opts || (q.type === 'yesno' ? YN : null); }

/** Texto legible de una respuesta (para Excel y resúmenes). */
export function display(q, v, versions = []) {
  if (!filled(v)) return '';
  const o = optionsOf(q, versions);
  if (q.type === 'multi') return String(v).split(',').filter(Boolean).map((x) => (o.find((p) => p[0] === x)?.[1] || x)).join(', ');
  if (o) return o.find((p) => p[0] === String(v))?.[1] || String(v);
  return String(v);
}

/** Respuesta escrita por el cliente (Excel) → valor interno. Devuelve null si no encaja con las opciones. */
export function parseAnswer(q, text, versions = []) {
  const t = String(text ?? '').trim();
  if (!t) return '';
  const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  const o = optionsOf(q, versions);
  const pick = (x) => {
    const n = norm(x);
    if (q.type === 'yesno') { if (/^(s|si|yes|y)$/.test(n)) return 'si'; if (/^(no|n)$/.test(n)) return 'no'; if (/no (lo )?se|n\/?s|\?/.test(n)) return 'nose'; }
    const m = o.find(([v, l]) => norm(v) === n || norm(l) === n) || o.find(([, l]) => norm(l).startsWith(n) || n.startsWith(norm(l).split(' (')[0]));
    return m ? m[0] : null;
  };
  if (q.type === 'multi') { const vs = t.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean).map(pick); return vs.every((x) => x) ? [...new Set(vs)].join(',') : null; }
  if (o) return pick(t);
  if (q.type === 'number') { const n = +t.replace(',', '.').replace(/[^\d.]/g, ''); return Number.isFinite(n) && /\d/.test(t) ? String(n) : null; }
  return t;
}

/** Progreso, pendientes y alertas. */
export function evaluate(sv, matrix) {
  const a = sv.answers;
  const secs = visible(a);
  const all = secs.flatMap((s) => s.qs.map((q) => ({ ...q, section: s.title })));
  const answered = all.filter((q) => filled(a[q.id]));
  const pendingReq = all.filter((q) => q.req && !filled(a[q.id]));
  const flags = []; // { status: fail|warn|info, q, title, detail }
  const F = (status, q, title, detail = '') => flags.push({ status, q, title, detail });
  const hci = a.deployment === 'hci';
  const net = hci && a.version ? spec(matrix, a.version, 'hci').network : null;
  const sp = a.version ? spec(matrix, a.version, a.deployment || 'sds') : null;

  // Respuestas que bloquean o retrasan
  if (a.dnsCreate === 'no') F('fail', 'dnsCreate', 'No se pueden crear los registros DNS', 'La instalación necesita los registros de la API y el comodín *.apps resolviendo antes de empezar.');
  if (a.internet === 'airgap' && !filled(a.registry)) F('fail', 'registry', 'Air-gapped sin registry espejo', 'Hace falta un registry en la red del cliente con las imágenes de OpenShift y Fusion replicadas.');
  if (a.internet === 'airgap') F('info', 'internet', 'Instalación air-gapped', 'Prevé tiempo y espacio para replicar las imágenes (oc-mirror) y el transporte del contenido al registry.');
  if (a.firewall === 'no') F('fail', 'firewall', 'No se pueden abrir los destinos de salida', 'Sin acceso a los registries hay que plantear una instalación air-gapped con registry espejo.');
  if (a.proxyTls === 'si') F('warn', 'proxyTls', 'Proxy con inspección TLS', 'Hay que añadir su CA como de confianza en el clúster o excluir los registries de la inspección; si no, fallan las descargas de imágenes.');
  if (a.pullSecret === 'no') F('fail', 'pullSecret', 'Falta el pull secret de Red Hat', 'Se descarga desde console.redhat.com con la cuenta del cliente.');
  if (a.entitlement === 'no') F('fail', 'entitlement', 'Falta la entitlement key de IBM', 'Se obtiene en My IBM (Container software library) con la cuenta que tiene la licencia.');
  if (a.powerAB === 'no') F('warn', 'powerAB', 'Sin alimentación redundante A/B', 'Un solo circuito es un punto único de fallo para todo el rack.');
  if (a.mtu === '9000' && a.jumboPath === 'no') F('fail', 'jumboPath', 'MTU 9000 sin jumbo frames en toda la ruta', 'Usa MTU 1500 o pide que se habiliten jumbo frames en todos los saltos.');
  if (a.mtu === '9000' && a.jumboPath === 'nose') F('warn', 'jumboPath', 'Jumbo frames sin confirmar', 'Un MTU que no coincide en toda la ruta da fallos intermitentes difíciles de diagnosticar.');
  if (hci && a.mlag === 'no') F('warn', 'mlag', 'Switches del cliente sin MLAG/vPC o LACP', 'Revisa con la guía de red de HCI cómo conectar los uplinks en ese caso.');
  if (a.remote === 'none') F('warn', 'remote', 'Sin acceso remoto para el consultor', 'Todo el trabajo y la recogida de datos tendrá que ser presencial.');
  if (a.ocpExisting === 'no' && a.deployment === 'sds') F('info', 'ocpExisting', 'Hay que instalar OpenShift antes', 'Incluye la instalación de OpenShift en el plan y en el esfuerzo.');
  if (a.collector === 'no') F('info', 'collector', 'No se permite el collector', 'El preflight y el health check tendrán que hacerse con la información que entregue el cliente.');
  if (filled(a.fips) && /fips/i.test(a.fips)) F('warn', 'fips', 'FIPS', 'Confirma que la versión de Fusion y los servicios elegidos lo soportan, y actívalo al instalar OpenShift.');

  // Formatos de red
  const c = filled(a.cidr) ? parseCidr(a.cidr) : null;
  if (filled(a.cidr) && !c) F('fail', 'cidr', 'CIDR no válido', a.cidr);
  if (filled(a.gw) && !isIp(a.gw)) F('fail', 'gw', 'Gateway no válido', a.gw);
  if (filled(a.domain) && !isDomain(a.domain)) F('fail', 'domain', 'Dominio no válido', a.domain);
  if (filled(a.cluster) && !isLabel(a.cluster)) F('fail', 'cluster', 'Nombre de clúster no válido', 'Solo minúsculas, números y guiones; sin puntos.');
  const dns = list(a.dns), ntp = list(a.ntp);
  if (dns.some((d) => !isIp(d))) F('warn', 'dns', 'Servidores DNS', 'Indica las IPs, no nombres.');
  if (filled(a.dns) && dns.length === 1) F('warn', 'dns', 'Un solo servidor DNS', 'Recomendable un segundo servidor.');
  if (net && /nunca 2/i.test(net.ntp_servers_note || '') && ntp.length === 2) F('fail', 'ntp', 'Número de servidores NTP', `HCI ${a.version}: ${net.ntp_servers_note}.`);
  else if (filled(a.ntp) && ntp.length === 1) F('warn', 'ntp', 'Un solo servidor NTP', 'Es un punto único de fallo para la sincronización del reloj.');
  if (net?.vlans_reserved?.length && filled(a.vlan)) {
    const reserved = net.vlans_reserved.map((x) => String(x).split('-').map(Number));
    const vl = [a.vlan, ...list(a.extraVlans).filter((x) => /^\d{1,4}$/.test(x))].map(Number);
    const hit = vl.filter((v) => reserved.some(([lo, hi]) => v >= lo && v <= (hi || lo)));
    if (hit.length) F('fail', 'vlan', 'VLAN reservada por HCI', `${[...new Set(hit)].join(', ')} está en los rangos reservados de HCI ${a.version} (${net.vlans_reserved.join(', ')}).`);
  }
  const inner = list(a.internalNets).map((x) => parseCidr(x)).filter(Boolean);
  for (const [name, def] of [['pods', '10.128.0.0/14'], ['servicios', '172.30.0.0/16']]) {
    const d = parseCidr(def);
    const hit = inner.filter((x) => overlaps(x, d));
    if (hit.length) F('warn', 'internalNets', `Solape con la red de ${name} por defecto de OpenShift`, `${hit.map((x) => x.cidr || `${x.network}/${x.prefix}`).join(', ')} se solapa con ${def}: hay que elegir otra al instalar.`);
  }
  if (c) for (const def of ['10.128.0.0/14', '172.30.0.0/16']) if (overlaps(c, parseCidr(def))) F('fail', 'cidr', 'La red de nodos se solapa con OpenShift', `${a.cidr} se solapa con ${def} (red interna por defecto).`);

  // Matriz
  if (sp && a.version && !sp.exists) F('warn', 'version', 'Versión sin datos en la matriz', `No hay datos de Fusion ${a.version} ${String(a.deployment).toUpperCase()}.`);
  if (sp?.servicesSupported) {
    const un = list(a.services).filter((s) => !sp.servicesSupported.includes(s));
    if (un.length) F('fail', 'services', 'Servicio no soportado en esta versión', `${un.map((s) => SERVICE_LABELS[s] || s).join(', ')} no está soportado en ${String(a.deployment).toUpperCase()} ${a.version} según la matriz.`);
  }
  if (has(a, 'cas') && hci) F('info', 'services', 'Content Aware Storage', 'Necesita nodos con GPU: inclúyelos en el pedido y en el sizing.');

  // Plazo
  if (filled(a.date)) {
    const days = Math.round((new Date(a.date) - Date.now()) / 864e5);
    const blockers = pendingReq.length + flags.filter((f) => f.status === 'fail').length;
    if (days >= 0 && days < 21 && blockers) F('warn', 'date', `Faltan ${days} días para la instalación`, `Hay ${blockers} punto(s) bloqueante(s) o sin responder. DNS, firewall y entrega suelen necesitar más plazo.`);
  }

  const qById = Object.fromEntries(all.map((q) => [q.id, q]));
  flags.forEach((f) => { f.section = qById[f.q]?.section || ''; f.area = qById[f.q]?.area || ''; });
  const bySection = secs.map((s) => ({ id: s.id, title: s.title, total: s.qs.length, done: s.qs.filter((q) => filled(a[q.id])).length,
    fails: flags.filter((f) => f.status === 'fail' && s.qs.some((q) => q.id === f.q)).length, pending: s.qs.filter((q) => q.req && !filled(a[q.id])).length }));
  const score = all.length ? Math.round(100 * answered.length / all.length) : 0;
  const ready = !pendingReq.length && !flags.some((f) => f.status === 'fail');
  return { secs, all, answered, pendingReq, flags, bySection, score, ready };
}

// ================================================================ exportaciones

/** Excel para enviar al cliente: columnas fijas (el import lee ID y Respuesta). */
export function sheets(sv, ev, versions) {
  const a = sv.answers;
  return [
    { name: 'Cuestionario', rows: [['ID', 'Sección', 'Pregunta', 'Respuesta', 'Opciones válidas', 'Obligatoria', 'Responde', 'Por qué lo pedimos'],
      ...ev.all.map((q) => [q.id, q.section, q.q, display(q, a[q.id], versions), (optionsOf(q, versions) || []).map((o) => o[1]).join(' / ') + (q.type === 'multi' ? ' (varias, separadas por comas)' : ''), q.req ? 'Sí' : '', AREAS[q.area] || '', q.why || ''])],
      widths: [12, 22, 60, 40, 36, 11, 24, 60] },
    { name: 'Alertas', rows: [['Estado', 'Sección', 'Tema', 'Detalle'], ...ev.flags.map((f) => [{ fail: 'Bloqueante', warn: 'Aviso', info: 'Info' }[f.status], f.section, f.title, f.detail])] },
    { name: 'Instrucciones', rows: [['Cómo rellenarlo'],
      ['Escribe la respuesta en la columna "Respuesta". No cambies la columna ID: se usa para importar las respuestas.'],
      ['Si hay opciones válidas, usa una de ellas. Para "Sí / No" vale Sí, No o No lo sé.'],
      ['Las preguntas obligatorias hacen falta antes de la fecha de instalación. Si no sabes una respuesta, indica quién puede darla.'],
      [`Generado el ${new Date().toLocaleDateString('es-ES')} · ${sv.name}`]], widths: [120] },
  ];
}

/** Pendientes agrupados por área, para enviar por correo. */
export function pendingMail(sv, ev) {
  const a = sv.answers;
  const pend = ev.all.filter((q) => !filled(a[q.id]));
  const out = [`Asunto: ${a.client || 'Cliente'} · IBM Storage Fusion · información pendiente para la instalación`, '',
    'Hola,', '', `Para preparar la instalación de IBM Storage Fusion${a.date ? ` prevista para el ${new Date(a.date).toLocaleDateString('es-ES')}` : ''} necesitamos la siguiente información. Las marcadas con (*) son imprescindibles antes de empezar.`, ''];
  for (const [k, label] of Object.entries(AREAS)) {
    const qs = pend.filter((q) => q.area === k);
    if (!qs.length) continue;
    out.push(`## ${label}`);
    qs.forEach((q) => out.push(`- ${q.q}${q.req ? ' (*)' : ''}${q.why ? `\n  ${q.why}` : ''}`));
    out.push('');
  }
  const fails = ev.flags.filter((f) => f.status === 'fail');
  if (fails.length) { out.push('## Puntos a resolver'); fails.forEach((f) => out.push(`- ${f.title}: ${f.detail}`)); out.push(''); }
  out.push('Gracias,');
  return out.join('\n');
}

/** Vuelca las respuestas en un plan de red HCI nuevo (devuelve campos para newPlan). */
export function toNetplan(a) {
  const p = {};
  if (filled(a.cluster)) p.cluster = a.cluster.trim().toLowerCase();
  if (filled(a.domain)) p.domain = a.domain.trim().toLowerCase();
  if (filled(a.version)) p.version = a.version;
  const m = {};
  if (parseCidr(a.cidr || '')) m.cidr = a.cidr.trim();
  if (isIp(a.gw || '')) m.gw = a.gw.trim();
  if (/^\d{1,4}$/.test(String(a.vlan || '').trim())) m.vlan = String(a.vlan).trim();
  if (a.mtu === '1500' || a.mtu === '9000') m.mtu = +a.mtu;
  const vips = list(a.vips).filter(isIp);
  if (vips[0]) m.apiVip = vips[0];
  if (vips[1]) m.ingressVip = vips[1];
  p.machine = m;
  if (filled(a.dns)) p.dns = list(a.dns).join(', ');
  if (filled(a.ntp)) p.ntp = list(a.ntp).join(', ');
  if (a.internet === 'proxy' && filled(a.proxy)) p.proxy = a.proxy.trim();
  if (a.internet === 'airgap' && filled(a.registry)) p.registry = a.registry.trim();
  if (['10', '25', '40', '100'].includes(a.uplink)) p.uplink = { speed: a.uplink, mlag: a.mlag !== 'no' };
  return p;
}

/** Campos para la calculadora de sizing. */
export function toSizing(a) {
  const s = { version: a.version, deployment: a.deployment || 'sds', services: list(a.services), brRole: a.brRole || 'hub', power: a.platform === 'power' };
  if (filled(a.usableGdp)) s.usableGdp = +a.usableGdp;
  if (filled(a.usableDf)) s.usableDf = +a.usableDf;
  if (filled(a.growth)) s.growthPct = +a.growth;
  return s;
}
