// Reglas de HEALTH CHECK: estado de un clúster con Fusion ya instalado.
import { ok, fail, warn, info, skip } from '../core/rules.js';

const FUSION_NS = /ibm-spectrum-fusion|ibm-spectrum-scale|ibm-fusion|isf|fusion|openshift-storage|openshift-adp|ibm-backup|dataprotection|ramen|odf|velero/i;
const isFusionNs = (ns) => FUSION_NS.test(ns);

function condProblems(cr) {
  const out = [];
  for (const c of cr.conditions) {
    const t = c.type || '';
    const s = String(c.status);
    if (/^(Ready|Available|Healthy|Succeeded|Reconciled|Established)$/i.test(t) && s === 'False') out.push(`${t}=False${c.message ? ': ' + c.message.slice(0, 200) : ''}`);
    if (/^(Degraded|Failed|Error|ReconcileFailed)$/i.test(t) && s === 'True') out.push(`${t}=True${c.message ? ': ' + c.message.slice(0, 200) : ''}`);
  }
  const ph = String(cr.phase || '');
  if (/fail|error|degraded|unhealthy|HEALTH_ERR/i.test(ph)) out.push(`phase/state: ${ph}`);
  return out;
}

export const healthRules = [
  {
    id: 'HC-FUS-001', category: 'Fusion', title: 'Operador de Fusion instalado y en Succeeded',
    run(m) {
      if (!m.collected.operators) return skip();
      const f = m.fusion;
      if (!f.installed) return fail('No se detecta IBM Storage Fusion en el clúster.');
      if (f.csv && f.csv.phase !== 'Succeeded') return fail(`CSV ${f.csv.name} en fase ${f.csv.phase}.`, { detail: [f.csv.message] });
      const svcs = Object.entries(f.services).filter(([, v]) => v).map(([k]) => k);
      return ok(`Fusion ${f.version || ''} — servicios: ${svcs.join(', ') || 'ninguno detectado'}.`);
    },
  },
  {
    id: 'HC-CSV-001', category: 'Operadores', title: 'Todos los operadores (CSV) en fase Succeeded',
    run(m) {
      if (!m.collected.operators) return skip();
      const bad = m.csvs.filter((c) => c.phase !== 'Succeeded');
      return bad.length
        ? fail(`${bad.length} CSV(s) no están en Succeeded.`, { table: { head: ['Namespace', 'CSV', 'Fase', 'Motivo'], rows: bad.map((c) => [c.ns, c.name, c.phase, c.reason + ' ' + c.message]) }, fix: 'Revisar los eventos del namespace y el InstallPlan del operador.' })
        : ok(`${m.csvs.length} operadores en Succeeded.`);
    },
  },
  {
    id: 'HC-IP-001', category: 'Operadores', title: 'InstallPlans pendientes de aprobación',
    run(m) {
      if (!m.installPlans.length) return skip();
      const pend = m.installPlans.filter((p) => p.approved === false && p.phase === 'RequiresApproval');
      return pend.length
        ? warn(`${pend.length} InstallPlan(s) esperando aprobación manual.`, { detail: pend.map((p) => `${p.ns}/${p.name}: ${p.csvs.join(', ')}`), fix: 'Aprobar en una ventana de cambio si corresponde (aprobación Manual).' })
        : ok('No hay InstallPlans pendientes.');
    },
  },
  {
    id: 'HC-CO-001', category: 'OpenShift', title: 'ClusterOperators sanos',
    run(m) {
      if (!m.clusterOperators.length) return skip();
      const bad = m.clusterOperators.filter((c) => !c.available || c.degraded);
      return bad.length ? fail(`${bad.length} ClusterOperator(s) con problemas.`, { detail: bad.map((c) => `${c.name}: ${c.message}`) }) : ok(`${m.clusterOperators.length} ClusterOperators sanos.`);
    },
  },
  {
    id: 'HC-NODE-001', category: 'Nodos', title: 'Nodos Ready y sin presión',
    run(m) {
      if (!m.collected.nodes) return skip();
      const bad = m.nodes.filter((n) => !n.ready || n.pressure.length || n.unschedulable);
      return bad.length ? fail(`${bad.length} nodo(s) con problemas.`, { detail: bad.map((n) => `${n.name}: ${[!n.ready && 'NotReady', n.unschedulable && 'SchedulingDisabled', ...n.pressure].filter(Boolean).join(', ')}`) }) : ok(`${m.nodes.length} nodos sanos.`);
    },
  },
  {
    id: 'HC-NODE-002', category: 'Nodos', title: 'Uso de CPU y memoria de los nodos',
    severity: 'warn',
    run(m) {
      const withTop = m.nodes.filter((n) => n.top);
      if (!withTop.length) return skip('No hay datos de oc adm top nodes (¿metrics no disponible?).');
      const hot = withTop.filter((n) => n.top.cpuPct > 85 || n.top.memPct > 85);
      const table = { head: ['Nodo', 'CPU %', 'Memoria %'], rows: withTop.map((n) => [n.name, n.top.cpuPct, n.top.memPct]) };
      return hot.length ? warn(`${hot.length} nodo(s) por encima del 85 %.`, { table, fix: 'Revisar el consumo (oc adm top pods) y el sizing.' }) : ok('Todos los nodos por debajo del 85 %.', { table });
    },
  },
  {
    id: 'HC-POD-001', category: 'Workloads', title: 'Pods de Fusion y almacenamiento en Running/Ready',
    run(m) {
      if (!m.collected.health) return skip();
      const fp = m.pods.filter((p) => isFusionNs(p.ns) && p.phase !== 'Succeeded');
      const bad = fp.filter((p) => p.phase !== 'Running' || !p.ready);
      return bad.length
        ? fail(`${bad.length} de ${fp.length} pods de Fusion/almacenamiento no están sanos.`, { table: { head: ['Namespace', 'Pod', 'Fase', 'Estado', 'Nodo'], rows: bad.map((p) => [p.ns, p.name, p.phase, p.waiting.join(',') || (p.ready ? '' : 'NotReady'), p.node]) }, fix: 'oc describe pod / oc logs del pod. Ver también el analizador de logs.' })
        : ok(`${fp.length} pods de Fusion/almacenamiento sanos.`);
    },
  },
  {
    id: 'HC-POD-002', category: 'Workloads', title: 'Pods con reinicios frecuentes',
    severity: 'warn',
    run(m) {
      if (!m.collected.health) return skip();
      const bad = m.pods.filter((p) => p.restarts >= 5).sort((a, b) => b.restarts - a.restarts);
      return bad.length
        ? warn(`${bad.length} pod(s) con 5 o más reinicios.`, { table: { head: ['Namespace', 'Pod', 'Reinicios', 'Última terminación'], rows: bad.slice(0, 40).map((p) => [p.ns, p.name, p.restarts, p.lastTerm.join(',')]) }, fix: 'Un motivo OOMKilled indica límites de memoria insuficientes.' })
        : ok('Ningún pod con reinicios frecuentes.');
    },
  },
  {
    id: 'HC-POD-003', category: 'Workloads', title: 'Pods con problemas en todo el clúster',
    severity: 'warn',
    run(m) {
      if (!m.collected.health) return skip();
      const bad = m.pods.filter((p) => !['Running', 'Succeeded'].includes(p.phase) || p.waiting.some((w) => /BackOff|Err|Invalid/.test(w)));
      const by = {};
      bad.forEach((p) => { const k = p.waiting[0] || p.phase || p.reason; by[k] = (by[k] || 0) + 1; });
      return bad.length ? warn(`${bad.length} pod(s) con problemas en el clúster.`, { detail: Object.entries(by).map(([k, v]) => `${k}: ${v}`) }) : ok(`${m.pods.length} pods revisados sin problemas.`);
    },
  },
  {
    id: 'HC-PVC-001', category: 'Almacenamiento', title: 'PVCs pendientes o perdidos',
    run(m) {
      if (!m.collected.storage) return skip();
      const bad = m.pvcs.filter((p) => p.phase !== 'Bound');
      return bad.length
        ? fail(`${bad.length} PVC(s) no están Bound.`, { table: { head: ['Namespace', 'PVC', 'Fase', 'StorageClass'], rows: bad.map((p) => [p.ns, p.name, p.phase, p.sc]) }, fix: 'Revisar los eventos del PVC y el provisioner CSI de la StorageClass.' })
        : ok(`${m.pvcs.length} PVCs Bound.`);
    },
  },
  {
    id: 'HC-PV-001', category: 'Almacenamiento', title: 'PVs liberados o fallidos',
    severity: 'warn',
    run(m) {
      if (!m.pvs.length) return skip();
      const bad = m.pvs.filter((p) => ['Released', 'Failed'].includes(p.phase));
      return bad.length ? warn(`${bad.length} PV(s) en Released/Failed (${bad.reduce((a, p) => a + p.sizeGi, 0).toFixed(0)} GiB).`, { detail: bad.slice(0, 30).map((p) => `${p.name} ${p.phase} ${p.sc} ${p.sizeGi.toFixed(0)}Gi`), fix: 'Revisar si se puede recuperar el espacio (reclaimPolicy Retain).' }) : ok('No hay PVs Released/Failed.');
    },
  },
  {
    id: 'HC-CR-001', category: 'Fusion', title: 'Recursos de Fusion / Scale / DF / Backup / DR sin condiciones de error',
    run(m) {
      if (!m.collected.fusion) return skip('El bundle no contiene CRs de Fusion (modo full).');
      const bad = m.crs.map((c) => ({ c, p: condProblems(c) })).filter((x) => x.p.length);
      return bad.length
        ? fail(`${bad.length} de ${m.crs.length} recursos con condiciones de error.`, { table: { head: ['Tipo', 'Nombre', 'Problema'], rows: bad.slice(0, 60).map((x) => [x.c.kind || x.c.crd, (x.c.ns ? x.c.ns + '/' : '') + x.c.name, x.p.join(' | ')]) } })
        : ok(`${m.crs.length} recursos revisados sin condiciones de error.`);
    },
  },
  {
    id: 'HC-CEPH-001', category: 'Almacenamiento', title: 'Salud de Ceph (Data Foundation)',
    run(m) {
      const cc = m.crs.filter((c) => /^cephclusters\./.test(c.crd));
      if (!cc.length) return skip('No hay CephCluster en el bundle.');
      const det = cc.map((c) => `${c.name}: ${c.status?.ceph?.health || 'n/d'}${c.status?.ceph?.details ? ' — ' + Object.keys(c.status.ceph.details).join(', ') : ''}`);
      const worst = cc.map((c) => c.status?.ceph?.health || '').sort().pop();
      if (/ERR/.test(worst)) return fail('Ceph en HEALTH_ERR.', { detail: det, fix: 'Revisar con la herramienta rook-ceph-tools: ceph status / ceph health detail.' });
      if (/WARN/.test(worst)) return warn('Ceph en HEALTH_WARN.', { detail: det });
      const cap = cc[0].status?.ceph?.capacity;
      const used = cap?.bytesTotal ? (100 * cap.bytesUsed / cap.bytesTotal).toFixed(1) : null;
      return ok(`Ceph HEALTH_OK${used ? ` · uso ${used}%` : ''}.`, { detail: det });
    },
  },
  {
    id: 'HC-CAP-001', category: 'Almacenamiento', title: 'Capacidad usada del almacenamiento',
    severity: 'warn',
    run(m) {
      const rows = [];
      for (const c of m.crs) {
        const cap = c.status?.ceph?.capacity;
        if (cap?.bytesTotal) rows.push([c.kind || c.crd, c.name, (cap.bytesTotal / 1e12).toFixed(2) + ' TB', (100 * cap.bytesUsed / cap.bytesTotal).toFixed(1)]);
        const fs = c.status?.capacity || c.status?.usage;
        if (/filesystem/i.test(c.kind || c.crd) && fs?.total && fs?.used) rows.push([c.kind, c.name, fs.total, ((100 * parseFloat(fs.used)) / parseFloat(fs.total)).toFixed(1)]);
      }
      if (!rows.length) return skip('No se encontró información de capacidad en los CRs.');
      const hot = rows.filter((r) => parseFloat(r[3]) >= 75);
      const table = { head: ['Tipo', 'Nombre', 'Total', 'Uso %'], rows };
      return hot.length ? warn(`${hot.length} sistema(s) por encima del 75 % de uso.`, { table, fix: 'Planificar ampliación de capacidad. Ceph se bloquea en escritura al llegar a full ratio.' }) : ok('Uso de capacidad por debajo del 75 %.', { table });
    },
  },
  {
    id: 'HC-BR-001', category: 'Backup', title: 'Backups fallidos recientes',
    run(m) {
      const bk = m.crs.filter((c) => /^backups\./.test(c.crd) || /Backup$/.test(c.kind || ''));
      if (!bk.length) return skip('No hay recursos de Backup en el bundle.');
      const bad = bk.filter((c) => /fail|error|partial/i.test(String(c.phase)));
      return bad.length
        ? fail(`${bad.length} de ${bk.length} backups fallidos o parciales.`, { detail: bad.slice(0, 30).map((c) => `${c.ns}/${c.name}: ${c.phase}`), fix: 'Revisar los logs del job de backup, la conectividad con el destino S3 y el desfase horario (NTP).' })
        : ok(`${bk.length} backups sin errores.`);
    },
  },
  {
    id: 'HC-EVT-001', category: 'Eventos', title: 'Eventos Warning más frecuentes',
    severity: 'warn',
    run(m) {
      if (!m.events.length) return m.has('health/events.json') ? ok('No hay eventos Warning.') : skip();
      const by = {};
      m.events.forEach((e) => { by[e.reason] = (by[e.reason] || 0) + (e.count || 1); });
      const top = Object.entries(by).sort((a, b) => b[1] - a[1]);
      const serious = top.filter(([r]) => /Failed|BackOff|Unhealthy|Evicted|OOM|NodeNotReady|FailedMount|FailedAttach|FailedScheduling/i.test(r));
      const table = { head: ['Motivo', 'Ocurrencias'], rows: top.slice(0, 15) };
      return serious.length ? warn(`${m.events.length} eventos Warning; destacan: ${serious.slice(0, 4).map(([r, n]) => `${r} (${n})`).join(', ')}.`, { table }) : info(`${m.events.length} eventos Warning.`, { table });
    },
  },
  {
    id: 'HC-SNAP-001', category: 'Almacenamiento', title: 'VolumeSnapshotClasses para los drivers CSI',
    severity: 'warn',
    run(m) {
      if (!m.storageClasses.length) return skip();
      const drivers = new Set(m.snapshotClasses.map((s) => s.driver));
      const csi = [...new Set(m.storageClasses.map((s) => s.provisioner).filter((p) => /csi|spectrumscale|rbd|cephfs/i.test(p)))];
      const missing = csi.filter((p) => !drivers.has(p));
      return missing.length ? warn(`Provisioners CSI sin VolumeSnapshotClass: ${missing.join(', ')}`, { fix: 'Backup & Restore necesita una VolumeSnapshotClass por driver CSI para hacer snapshots.' }) : ok('Todos los drivers CSI tienen VolumeSnapshotClass.');
    },
  },
];
