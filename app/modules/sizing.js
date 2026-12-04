// Calculadora de sizing sin bundle: capacidad (discos, nodos de almacenamiento) y CPU/RAM (servicios de
// Fusion según la matriz + OpenShift + cargas del cliente) → número de nodos y qué lo determina.
// Lo que la matriz no documenta (null) se lista como "sin datos" y no se estima.
import { spec, requirement, SERVICE_LABELS } from '../core/matrix.js';

export const SCHEMES = {
  rep3: { label: 'Réplica 3 (3 copias)', eff: 1 / 3, min: 3, tolerates: 2 },
  rep2: { label: 'Réplica 2 (2 copias)', eff: 1 / 2, min: 3, tolerates: 1 },
  'ec4+2': { label: 'Erasure coding 4+2P', eff: 4 / 6, min: 6, tolerates: 2 },
  'ec8+2': { label: 'Erasure coding 8+2P', eff: 8 / 10, min: 10, tolerates: 2 },
  'ec8+3': { label: 'Erasure coding 8+3P', eff: 8 / 11, min: 11, tolerates: 3 },
};
const TB_TIB = 1e12 / 2 ** 40; // 1 TB = 0,9095 TiB

/** Supuestos de OpenShift (documentación de OCP: mínimos de instalación). */
export const OCP_MIN = { controlCpu: 4, controlMem: 16, controlNodes: 3, minWorkers: 2 };

export function defaults(matrix, version, deployment = 'sds') {
  const hw = spec(matrix, version, 'hci').hardware || {};
  return {
    version, deployment, services: ['gdp', 'br'], brRole: 'hub', power: false,
    usableDf: 20, usableGdp: 50, growthPct: 30, fill: 75, gdpScheme: deployment === 'hci' ? 'ec4+2' : 'rep3',
    diskTB: deployment === 'hci' ? (hw.nvme_sizes_tb?.[0] ?? 3.84) : 3.84, disksPerNode: deployment === 'hci' ? (hw.nvme_per_server?.[1] ?? 10) : 4,
    nodeCpu: 64, nodeMem: 512, sysCpu: 1, sysMem: 4,
    appCpu: 0, appMem: 0, util: 70, nPlus1: true, compact: false, gpuNodes: 0,
  };
}

const ceil = (x) => Math.ceil(x - 1e-9);
const r1 = (x) => Math.round(x * 10) / 10;

