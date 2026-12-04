// Planificador de red de Fusion HCI: a partir de rangos, VLANs y dominio genera el plan de IPs,
// los registros DNS (A/PTR), el checklist para el equipo de red y los comandos de verificación.
// Los valores por defecto son orientativos: valida nombres de nodo, roles y puertos con la guía
// de planificación de HCI de la versión que se instala.
import { ipToInt, intToIp, parseCidr, inCidr, overlaps, ptrName, reverseZone, maskStr, isIp, isLabel, isDomain } from '../core/ipv4.js';
import { uid } from '../core/store.js';

export const ROLES = {
  control: { label: 'Control + worker', short: 'control' },
  compute: { label: 'Compute-storage', short: 'compute' },
  gpu: { label: 'GPU', short: 'gpu' },
  afm: { label: 'AFM (Active File Mgmt)', short: 'afm' },
};

export function newPlan(clientId = null, name = 'Plan de red HCI') {
  return {
    id: uid(), clientId, name, created: Date.now(), updated: Date.now(),
    cluster: 'fusion', domain: 'cliente.example.com',
    hostTpl: '{role}-{rack}-ru{ru}',
    racks: [{ control: 3, compute: 3, gpu: 0, afm: 0, startRu: 2 }],
    nodes: [],
    machine: { cidr: '10.10.10.0/24', gw: '10.10.10.1', vlan: '100', mtu: 9000, start: '', apiVip: '', ingressVip: '', reserved: '' },
    bmc: { enabled: false, cidr: '', gw: '', vlan: '', start: '', switches: 2 },
    extras: [],
    clusterNet: '10.128.0.0/14', serviceNet: '172.30.0.0/16',
    dns: '', ntp: '', proxy: '', registry: '',
    uplink: { speed: '100', ports: 2, mlag: true },
    checks: {},
  };
}

/** Genera la lista de nodos desde la definición de racks (sustituye la lista actual). */
export function generateNodes(plan) {
  const nodes = [];
  plan.racks.forEach((r, i) => {
    let ru = +r.startRu || 1;
    for (const role of ['control', 'compute', 'gpu', 'afm']) {
      for (let k = 0; k < (+r[role] || 0); k++) nodes.push({ role, rack: i + 1, ru: ru++, host: '', ip: '', bmcIp: '' });
    }
  });
  return nodes;
}

const hostOf = (plan, n) => (n.host || plan.hostTpl.replace('{role}', ROLES[n.role]?.short || n.role).replace('{rack}', n.rack).replace('{ru}', n.ru)).toLowerCase();
const list = (s) => String(s || '').split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);

/** Rango "a-b" o IP suelta → conjunto de enteros */
function reservedSet(s) {
  const out = new Set();
  for (const tok of list(s)) {
    const [a, b] = tok.split('-');
    const ia = ipToInt(a); let ib = b ? ipToInt(b.includes('.') ? b : a.replace(/\d+$/, b)) : ia;
    if (ia == null || ib == null) continue;
    if (ib - ia > 4096) ib = ia + 4096;
    for (let n = ia; n <= ib; n++) out.add(n);
  }
  return out;
}

/** Asignador secuencial de IPs libres dentro de un CIDR */
function allocator(c, startIp, used) {
  let cur = Math.max(c.first, ipToInt(startIp) ?? c.first);
  return () => { while (cur <= c.last && used.has(cur)) cur++; if (cur > c.last) return null; used.add(cur); return intToIp(cur++); };
}

