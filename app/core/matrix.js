// Acceso a la matriz de compatibilidad (formato v2 con bloques sds/hci, y formato v1 antiguo).
// null en la matriz = "no documentado": nunca se inventa un valor.

export const SERVICE_LABELS = {
  gdp: 'Global Data Platform (Storage Scale)',
  df: 'Data Foundation (Ceph)',
  br: 'Backup & Restore',
  dr: 'Disaster Recovery',
  dcs: 'Data Cataloging',
  cas: 'Content Aware Storage',
};

/** Versiones ordenadas de mayor a menor */
export function versions(matrix) {
  return Object.keys(matrix?.fusion_versions || {}).sort(cmpVer).reverse();
}
export function cmpVer(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
  return 0;
}

/**
 * Devuelve el bloque normalizado para (versión, despliegue).
 * { exists, ocp, ocpStrict, platforms, platformServices, upgradeFrom, minimums, hardware, network,
 *   servicesSupported, components, notes, doc, sources, general }
 */
export function spec(matrix, version, deployment = 'sds') {
  const v = matrix?.fusion_versions?.[version];
  const general = { ...(matrix?.general || {}), ...(matrix?.minimums && matrix.schema !== 2 ? { max_clock_offset_seconds: matrix.minimums.max_clock_offset_seconds, recommended_mtu_min: matrix.minimums.recommended_mtu_min } : {}) };
  if (!v) return { exists: false, general };

  // Formato v1: { ocp: [...] } + minimums globales
  if (!v.sds && !v.hci) {
    return {
      exists: deployment === 'sds', legacy: true, ocp: v.ocp || null, ocpStrict: null, platforms: null, platformServices: null,
      upgradeFrom: null, minimums: matrix.minimums || null, hardware: null, network: null, servicesSupported: null,
      components: null, notes: v.notes || '', doc: v.doc || null, sources: [], general,
    };
  }
  const b = v[deployment];
  if (!b) return { exists: false, general, doc: v.doc };
  return {
    exists: true,
    ocp: b.ocp || null,
    ocpStrict: b.ocp_system_requirements || null,
    platforms: b.platforms || null,
    platformServices: b.platform_services || null,
    upgradeFrom: b.upgrade_from || null,
    minimums: b.minimums || null,
    hardware: b.hardware || null,
    network: b.network || null,
    servicesSupported: b.services_supported || null,
    components: b.components || null,
    notes: b.notes || '',
    doc: (deployment === 'hci' && v.doc_hci) || v.doc || null,
    sources: v.sources || [],
    releaseDate: v.release_date || null,
    endOfSupport: v.end_of_support || null,
    general,
  };
}

/** Plataforma de OpenShift (Infrastructure.status.platformStatus.type) -> nombre en la matriz */
export function mapPlatform(ocpPlatform, model) {
  const p = String(ocpPlatform || '');
  const arch = model?.nodes?.[0]?.arch || '';
  if (/ppc64/.test(arch)) return 'IBMPower';
  if (/s390x/.test(arch)) return 'IBMZ';
  return ({
    BareMetal: 'BareMetal', VSphere: 'VSphere', AWS: 'AWS', Azure: 'Azure', GCP: 'GoogleCloud',
    IBMCloud: 'IBMCloudROKS', PowerVS: 'IBMPower', None: 'BareMetal', External: 'BareMetal',
  })[p] || p;
}

const n = (x) => (typeof x === 'number' && isFinite(x) ? x : null);

/**
 * Calcula el requisito total de CPU/RAM (requests) según la matriz.
 * opts: { services[], brRole: 'hub'|'spoke', osdCount, power(bool), nodes(model.nodes) }
 * Devuelve { rows: [{item, cpu, mem, note}], cpu, mem, missing: [servicio], perNodeReserve }
 */