export function size(input, matrix) {
  const I = input;
  const sp = spec(matrix, I.version, I.deployment);
  const hci = I.deployment === 'hci';
  const hw = hci ? sp.hardware || {} : {};
  const notes = [], warnings = [], missing = [];
  const growth = 1 + (+I.growthPct || 0) / 100;
  const fill = Math.min(95, Math.max(30, +I.fill || 75)) / 100;
  const diskTiB = (+I.diskTB || 0) * TB_TIB;

  if (!sp.exists) warnings.push(`La matriz no tiene datos de Fusion ${I.version} ${I.deployment.toUpperCase()}.`);
  const unsupported = sp.servicesSupported ? I.services.filter((s) => !sp.servicesSupported.includes(s)) : [];
  if (unsupported.length) warnings.push(`No soportado en ${I.deployment.toUpperCase()} ${I.version} según la matriz: ${unsupported.map((s) => SERVICE_LABELS[s] || s).join(', ')}.`);

  // ------------------------------------------------ capacidad
  const pools = [];
  if (I.services.includes('df')) pools.push({ svc: 'df', label: 'Data Foundation', usable: +I.usableDf || 0, scheme: 'rep3' });
  if (I.services.includes('gdp')) pools.push({ svc: 'gdp', label: 'Global Data Platform', usable: +I.usableGdp || 0, scheme: I.gdpScheme in SCHEMES ? I.gdpScheme : 'rep3' });
  let disksTotal = 0, minStorage = 0;
  for (const p of pools) {
    const sc = SCHEMES[p.scheme];
    p.target = p.usable * growth;
    p.raw = p.target / sc.eff / fill;
    p.disks = diskTiB ? ceil(p.raw / diskTiB) : 0;
    if (p.svc === 'df') p.disks = Math.max(3, ceil(p.disks / 3) * 3); // DF crece en grupos de 3 OSD (uno por dominio de fallo)
    p.min = sc.min;
    p.effPct = Math.round(sc.eff * 100);
    p.rawReal = p.disks * diskTiB;
    p.usableReal = p.rawReal * sc.eff * fill;
    disksTotal += p.disks; minStorage = Math.max(minStorage, sc.min);
  }
  const dpn = Math.max(1, +I.disksPerNode || 1);
  let storageNodes = pools.length ? Math.max(minStorage, ceil(disksTotal / dpn)) : 0;
  if (pools.some((p) => p.svc === 'df') && storageNodes % 3) { storageNodes = ceil(storageNodes / 3) * 3; notes.push('Nodos de almacenamiento redondeados a múltiplo de 3 para repartir Data Foundation entre 3 dominios de fallo.'); }
  if (pools.some((p) => p.scheme.startsWith('ec'))) notes.push('Erasure coding: cada fragmento (datos + paridad) en un nodo distinto, así que el mínimo de nodos es k+m. Es una regla general: confírmalo con la guía de la versión.');
  if (pools.length) notes.push(`Llenado objetivo ${Math.round(fill * 100)} % (margen para reconstrucciones y avisos de "casi lleno"); crecimiento previsto +${I.growthPct || 0} %.`);
  if (hci && hw.nvme_per_server && (dpn < hw.nvme_per_server[0] || dpn > hw.nvme_per_server[1])) warnings.push(`HCI admite ${hw.nvme_per_server[0]}–${hw.nvme_per_server[1]} NVMe por servidor (matriz ${I.version}).`);
  if (hci && hw.nvme_sizes_tb && !hw.nvme_sizes_tb.includes(+I.diskTB)) warnings.push(`Tamaños de NVMe documentados para HCI ${I.version}: ${hw.nvme_sizes_tb.join(' / ')} TB.`);

  // ------------------------------------------------ CPU / RAM
  const osd = pools.find((p) => p.svc === 'df')?.disks || 3;
  // El bloque HCI de la matriz no trae requisitos de CPU/RAM por servicio: se usan los del bloque SDS de la misma versión
  let rsp = sp;
  if (hci && !sp.minimums) {
    const sds = spec(matrix, I.version, 'sds');
    if (sds.minimums) { rsp = { ...sp, minimums: sds.minimums }; notes.push(`CPU/RAM de los servicios tomados del bloque SDS de ${I.version}: la matriz no los da por separado para HCI.`); }
  }
  const req = rsp.exists ? requirement(rsp, { services: I.services, brRole: I.brRole, osdCount: osd, power: I.power, nodes: [] }) : { rows: [], missing: ['matriz'] };
  missing.push(...req.missing);
  const rows = req.rows.map((r) => ({ ...r }));
  const sharedCp = hci || I.compact;
  if (sharedCp) rows.unshift({ item: 'Control plane de OpenShift (3 nodos)', cpu: OCP_MIN.controlCpu * 3, mem: OCP_MIN.controlMem * 3, note: 'mínimo de instalación de OCP; en producción, más' });
  if (+I.appCpu || +I.appMem) rows.push({ item: 'Cargas del cliente', cpu: +I.appCpu || 0, mem: +I.appMem || 0, note: 'estimación aportada' });
  const gdpD = rsp.minimums?.services?.gdp || {};
  const pctCpu = I.services.includes('gdp') ? +gdpD.per_node_pct_cpu || 0 : 0;
  const pctMem = I.services.includes('gdp') ? +gdpD.per_node_pct_mem || 0 : 0;
  if (I.services.includes('cas')) notes.push(rsp.minimums?.services?.cas?.note ? `Content Aware Storage: ${rsp.minimums.services.cas.note}` : 'Content Aware Storage necesita nodos con GPU.');

  const cpu = rows.reduce((a, r) => a + (r.cpu || 0), 0);
  const mem = rows.reduce((a, r) => a + (r.mem || 0), 0);
  const util = Math.min(95, Math.max(30, +I.util || 70)) / 100;
  const effCpu = (+I.nodeCpu || 0) * (1 - pctCpu / 100) - (+I.sysCpu || 0);
  const effMem = (+I.nodeMem || 0) * (1 - pctMem / 100) - (+I.sysMem || 0);
  if (effCpu <= 0 || effMem <= 0) warnings.push('El nodo no tiene capacidad útil tras las reservas: revisa vCPU/RAM por nodo.');
  const cpuNodes = effCpu > 0 ? ceil(cpu / (effCpu * util)) : 0;
  const memNodes = effMem > 0 ? ceil(mem / (effMem * util)) : 0;
  const computeNodes = Math.max(cpuNodes, memNodes) + (I.nPlus1 ? 1 : 0);
  const minNodes = hci ? Math.max(hw.min_nodes || 3, 3) : sharedCp ? 3 : Math.max(OCP_MIN.minWorkers, I.services.includes('cas') ? 3 : 2);
  const cands = [['almacenamiento', storageNodes], ['CPU', cpuNodes + (I.nPlus1 ? 1 : 0)], ['memoria', memNodes + (I.nPlus1 ? 1 : 0)], ['mínimo', minNodes]];
  const workers = Math.max(...cands.map((c) => c[1]));
  const driver = cands.filter((c) => c[1] === workers).map((c) => c[0]);
  const capCpu = workers * effCpu, capMem = workers * effMem;

  // ------------------------------------------------ HCI: servidores y racks
  let racks = null;
  const gpu = hci ? Math.max(0, +I.gpuNodes || 0) : 0;
  if (hci) {
    const servers = workers + gpu;
    const perRack = hw.max_nodes_per_rack || null;
    racks = perRack ? ceil(servers / perRack) : null;
    if (!perRack) missing.push('Máximo de nodos por rack (HCI)');
    if (racks > 1 && hw.min_racks_ha_multirack) notes.push(`Multi-rack: la alta disponibilidad entre racks pide ${hw.min_racks_ha_multirack} racks y ${hw.min_storage_nodes_per_rack_ha_multirack} nodos de almacenamiento por rack (matriz ${I.version}).`);
    if (I.services.includes('cas') && !gpu) warnings.push('Content Aware Storage necesita al menos un nodo GPU.');
  }

  const sum = {
    workers, driver, controlNodes: sharedCp ? 0 : OCP_MIN.controlNodes, gpu, servers: workers + gpu + (sharedCp ? 0 : OCP_MIN.controlNodes), racks,
    cpu: r1(cpu), mem: r1(mem), effCpu: r1(effCpu), effMem: r1(effMem), cpuNodes, memNodes, storageNodes, minNodes,
    cpuUse: capCpu > 0 ? Math.round(100 * cpu / capCpu) : null, memUse: capMem > 0 ? Math.round(100 * mem / capMem) : null,
    rawTiB: r1(pools.reduce((a, p) => a + p.rawReal, 0)), usableTiB: r1(pools.reduce((a, p) => a + p.usableReal, 0)), disks: disksTotal,
    disksPerNodeReal: storageNodes ? r1(disksTotal / storageNodes) : 0, osd, pctCpu, pctMem,
  };
  if (!sharedCp) notes.push(`Además, 3 nodos de control plane dedicados (mínimo de OCP: ${OCP_MIN.controlCpu} vCPU / ${OCP_MIN.controlMem} GiB cada uno).`);
  if (pctCpu) notes.push(`Global Data Platform reserva ${pctCpu} % de vCPU y ${pctMem} % de memoria de cada nodo: ya descontado de la capacidad útil por nodo.`);
  notes.push(`Reserva de sistema por nodo (kubelet, SO): ${I.sysCpu} vCPU / ${I.sysMem} GiB (supuesto editable). Uso objetivo ${Math.round(util * 100)} %${I.nPlus1 ? ' + 1 nodo de margen (N+1)' : ''}.`);
  return { input: I, spec: sp, pools, rows, sum, notes, warnings, missing: [...new Set(missing)] };
}