/** Calcula el plan completo (no modifica la entrada). */
export function compute(plan, net = null) {
  const checks = [];
  const add = (status, title, detail = '') => checks.push({ status, title, detail });
  const fqdnBase = `${plan.cluster}.${plan.domain}`.replace(/\.$/, '');
  const m = plan.machine;
  const mc = parseCidr(m.cidr);
  const bc = plan.bmc.enabled ? parseCidr(plan.bmc.cidr) : null;

  // ---- identidad
  if (!isLabel(plan.cluster)) add('fail', 'Nombre del clúster', 'Debe ser una etiqueta DNS: minúsculas, números y guiones, sin empezar ni acabar en guion.');
  if (!isDomain(plan.domain)) add('fail', 'Dominio base', `"${plan.domain}" no es un dominio válido.`);

  // ---- red de máquinas
  if (!mc) add('fail', 'Red de OpenShift (machine network)', 'CIDR no válido. Formato: 10.10.10.0/24');
  else {
    if (!mc.aligned) add('warn', 'Red de OpenShift', `El CIDR no está alineado; se usa ${mc.cidr}.`);
    if (!isIp(m.gw)) add('fail', 'Gateway', 'Falta el gateway o no es una IP.');
    else if (!inCidr(m.gw, mc)) add('fail', 'Gateway', `${m.gw} no está dentro de ${mc.cidr}.`);
  }
  const vlanOk = (v) => v === '' || (/^\d+$/.test(v) && +v >= 1 && +v <= 4094);
  if (!vlanOk(String(m.vlan))) add('fail', 'VLAN de OpenShift', 'Debe estar entre 1 y 4094 (o vacía si va sin etiquetar).');

  const used = new Set();
  const gwInt = ipToInt(m.gw); if (gwInt != null) used.add(gwInt);
  if (mc) { used.add(mc.net); used.add(mc.bcast); }
  reservedSet(m.reserved).forEach((n) => used.add(n));
  // IPs fijadas a mano (VIPs y nodos) se reservan antes de asignar automáticamente
  const manual = [m.apiVip, m.ingressVip, ...plan.nodes.map((n) => n.ip)].filter(isIp);
  manual.forEach((ip) => used.add(ipToInt(ip)));
  // Por defecto se empieza en .10 (deja las primeras IPs para gateway y equipos de red) si la red es /27 o mayor
  const next = mc ? allocator(mc, m.start || intToIp(mc.size >= 32 ? mc.first + 9 : mc.first), used) : () => null;

  const apiVip = isIp(m.apiVip) ? m.apiVip : next();
  const ingressVip = isIp(m.ingressVip) ? m.ingressVip : next();
  const rows = [];
  for (const n of plan.nodes) {
    const host = hostOf(plan, n);
    rows.push({ ...n, host, fqdn: `${host}.${fqdnBase}`, ip: isIp(n.ip) ? n.ip : next(), auto: !isIp(n.ip) });
  }

  // ---- BMC / gestión
  const bmcRows = [];
  if (plan.bmc.enabled) {
    if (!bc) add('fail', 'Red de gestión (BMC)', 'CIDR no válido.');
    else {
      if (plan.bmc.gw && !inCidr(plan.bmc.gw, bc)) add('fail', 'Gateway de gestión', `${plan.bmc.gw} no está en ${bc.cidr}.`);
      const bu = new Set([bc.net, bc.bcast, ipToInt(plan.bmc.gw)].filter((x) => x != null));
      plan.nodes.map((n) => n.bmcIp).filter(isIp).forEach((ip) => bu.add(ipToInt(ip)));
      const bn = allocator(bc, plan.bmc.start || intToIp(bc.size >= 32 ? bc.first + 9 : bc.first), bu);
      rows.forEach((r) => { r.bmc = isIp(r.bmcIp) ? r.bmcIp : bn(); r.bmcFqdn = `${r.host}-bmc.${fqdnBase}`; });
      for (let rk = 1; rk <= Math.max(1, plan.racks.length); rk++) for (let s = 1; s <= (+plan.bmc.switches || 0); s++) bmcRows.push({ name: `sw-${rk}-${s}`, fqdn: `sw-${rk}-${s}.${fqdnBase}`, rack: rk, ip: bn() });
      if (!vlanOk(String(plan.bmc.vlan))) add('fail', 'VLAN de gestión', 'Debe estar entre 1 y 4094.');
      const lost = rows.filter((r) => !r.bmc).length + bmcRows.filter((r) => !r.ip).length;
      if (lost) add('fail', 'Capacidad de la red de gestión', `Faltan ${lost} IPs en ${bc.cidr}.`);
      else add('ok', 'Red de gestión (BMC)', `${rows.length + bmcRows.length} IPs asignadas en ${bc.cidr}${plan.bmc.vlan ? ` · VLAN ${plan.bmc.vlan}` : ''}.`);
    }
  }

  // ---- capacidad y coherencia
  if (mc) {
    const missing = rows.filter((r) => !r.ip).length + (apiVip ? 0 : 1) + (ingressVip ? 0 : 1);
    if (missing) add('fail', 'Capacidad de la red de OpenShift', `No hay IPs suficientes: faltan ${missing}. Amplía el CIDR o revisa el inicio del rango y las reservas.`);
    else {
      const free = mc.last - mc.first + 1 - [...used].filter((n) => n >= mc.first && n <= mc.last).length;
      add(free < rows.length ? 'warn' : 'ok', 'Capacidad de la red de OpenShift', `${rows.length} nodos + 2 VIPs en ${mc.cidr} (${mc.last - mc.first + 1} usables). Quedan ~${Math.max(0, free)} libres para ampliar${free < rows.length ? ': poco margen para crecer' : ''}.`);
    }
    for (const [lbl, ip] of [['API VIP', apiVip], ['Ingress VIP', ingressVip]]) {
      if (ip && !inCidr(ip, mc)) add('fail', lbl, `${ip} no está en ${mc.cidr}.`);
      if (ip && ip === m.gw) add('fail', lbl, 'Coincide con el gateway.');
    }
    rows.filter((r) => r.ip && !inCidr(r.ip, mc)).forEach((r) => add('fail', `IP de ${r.host}`, `${r.ip} no está en ${mc.cidr}.`));
  }
  if (apiVip && apiVip === ingressVip) add('fail', 'VIPs', 'API e Ingress deben ser IPs distintas.');

  // ---- duplicados
  const all = [['API VIP', apiVip], ['Ingress VIP', ingressVip], ['Gateway', m.gw], ...rows.map((r) => [r.host, r.ip]), ...rows.map((r) => [`${r.host}-bmc`, r.bmc]), ...bmcRows.map((r) => [r.name, r.ip])].filter(([, ip]) => ip);
  const seen = new Map();
  for (const [who, ip] of all) { if (seen.has(ip)) add('fail', 'IP duplicada', `${ip} asignada a ${seen.get(ip)} y a ${who}.`); else seen.set(ip, who); }
  const hosts = new Map();
  for (const r of rows) { if (hosts.has(r.host)) add('fail', 'Hostname duplicado', `${r.host} (rack ${r.rack} RU ${r.ru} y rack ${hosts.get(r.host).rack} RU ${hosts.get(r.host).ru}).`); else hosts.set(r.host, r); }
  rows.filter((r) => !isLabel(r.host)).forEach((r) => add('fail', 'Hostname no válido', `"${r.host}": solo minúsculas, números y guiones (máx. 63).`));
  rows.filter((r) => r.fqdn.length > 253).forEach((r) => add('fail', 'FQDN demasiado largo', r.fqdn));

  // ---- nodos
  const ctl = rows.filter((r) => r.role === 'control').length;
  if (!rows.length) add('fail', 'Nodos', 'Genera la lista de nodos desde la definición de racks.');
  else if (ctl !== 3) add('warn', 'Nodos de control', `Hay ${ctl}; OpenShift necesita exactamente 3 nodos de control plane.`);
  else add('ok', 'Nodos', `${rows.length} nodos (${Object.keys(ROLES).map((k) => [k, rows.filter((r) => r.role === k).length]).filter(([, n]) => n).map(([k, n]) => `${n} ${ROLES[k].short}`).join(', ')}) en ${plan.racks.length} rack(s).`);
  const ru = new Map();
  rows.forEach((r) => { const k = `${r.rack}/${r.ru}`; if (ru.has(k)) add('warn', 'Posición en rack repetida', `Rack ${r.rack} RU ${r.ru}: ${ru.get(k)} y ${r.host}.`); else ru.set(k, r.host); });

  // ---- solapes entre redes
  const nets = [['OpenShift (machine)', mc], ['Gestión (BMC)', bc], ['Red de pods (clusterNetwork)', parseCidr(plan.clusterNet)], ['Red de servicios (serviceNetwork)', parseCidr(plan.serviceNet)],
    ...plan.extras.map((e) => [`VLAN adicional ${e.name || e.vlan}`, parseCidr(e.cidr)])];
  if (!parseCidr(plan.clusterNet)) add('fail', 'clusterNetwork', 'CIDR no válido.');
  if (!parseCidr(plan.serviceNet)) add('fail', 'serviceNetwork', 'CIDR no válido.');
  let ovl = 0;
  for (let i = 0; i < nets.length; i++) for (let j = i + 1; j < nets.length; j++) {
    if (overlaps(nets[i][1], nets[j][1])) { ovl++; add('fail', 'Redes solapadas', `${nets[i][0]} (${nets[i][1].cidr}) se solapa con ${nets[j][0]} (${nets[j][1].cidr}).`); }
  }
  if (!ovl && mc) add('ok', 'Solapes entre redes', 'Ninguna red se solapa con otra (incluidas las redes internas de pods y servicios).');
  const vlans = [m.vlan, plan.bmc.enabled ? plan.bmc.vlan : '', ...plan.extras.map((e) => e.vlan)].map(String).filter(Boolean);
  const dupV = vlans.filter((v, i) => vlans.indexOf(v) !== i);
  if (dupV.length) add('fail', 'VLAN repetida', `La VLAN ${[...new Set(dupV)].join(', ')} se usa en más de una red.`);
  plan.extras.forEach((e) => {
    if (!vlanOk(String(e.vlan)) || !e.vlan) add('fail', `VLAN adicional ${e.name || ''}`, 'VLAN entre 1 y 4094 obligatoria.');
    if (e.cidr && !parseCidr(e.cidr)) add('fail', `VLAN adicional ${e.name || e.vlan}`, 'CIDR no válido.');
  });

  // ---- servicios
  const dns = list(plan.dns), ntp = list(plan.ntp);
  if (!dns.length) add('fail', 'Servidores DNS', 'Indica al menos un servidor DNS del cliente.');
  else if (dns.some((d) => !isIp(d))) add('fail', 'Servidores DNS', 'Deben ser IPs.');
  else add(dns.length < 2 ? 'warn' : 'ok', 'Servidores DNS', dns.length < 2 ? 'Solo hay uno: recomendable un segundo servidor.' : dns.join(', '));
  if (!ntp.length) add('fail', 'Servidores NTP', 'Indica al menos un servidor NTP: Ceph/Scale y los backups S3 fallan con desfases de reloj.');
  else if (/nunca 2/i.test(net?.ntp_servers_note || '')) { if (ntp.length !== 2) add('ok', 'Servidores NTP', `${ntp.join(', ')} (HCI: ${net.ntp_servers_note})`); }
  else add(ntp.length < 2 ? 'warn' : 'ok', 'Servidores NTP', ntp.length < 2 ? 'Solo hay uno: recomendable dos o más.' : ntp.join(', '));
  if (+m.mtu !== 1500 && +m.mtu !== 9000) add('warn', 'MTU', `MTU ${m.mtu}: lo habitual es 1500 o 9000 (jumbo). Confírmalo con el equipo de red.`);
  if (+m.mtu === 9000) add('info', 'MTU 9000', 'Toda la ruta del cliente (puertos, port-channel y SVI/gateway) debe admitir jumbo frames (normalmente 9216 en el switch).');

  // ---- reglas de red de HCI documentadas en la matriz para la versión elegida
  if (net) {
    const reserved = (net.vlans_reserved || []).map((x) => String(x).split('-').map(Number));
    const hit = vlans.filter((v) => reserved.some(([a, b]) => +v >= a && +v <= (b || a)));
    if (hit.length) add('fail', 'VLAN reservada por HCI', `La VLAN ${[...new Set(hit)].join(', ')} está reservada (${net.vlans_reserved.join(', ')}).`);
    else if (reserved.length) add('ok', 'VLANs reservadas por HCI', `Ninguna VLAN del plan está en los rangos reservados (${net.vlans_reserved.join(', ')}).`);
    if (/nunca 2/i.test(net.ntp_servers_note || '') && ntp.length === 2) add('fail', 'Número de servidores NTP', `HCI: ${net.ntp_servers_note}.`);
    if (net.vlans_required?.length) add('info', 'VLANs que pide HCI', net.vlans_required.join(' · '));
    if (net.dns_notes) add('info', 'DNS en HCI', net.dns_notes);
    if (net.dns_records?.some((d) => /bootstrap|servicenode/.test(d))) add('info', 'Registros DNS adicionales', `La guía de esta versión menciona también: ${net.dns_records.filter((d) => /bootstrap|servicenode/.test(d)).join(', ')}. Añádelos con las IPs que indique la guía.`);
  }

  // ---- registros DNS
  const records = [
    { type: 'A', name: `api.${fqdnBase}`, value: apiVip, ptr: true, note: 'API de OpenShift (VIP)' },
    { type: 'A', name: `api-int.${fqdnBase}`, value: apiVip, ptr: false, note: 'API interna (VIP)' },
    { type: 'A', name: `*.apps.${fqdnBase}`, value: ingressVip, ptr: false, note: 'Rutas de aplicaciones (wildcard, VIP de Ingress)' },
    ...rows.map((r) => ({ type: 'A', name: r.fqdn, value: r.ip, ptr: true, note: `${ROLES[r.role]?.label || r.role} · rack ${r.rack} RU ${r.ru}` })),
    ...rows.filter((r) => r.bmc).map((r) => ({ type: 'A', name: r.bmcFqdn, value: r.bmc, ptr: true, note: `BMC de ${r.host}` })),
    ...bmcRows.filter((r) => r.ip).map((r) => ({ type: 'A', name: r.fqdn, value: r.ip, ptr: true, note: `Gestión switch rack ${r.rack}` })),
  ].filter((r) => r.value);

  const noProxy = [mc?.cidr, plan.clusterNet, plan.serviceNet, `.${fqdnBase}`, '.svc', '.cluster.local', 'localhost', '127.0.0.1', bc?.cidr].filter(Boolean).join(',');
  return { plan, net, fqdnBase, mc, bc, apiVip, ingressVip, rows, bmcRows, records, checks, dns, ntp, noProxy };
}