export function requirement(sp, opts) {
  const rows = [], missing = [];
  const m = sp.minimums || {};
  const S = m.services || {};
  const add = (item, cpu, mem, note = '') => rows.push({ item, cpu: n(cpu), mem: n(mem), note });

  // Base de Fusion
  const base = m.base || {};
  if (n(base.fusion_base_cpu_request) != null || n(base.fusion_base_mem_gi_request) != null) add('Fusion (base)', base.fusion_base_cpu_request, base.fusion_base_mem_gi_request, base.fusion_base_cpu_limit ? `límites ${base.fusion_base_cpu_limit} vCPU / ${base.fusion_base_mem_gi_limit} GiB` : '');
  else missing.push('Fusion (base)');

  let perNodeReserve = null;
  for (const s of opts.services) {
    const d = S[s];
    const label = SERVICE_LABELS[s] || s;
    if (!d) { missing.push(label + ' (no existe en esta versión)'); continue; }
    if (s === 'gdp') {
      if (n(d.extra_cpu_cluster) != null) add(label, d.extra_cpu_cluster, d.extra_mem_gi_cluster, d.extra_cpu_limit_cluster ? `límites ${d.extra_cpu_limit_cluster} vCPU / ${d.extra_mem_gi_limit_cluster} GiB` : '');
      else missing.push(label);
      if (n(d.per_node_pct_cpu) != null && opts.nodes?.length) {
        const ws = opts.nodes.filter((x) => x.isWorker && !x.isMaster);
        const cpu = ws.reduce((a, x) => a + x.cpu * d.per_node_pct_cpu / 100, 0);
        const mem = ws.reduce((a, x) => a + x.memGi * (d.per_node_pct_mem ?? 0) / 100, 0);
        perNodeReserve = { cpuPct: d.per_node_pct_cpu, memPct: d.per_node_pct_mem };
        add(`${label}: reserva por nodo`, +cpu.toFixed(1), +mem.toFixed(1), `${d.per_node_pct_cpu}% vCPU y ${d.per_node_pct_mem}% memoria de cada worker (${ws.length})`);
      }
    } else if (s === 'df') {
      if (opts.power && n(d.power_internal_cpu) != null) add(label + ' (Power, modo interno)', d.power_internal_cpu, d.power_internal_mem_gi);
      else if (n(d.cpu_base) != null) {
        const osd = opts.osdCount || 3;
        add(label, d.cpu_base + (d.cpu_per_osd || 0) * osd, (d.mem_gi_base || 0) + (d.mem_gi_per_osd || 0) * osd, `fórmula: ${d.cpu_base} + ${d.cpu_per_osd}×OSD vCPU; ${d.mem_gi_base} + ${d.mem_gi_per_osd}×OSD GiB (OSD = ${osd})`);
      } else if (n(d.mem_gi_base) != null) {
        const osd = opts.osdCount || 3;
        add(label, null, d.mem_gi_base + (d.mem_gi_per_osd || 0) * osd, `CPU no documentada (límite ${d.cpu_limit ?? 'n/d'}); memoria ${d.mem_gi_base} + ${d.mem_gi_per_osd}×OSD (OSD = ${osd})`);
      } else missing.push(label);
    } else if (s === 'br') {
      const role = opts.brRole || 'hub';
      const cpu = d[`${role}_cpu`], mem = d[`${role}_mem_gi`];
      if (n(cpu) != null) {
        const extra = [];
        if (d.data_mover_per_job_cpu) extra.push(`+${d.data_mover_per_job_cpu} vCPU / ${d.data_mover_per_job_mem_gi} GiB por job concurrente de data mover`);
        if (d[`${role}_pvc_gi`]) extra.push(`PVC ${d[`${role}_pvc_gi`]} GiB`);
        add(`${label} (${role})`, cpu, mem, extra.join('; '));
      } else if (n(d.extra_cpu_cluster) != null) add(label, d.extra_cpu_cluster, d.extra_mem_gi_cluster);
      else missing.push(label);
    } else if (n(d.extra_cpu_cluster) != null) {
      add(label, d.extra_cpu_cluster, d.extra_mem_gi_cluster, [d.min_disk_gb ? `almacenamiento ${d.min_disk_gb} GB` : '', d.filesystem_gb ? `filesystem ${d.filesystem_gb} GB` : ''].filter(Boolean).join('; '));
    } else missing.push(label);
  }
  const cpu = rows.reduce((a, r) => a + (r.cpu || 0), 0);
  const mem = rows.reduce((a, r) => a + (r.mem || 0), 0);
  return { rows, cpu: +cpu.toFixed(1), mem: +mem.toFixed(1), missing, perNodeReserve };
}

/** ¿Puede actualizarse de 'from' (p. ej. "2.12.1") a la versión del spec? */
export function upgradeCheck(sp, from, target) {
  if (!from) return null;
  const fm = from.split('.').slice(0, 2).join('.');
  if (cmpVer(from, target) >= 0 && fm === target) return { status: 'same' };
  if (cmpVer(fm, target) > 0) return { status: 'downgrade' };
  if (!sp.upgradeFrom) return { status: 'unknown' };
  const ok = sp.upgradeFrom.some((u) => (u.split('.').length > 2 ? cmpVer(from, u) >= 0 && from.startsWith(u.split('.').slice(0, 2).join('.')) : fm === u));
  return { status: ok ? 'ok' : 'no', allowed: sp.upgradeFrom };
}
