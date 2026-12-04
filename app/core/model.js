// Construye un "modelo" normalizado del clúster a partir del bundle.
// Todos los módulos (preflight, health, as-built...) trabajan sobre este modelo.

export function cpuCores(q) {
  if (q == null) return 0;
  const s = String(q);
  if (s.endsWith('m')) return parseFloat(s) / 1000;
  return parseFloat(s) || 0;
}
export function memGi(q) {
  if (q == null) return 0;
  const m = String(q).match(/^([\d.]+)\s*([A-Za-z]*)$/);
  if (!m) return 0;
  const v = parseFloat(m[1]);
  const u = { '': 1, k: 1e3, K: 1e3, M: 1e6, G: 1e9, T: 1e12, Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, Ti: 1024 ** 4 }[m[2]] ?? 1;
  return (v * u) / 1024 ** 3;
}
const cond = (conds, type) => (conds || []).find((c) => c.type === type);
const isTrue = (c) => c && String(c.status) === 'True';

function nodeRoles(labels) {
  return Object.keys(labels || {})
    .filter((k) => k.startsWith('node-role.kubernetes.io/'))
    .map((k) => k.split('/')[1]);
}

export function buildModel(b) {
  const m = { manifest: b.manifest, has: (p) => b.has(p), collected: {} };

  // ---------- Clúster ----------
  const cv = b.json('cluster/clusterversion.json');
  m.collected.cluster = !!cv;
  if (cv) {
    const hist = (cv.status?.history || []);
    m.ocp = {
      version: cv.status?.desired?.version || hist[0]?.version || null,
      channel: cv.spec?.channel || null,
      clusterID: cv.spec?.clusterID || null,
      available: isTrue(cond(cv.status?.conditions, 'Available')),
      progressing: isTrue(cond(cv.status?.conditions, 'Progressing')),
      failing: isTrue(cond(cv.status?.conditions, 'Failing')),
      progressingMsg: cond(cv.status?.conditions, 'Progressing')?.message || '',
      history: hist.slice(0, 8).map((h) => ({ version: h.version, state: h.state, completed: h.completionTime })),
    };
  }
  const infra = b.json('cluster/infrastructure.json');
  if (infra) {
    m.infra = {
      platform: infra.status?.platformStatus?.type || infra.status?.platform || 'Desconocida',
      name: infra.status?.infrastructureName,
      apiURL: infra.status?.apiServerURL,
      topology: infra.status?.infrastructureTopology,
      controlPlaneTopology: infra.status?.controlPlaneTopology,
    };
  }
  const net = b.json('cluster/network.json');
  if (net) {
    m.network = {
      type: net.status?.networkType || net.spec?.networkType,
      mtu: net.status?.clusterNetworkMTU,
      clusterNetwork: (net.spec?.clusterNetwork || []).map((c) => c.cidr),
      serviceNetwork: net.spec?.serviceNetwork || [],
    };
  }
  const proxy = b.json('cluster/proxy.json');
  if (proxy) {
    m.proxy = {
      http: proxy.spec?.httpProxy || proxy.status?.httpProxy || '',
      https: proxy.spec?.httpsProxy || proxy.status?.httpsProxy || '',
      noProxy: proxy.status?.noProxy || proxy.spec?.noProxy || '',
    };
    m.proxy.enabled = !!(m.proxy.http || m.proxy.https);
  }
  m.clusterOperators = b.items('cluster/clusteroperators.json').map((co) => ({
    name: co.metadata.name,
    version: (co.status?.versions || []).find((v) => v.name === 'operator')?.version,
    available: isTrue(cond(co.status?.conditions, 'Available')),
    degraded: isTrue(cond(co.status?.conditions, 'Degraded')),
    progressing: isTrue(cond(co.status?.conditions, 'Progressing')),
    message: (cond(co.status?.conditions, 'Degraded')?.message || cond(co.status?.conditions, 'Available')?.message || '').slice(0, 300),
  }));
  m.mcps = b.items('cluster/machineconfigpools.json').map((p) => ({
    name: p.metadata.name,
    degraded: isTrue(cond(p.status?.conditions, 'Degraded')),
    updating: isTrue(cond(p.status?.conditions, 'Updating')),
    machineCount: p.status?.machineCount, ready: p.status?.readyMachineCount,
  }));
  m.catalogSources = b.items('cluster/catalogsources.json').map((c) => ({
    name: c.metadata.name, ns: c.metadata.namespace || 'openshift-marketplace', image: c.spec?.image || '', display: c.spec?.displayName || '',
    state: c.status?.connectionState?.lastObservedState || '',
  }));
  m.mirrors = [
    ...b.items('cluster/imagedigestmirrorsets.json').map((x) => ({ kind: 'IDMS', name: x.metadata.name, entries: x.spec?.imageDigestMirrors || [] })),
    ...b.items('cluster/imagecontentsourcepolicies.json').map((x) => ({ kind: 'ICSP', name: x.metadata.name, entries: x.spec?.repositoryDigestMirrors || [] })),
  ];
  m.pullSecret = b.json('cluster/pullsecret-check.json');
  m.namespaces = b.items('cluster/namespaces.json').map((n) => n.metadata.name);

  // ---------- Nodos ----------
  const top = {};
  (b.text('nodes/top.txt') || '').split('\n').forEach((l) => {
    const p = l.trim().split(/\s+/);
    if (p.length >= 5) top[p[0]] = { cpuPct: parseInt(p[2]), memPct: parseInt(p[4]) };
  });
  m.nodes = b.items('nodes/nodes.json').map((n) => {
    const labels = n.metadata.labels || {};
    const roles = nodeRoles(labels);
    const debugBase = `nodes/debug/${n.metadata.name}/`;
    const lsblk = b.json(debugBase + 'lsblk.json');
    const chrony = b.text(debugBase + 'chrony.txt');
    return {
      name: n.metadata.name,
      roles,
      isWorker: roles.includes('worker') || (!roles.includes('master') && !roles.includes('control-plane')),
      isMaster: roles.includes('master') || roles.includes('control-plane'),
      ready: isTrue(cond(n.status?.conditions, 'Ready')),
      unschedulable: !!n.spec?.unschedulable,
      pressure: ['MemoryPressure', 'DiskPressure', 'PIDPressure'].filter((t) => isTrue(cond(n.status?.conditions, t))),
      cpu: cpuCores(n.status?.capacity?.cpu),
      memGi: memGi(n.status?.capacity?.memory),
      allocCpu: cpuCores(n.status?.allocatable?.cpu),
      allocMemGi: memGi(n.status?.allocatable?.memory),
      kubelet: n.status?.nodeInfo?.kubeletVersion,
      os: n.status?.nodeInfo?.osImage,
      kernel: n.status?.nodeInfo?.kernelVersion,
      arch: n.status?.nodeInfo?.architecture,
      runtime: n.status?.nodeInfo?.containerRuntimeVersion,
      taints: (n.spec?.taints || []).map((t) => `${t.key}${t.value ? '=' + t.value : ''}:${t.effect}`),
      labels,
      zone: labels['topology.kubernetes.io/zone'] || '',
      addresses: (n.status?.addresses || []).filter((a) => a.type === 'InternalIP').map((a) => a.address),
      storageLabels: Object.keys(labels).filter((k) => /storage|scale|ocs|fusion|isf/i.test(k)),
      gpus: parseInt(n.status?.capacity?.['nvidia.com/gpu'] || n.status?.capacity?.['amd.com/gpu'] || 0) || 0,
      gpuLabel: labels['nvidia.com/gpu.product'] || (labels['nvidia.com/gpu.present'] === 'true' ? 'NVIDIA' : ''),
      top: top[n.metadata.name] || null,
      disks: lsblk ? freeDisks(lsblk) : null,
      chrony: chrony ? parseChrony(chrony) : null,
    };
  });
  m.collected.nodes = m.nodes.length > 0;
  m.collected.nodeChecks = m.nodes.some((n) => n.disks || n.chrony);

  // ---------- Operadores ----------
  m.csvs = b.items('operators/csv.json')
    .filter((c) => !c.metadata?.labels?.['olm.copiedFrom'])
    .map((c) => ({
      name: c.metadata.name, ns: c.metadata.namespace, display: c.spec?.displayName || c.metadata.name,
      version: c.spec?.version || '', phase: c.status?.phase || '', reason: c.status?.reason || '',
      message: (c.status?.message || '').slice(0, 300),
    }));
  m.subscriptions = b.items('operators/subscriptions.json').map((s) => ({
    name: s.metadata.name, ns: s.metadata.namespace, channel: s.spec?.channel, source: s.spec?.source,
    approval: s.spec?.installPlanApproval, installed: s.status?.installedCSV, current: s.status?.currentCSV,
    state: s.status?.state, planRef: s.status?.installPlanRef?.name || '',
  }));
  m.installPlans = b.items('operators/installplans.json').map((p) => ({
    name: p.metadata.name, ns: p.metadata.namespace, approved: p.spec?.approved, phase: p.status?.phase,
    csvs: p.spec?.clusterServiceVersionNames || [],
  }));
  m.collected.operators = b.has('operators/csv.json');

  // ---------- Almacenamiento ----------
  m.storageClasses = b.items('storage/storageclasses.json').map((s) => ({
    name: s.metadata.name, provisioner: s.provisioner, reclaim: s.reclaimPolicy, binding: s.volumeBindingMode,
    expansion: !!s.allowVolumeExpansion,
    isDefault: s.metadata.annotations?.['storageclass.kubernetes.io/is-default-class'] === 'true',
  }));
  m.snapshotClasses = b.items('storage/volumesnapshotclasses.json').map((s) => ({ name: s.metadata.name, driver: s.driver, policy: s.deletionPolicy }));
  m.pvcs = b.items('storage/pvc.json').map((p) => ({
    name: p.metadata.name, ns: p.metadata.namespace, phase: p.status?.phase, sc: p.spec?.storageClassName,
    size: p.status?.capacity?.storage || p.spec?.resources?.requests?.storage, sizeGi: memGi(p.status?.capacity?.storage || p.spec?.resources?.requests?.storage),
  }));
  m.pvs = b.items('storage/pv.json').map((p) => ({ name: p.metadata.name, phase: p.status?.phase, sc: p.spec?.storageClassName, sizeGi: memGi(p.spec?.capacity?.storage) }));
  m.collected.storage = b.has('storage/pvc.json');

  // ---------- Pods / eventos ----------
  m.pods = b.items('health/pods.json').map((p) => {
    const cs = p.status?.containerStatuses || [];
    const waiting = cs.map((c) => c.state?.waiting?.reason).filter(Boolean);
    const lastTerm = cs.map((c) => c.lastState?.terminated?.reason).filter(Boolean);
    return {
      name: p.metadata.name, ns: p.metadata.namespace, node: p.spec?.nodeName || '',
      phase: p.status?.phase, restarts: cs.reduce((a, c) => a + (c.restartCount || 0), 0),
      ready: cs.length > 0 && cs.every((c) => c.ready), waiting, lastTerm,
      owner: p.metadata.ownerReferences?.[0]?.kind || '',
      reason: p.status?.reason || '',
    };
  });
  m.events = b.items('health/events.json').map((e) => ({
    ns: e.metadata?.namespace || e.involvedObject?.namespace || '', reason: e.reason, message: (e.message || '').slice(0, 400),
    object: `${e.involvedObject?.kind || ''}/${e.involvedObject?.name || ''}`, count: e.count || e.series?.count || 1,
    last: e.lastTimestamp || e.eventTime || e.metadata?.creationTimestamp,
  }));
  m.collected.health = b.has('health/pods.json');

  // ---------- CRs de Fusion / Scale / DF / Backup / DR ----------
  m.crs = [];
  for (const p of b.list('fusion/crs/')) {
    if (!p.endsWith('.json')) continue;
    const crd = p.slice('fusion/crs/'.length, -5);
    for (const it of b.items(p)) {
      m.crs.push({
        crd, group: crd.split('.').slice(1).join('.'), kind: it.kind, name: it.metadata?.name, ns: it.metadata?.namespace || '',
        conditions: it.status?.conditions || [],
        phase: it.status?.phase || it.status?.state || it.status?.status || it.status?.health || '',
        status: it.status || {}, spec: it.spec || {},
      });
    }
  }
  m.collected.fusion = b.list('fusion/crs/').length > 0;
  m.fusion = detectFusion(m);
  return m;
}