// ================================================================ salidas de texto

export function bindZone(r) {
  const out = [`; Zona directa: añadir a la zona ${r.plan.domain}`, `; Generado por Fusion Delivery Toolkit — ${new Date().toISOString().slice(0, 10)}`, `$ORIGIN ${r.fqdnBase}.`];
  const rel = (n) => n.replace(`.${r.fqdnBase}`, '');
  for (const x of r.records) out.push(`${rel(x.name).padEnd(28)} IN A     ${x.value.padEnd(16)} ; ${x.note}`);
  out.push('', '; Zonas inversas (PTR)');
  const byZone = new Map();
  for (const x of r.records.filter((y) => y.ptr)) {
    const c = [r.mc, r.bc].find((n) => n && inCidr(x.value, n)) || parseCidr(`${x.value}/24`);
    const z = reverseZone(c);
    if (!byZone.has(z)) byZone.set(z, []);
    byZone.get(z).push(`${ptrName(x.value)}.`.padEnd(34) + ` IN PTR   ${x.name}.`);
  }
  for (const [z, lines] of byZone) out.push(`; --- zona ${z}`, ...lines);
  return out.join('\n') + '\n';
}

export function windowsDns(r) {
  const zone = r.plan.domain.replace(/\.$/, '');
  const name = (n) => n.slice(0, -(zone.length + 1));
  const out = [
    '# DNS de Windows / Active Directory (PowerShell, módulo DnsServer). Ejecutar en un controlador de dominio.',
    `$Zone = '${zone}'`,
    '# -CreatePtr necesita que la zona inversa exista; si no: Add-DnsServerPrimaryZone -NetworkId "<red>/<prefijo>" -ReplicationScope Forest',
  ];
  for (const x of r.records) out.push(`Add-DnsServerResourceRecordA -ZoneName $Zone -Name '${name(x.name)}' -IPv4Address '${x.value}'${x.ptr ? ' -CreatePtr' : ''}`);
  return out.join('\n') + '\n';
}