/** Racks para el planificador de red HCI a partir del resultado. */
export function toRacks(res) {
  const per = res.spec.hardware?.max_nodes_per_rack || 16;
  const racks = [];
  let compute = res.sum.workers - 3, gpu = res.sum.gpu;
  for (let i = 0; compute > 0 || gpu > 0 || i === 0; i++) {
    const r = { control: i === 0 ? 3 : 0, compute: 0, gpu: 0, afm: 0, startRu: 2 };
    let free = per - r.control;
    r.compute = Math.min(compute, free); compute -= r.compute; free -= r.compute;
    r.gpu = Math.min(gpu, free); gpu -= r.gpu;
    racks.push(r);
    if (i > 50) break;
  }
  return racks;
}

export function sheets(res) {
  const I = res.input, S = res.sum;
  return [
    { name: 'Resumen', rows: [['Concepto', 'Valor'],
      ['Fusion', `${I.version} ${I.deployment.toUpperCase()}`], ['Servicios', I.services.map((s) => SERVICE_LABELS[s] || s).join(', ')],
      ['Nodos worker / almacenamiento', S.workers], ['Determinado por', S.driver.join(', ')], ['Nodos de control dedicados', S.controlNodes], ['Nodos GPU', S.gpu], ['Total de servidores', S.servers], ...(S.racks ? [['Racks', S.racks]] : []),
      ['vCPU requeridas (requests)', S.cpu], ['Memoria requerida (GiB)', S.mem], ['Uso de CPU resultante (%)', S.cpuUse], ['Uso de memoria resultante (%)', S.memUse],
      ['Discos', S.disks], ['Capacidad bruta (TiB)', S.rawTiB], ['Capacidad útil al llenado objetivo (TiB)', S.usableTiB]] },
    { name: 'Capacidad', rows: [['Servicio', 'Protección', 'Útil pedida (TiB)', 'Con crecimiento', 'Bruta necesaria', 'Discos', 'Bruta real', 'Útil real', 'Mín. nodos'],
      ...res.pools.map((p) => [p.label, SCHEMES[p.scheme].label, p.usable, r1(p.target), r1(p.raw), p.disks, r1(p.rawReal), r1(p.usableReal), p.min])] },
    { name: 'CPU y memoria', rows: [['Componente', 'vCPU', 'GiB', 'Nota'], ...res.rows.map((r) => [r.item, r.cpu ?? 'sin datos', r.mem ?? 'sin datos', r.note || ''])] },
    { name: 'Supuestos', rows: [['Tipo', 'Texto'], ...res.warnings.map((w) => ['Aviso', w]), ...res.missing.map((m) => ['Sin datos en la matriz', m]), ...res.notes.map((n) => ['Nota', n]),
      ['Entrada', `Nodo: ${I.nodeCpu} vCPU / ${I.nodeMem} GiB; discos ${I.disksPerNode} × ${I.diskTB} TB; llenado ${I.fill} %; crecimiento ${I.growthPct} %; uso objetivo ${I.util} %`]] },
  ];
}