function freeDisks(lsblk) {
  const out = [];
  for (const d of lsblk.blockdevices || []) {
    if (d.type !== 'disk') continue;
    const used = !!d.mountpoint || (d.children && d.children.length > 0) || !!d.fstype;
    out.push({ name: d.name, sizeGB: Math.round((Number(d.size) || 0) / 1e9), free: !used, rota: d.rota === true || d.rota === '1', model: (d.model || '').trim() });
  }
  return out;
}
function parseChrony(txt) {
  const g = (k) => (txt.match(new RegExp('^' + k + '\\s*:\\s*(.+)$', 'm')) || [])[1] || '';
  const sys = g('System time');
  const offset = parseFloat(sys) || 0;
  const leap = g('Leap status');
  return { ref: g('Reference ID'), offset, leap, synced: /Normal/i.test(leap) };
}

// Detecta qué servicios de Fusion parecen instalados (heurística por CSV / namespace / CRD)
function detectFusion(m) {
  const csvTxt = m.csvs.map((c) => (c.name + ' ' + c.display).toLowerCase());
  const has = (re) => csvTxt.some((t) => re.test(t));
  const ns = new Set(m.namespaces);
  const crdHas = (re) => m.crs.some((c) => re.test(c.crd));
  const fusionCsv = m.csvs.find((c) => /isf-operator|spectrum-fusion|ibm-storage-fusion|fusion-operator/i.test(c.name + c.display));
  return {
    installed: !!fusionCsv || ns.has('ibm-spectrum-fusion-ns'),
    version: fusionCsv?.version || null,
    csv: fusionCsv || null,
    services: {
      'Global Data Platform (Storage Scale)': has(/spectrum.?scale|storage.?scale|ibm-spectrum-scale/) || ns.has('ibm-spectrum-scale') || crdHas(/scale\.spectrum\.ibm\.com/),
      'Data Foundation (Ceph)': has(/odf-operator|ocs-operator|data.?foundation/) || ns.has('openshift-storage') || crdHas(/ceph\.rook\.io/),
      'Backup & Restore': has(/backup|dataprotection|guardian|oadp/) || ns.has('ibm-backup-restore') || crdHas(/velero\.io|backup/),
      'Disaster Recovery': crdHas(/ramendr|drpolic|mirrorpeer/) || has(/odr|ramen|dr-/),
      'Data Cataloging': has(/catalog(ing)?-operator|data.?catalog/),
    },
  };
}