/** Script de verificación previo a la instalación (bastión Linux en la red del cliente). */
export function verifyScript(r) {
  const p = r.plan;
  const dns = r.dns[0];
  const L = [
    '#!/bin/bash',
    `# Verificación de red previa a la instalación de Fusion HCI — ${r.fqdnBase}`,
    '# Ejecutar desde un equipo Linux en la red del cliente (mismo segmento o con rutas a la VLAN de OpenShift).',
    '# Solo lectura: consultas DNS, ping y conexiones HTTPS. Requiere dig (bind-utils / dnsutils) y curl.',
    'OK=0; KO=0',
    'ok() { echo "  OK    $*"; OK=$((OK+1)); }',
    'ko() { echo "  FALLO $*"; KO=$((KO+1)); }',
    `DNS=${dns || ''}`,
    'q() { if [ -n "$DNS" ]; then dig +short @"$DNS" "$@"; else dig +short "$@"; fi; }',
    'fwd() { got=$(q "$1" A | grep -E "^[0-9.]+$" | head -1); [ "$got" = "$2" ] && ok "$1 -> $2" || ko "$1 -> \'${got:-sin respuesta}\' (esperado $2)"; }',
    'rev() { got=$(q -x "$1" | sed "s/\\.$//" | head -1); [ "$got" = "$2" ] && ok "$1 <- $2" || ko "PTR $1 -> \'${got:-sin respuesta}\' (esperado $2)"; }',
    'free() { if ping -c1 -W1 "$1" >/dev/null 2>&1; then ko "$1 ($2) RESPONDE a ping: parece en uso"; else ok "$1 ($2) libre"; fi; }',
    '',
    'echo "== Servidores DNS"',
    ...r.dns.map((d) => `dig +time=2 +tries=1 @${d} ${r.fqdnBase} SOA >/dev/null 2>&1 && ok "DNS ${d} responde" || ko "DNS ${d} no responde"`),
    '',
    'echo "== Registros A"',
    ...r.records.filter((x) => !x.name.startsWith('*')).map((x) => `fwd ${x.name} ${x.value}`),
    `fwd "comprobacion-$RANDOM.apps.${r.fqdnBase}" ${r.ingressVip}   # wildcard *.apps`,
    '',
    'echo "== Registros PTR"',
    ...r.records.filter((x) => x.ptr).map((x) => `rev ${x.value} ${x.name}`),
    '',
    'echo "== Gateway y MTU"',
    `ping -c2 -W1 ${p.machine.gw} >/dev/null 2>&1 && ok "gateway ${p.machine.gw} responde" || ko "gateway ${p.machine.gw} no responde (puede bloquear ICMP)"`,
    +p.machine.mtu === 9000 ? `ping -M do -s 8972 -c2 -W1 ${p.machine.gw} >/dev/null 2>&1 && ok "MTU 9000 hasta el gateway" || ko "MTU 9000 no pasa hasta el gateway (o el bastión no tiene MTU 9000)"` : '',
    '',
    'echo "== IPs libres (antes de instalar NO deben responder)"',
    `free ${r.apiVip} "API VIP"`, `free ${r.ingressVip} "Ingress VIP"`,
    ...r.rows.map((x) => `free ${x.ip} ${x.host}`),
    '',
    'echo "== NTP"',
    ...r.ntp.map((n) => `if command -v chronyd >/dev/null && [ "$(id -u)" = 0 ]; then timeout 15 chronyd -Q "server ${n} iburst" 2>&1 | grep -q "offset" && ok "NTP ${n}" || ko "NTP ${n} no responde"; elif command -v ntpdate >/dev/null; then ntpdate -q ${n} >/dev/null 2>&1 && ok "NTP ${n}" || ko "NTP ${n} no responde"; else echo "  (sin chronyd/ntpdate como root: comprueba ${n} a mano)"; fi`),
    '',
    'echo "== Registries"',
    p.proxy ? `export https_proxy=${p.proxy} HTTPS_PROXY=${p.proxy}` : '',
    ...(p.registry ? [p.registry] : ['cp.icr.io', 'icr.io', 'quay.io', 'registry.redhat.io']).map((h) => `code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 10 https://${h.replace(/^https?:\/\//, '').replace(/\/.*/, '')}/v2/); [ "$code" != "000" ] && ok "${h} accesible (HTTP $code)" || ko "${h} no accesible"`),
    '',
    'echo; echo "Resultado: $OK correctos, $KO fallos"',
    '[ "$KO" -eq 0 ]',
  ];
  return L.filter((l) => l !== '').join('\n').replace(/\necho "== /g, '\n\necho "== ') + '\n';
}

/** Lista para el equipo de red del cliente. */
export function switchChecklist(r) {
  const p = r.plan; const u = p.uplink;
  const vl = [p.machine.vlan && `${p.machine.vlan} (OpenShift)`, p.bmc.enabled && p.bmc.vlan && `${p.bmc.vlan} (gestión/BMC)`, ...p.extras.filter((e) => e.vlan).map((e) => `${e.vlan} (${e.name || 'adicional'})`)].filter(Boolean);
  const items = [];
  const it = (id, cat, text) => items.push({ id, cat, text });
  p.racks.forEach((_, i) => {
    it(`up-${i + 1}`, 'Cableado', `Rack ${i + 1}: ${u.ports} puerto(s) de ${u.speed} GbE en cada switch de alta velocidad (A y B) hacia el core del cliente: ${u.ports * 2} enlaces en total.`);
    it(`opt-${i + 1}`, 'Cableado', `Rack ${i + 1}: ópticas/DAC de ${u.speed} GbE compatibles en el lado del cliente (tipo de fibra y conector acordados).`);
  });
  if (p.bmc.enabled) it('bmc-up', 'Cableado', `Puerto(s) de los switches de gestión hacia la red de gestión del cliente (VLAN ${p.bmc.vlan || 'sin etiquetar'}).`);
  it('lacp', 'Configuración', `Port-channel LACP (802.3ad, modo activo) en el lado del cliente${u.mlag ? ', repartido entre dos switches del cliente (MLAG / vPC / VSS)' : ''}.`);
  it('trunk', 'Configuración', `Trunk 802.1Q con VLANs permitidas: ${vl.join(', ') || 'definir'}. Acordar si alguna va sin etiquetar (nativa).`);
  it('mtu', 'Configuración', `MTU en puertos, port-channel y SVI ≥ ${p.machine.mtu}${+p.machine.mtu === 9000 ? ' (configurar 9216 en el switch)' : ''}.`);
  it('stp', 'Configuración', 'Spanning tree: uplinks como edge / portfast trunk (o equivalente) para no bloquear el LAG durante el arranque.');
  it('gw', 'Routing', `Gateway de la VLAN de OpenShift en ${p.machine.gw} (SVI o firewall) con rutas hacia DNS, NTP${p.registry ? ', registry espejo' : ' e internet/proxy'}.`);
  it('dns', 'Servicios', `Registros DNS directos e inversos creados (${r.records.length} registros, ver pestaña DNS) en ${r.dns.join(', ') || 'los DNS del cliente'}.`);
  it('ntp', 'Servicios', `NTP ${r.ntp.join(', ') || '(definir)'} accesible por UDP 123 desde la VLAN de OpenShift.`);
  it('ips', 'Servicios', 'IPs del plan reservadas en el IPAM del cliente y sin uso (el script de verificación lo comprueba con ping).');
  it('fw-out', 'Firewall', p.registry ? `Salida HTTPS (443) hacia el registry espejo ${p.registry}.` : `Salida HTTPS (443)${p.proxy ? ` vía proxy ${p.proxy}` : ''} hacia los registries de IBM y Red Hat (ver lista de destinos).`);
  (r.net?.ports_firewall || []).forEach((t, i) => it(`fw-doc-${i}`, 'Firewall (guía HCI)', t));
  it('fw-in', 'Firewall', `Entrada desde las redes de administración y usuarios: 6443/TCP (API ${r.apiVip}) y 80,443/TCP (aplicaciones ${r.ingressVip}).`);
  if (p.proxy) it('noproxy', 'Proxy', `noProxy incluye: ${r.noProxy}`);
  return items;
}

export const EGRESS = [
  ['cp.icr.io', 'Imágenes con licencia de IBM (entitlement key)'], ['icr.io', 'Imágenes públicas de IBM (cpopen)'], ['*.icr.io', 'Almacenamiento de capas de IBM Cloud Container Registry'],
  ['registry.redhat.io', 'Imágenes de Red Hat'], ['registry.access.redhat.com', 'Imágenes de Red Hat'], ['quay.io', 'Imágenes de OpenShift'], ['*.quay.io', 'Capas de quay.io (CDN)'],
  ['api.openshift.com', 'Actualizaciones y telemetría'], ['mirror.openshift.com', 'Contenido de OpenShift'], ['sso.redhat.com', 'Autenticación del pull secret'],
];

/** Resumen de valores para el formulario de instalación de HCI. */
export function installSummary(r) {
  const p = r.plan;
  return [
    ['Nombre del clúster', p.cluster], ['Dominio base', p.domain], ['FQDN de la API', `api.${r.fqdnBase}`], ['Consola', `https://console-openshift-console.apps.${r.fqdnBase}`],
    ['VLAN de OpenShift', p.machine.vlan || 'sin etiquetar'], ['Red (CIDR)', r.mc?.cidr || ''], ['Máscara', r.mc ? maskStr(r.mc) : ''], ['Gateway', p.machine.gw], ['MTU', p.machine.mtu],
    ['API VIP', r.apiVip || ''], ['Ingress VIP', r.ingressVip || ''], ['DNS', r.dns.join(', ')], ['NTP', r.ntp.join(', ')],
    ['Red de pods (clusterNetwork)', p.clusterNet], ['Red de servicios (serviceNetwork)', p.serviceNet],
    ['Proxy', p.proxy || 'no'], ...(p.proxy ? [['noProxy sugerido', r.noProxy]] : []), ['Registry espejo (air-gapped)', p.registry || 'no (conexión a internet)'],
    ...(p.bmc.enabled ? [['Red de gestión (BMC)', `${r.bc?.cidr || ''} · gw ${p.bmc.gw || '—'} · VLAN ${p.bmc.vlan || '—'}`]] : []),
    ...p.extras.map((e) => [`VLAN adicional: ${e.name || e.vlan}`, `VLAN ${e.vlan} · ${e.cidr || 'sin CIDR'}${e.gw ? ' · gw ' + e.gw : ''}${e.purpose ? ' · ' + e.purpose : ''}`]),
  ];
}

export function sheets(r) {
  const p = r.plan;
  return [
    { name: 'Resumen', rows: [['Parámetro', 'Valor'], ...installSummary(r)] },
    { name: 'Plan de IPs', rows: [['Rol', 'Rack', 'RU', 'Hostname', 'FQDN', 'IP', 'VLAN', ...(p.bmc.enabled ? ['BMC FQDN', 'IP BMC'] : [])],
      ['VIP', '', '', 'api', `api.${r.fqdnBase}`, r.apiVip, p.machine.vlan], ['VIP', '', '', '*.apps', `*.apps.${r.fqdnBase}`, r.ingressVip, p.machine.vlan],
      ...r.rows.map((x) => [ROLES[x.role]?.label || x.role, x.rack, x.ru, x.host, x.fqdn, x.ip || 'SIN IP', p.machine.vlan, ...(p.bmc.enabled ? [x.bmcFqdn, x.bmc || 'SIN IP'] : [])]),
      ...r.bmcRows.map((x) => ['Switch (gestión)', x.rack, '', x.name, x.fqdn, '', p.bmc.vlan, x.fqdn, x.ip || 'SIN IP'])] },
    { name: 'DNS', rows: [['Tipo', 'Nombre', 'Valor', 'PTR', 'Descripción'], ...r.records.map((x) => [x.type, x.name, x.value, x.ptr ? 'sí' : 'no', x.note])] },
    { name: 'Switches', rows: [['Hecho', 'Categoría', 'Tarea'], ...switchChecklist(r).map((c) => [p.checks[c.id] ? 'sí' : '', c.cat, c.text])] },
    { name: 'Firewall', rows: [['Destino', 'Puerto', 'Uso'], ...(p.registry ? [[p.registry, '443/TCP', 'Registry espejo']] : EGRESS.map(([h, u]) => [h, '443/TCP', u])), ...r.dns.map((d) => [d, '53/UDP+TCP', 'DNS']), ...r.ntp.map((n) => [n, '123/UDP', 'NTP'])] },
    { name: 'Validación', rows: [['Estado', 'Comprobación', 'Detalle'], ...r.checks.map((c) => [c.status.toUpperCase(), c.title, c.detail])] },
  ];
}
