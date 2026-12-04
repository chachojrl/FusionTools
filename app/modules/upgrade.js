// Preparación para actualizar Fusion (upgrade readiness) a partir del bundle y la matriz.
// Ruta y compatibilidad salen de la matriz; el estado, del modelo y del health check. El canal de la
// suscripción no se supone: se consulta en el clúster.
import { spec, upgradeCheck, cmpVer, versions } from './../core/matrix.js';

export const FUSION_NS = 'ibm-spectrum-fusion-ns';
const minor = (v) => (String(v || '').match(/^(\d+\.\d+)/) || [])[1] || '';
const D = (title, cmds, note = '') => ({ kind: 'diag', title, cmds: [].concat(cmds), note });

/** Versiones de destino posibles: mayores que la instalada. */
export function targets(matrix, current) {
  const vs = versions(matrix);
  return current ? vs.filter((v) => cmpVer(v, minor(current)) > 0) : vs;
}

/** Destino por defecto: la versión más alta con actualización directa desde la instalada (si la matriz lo documenta). */
export function defaultTarget(matrix, current, deployment) {
  const ts = targets(matrix, current);
  const direct = ts.filter((v) => upgradeCheck(spec(matrix, v, deployment), current, v)?.status === 'ok');
  return direct.sort((a, b) => cmpVer(b, a))[0] || ts.sort((a, b) => cmpVer(a, b))[0] || '';
}

/** health: resultados del health check (state.results.health.results) */
export function readiness(m, health, matrix, o) {
  const C = [];
  const add = (status, area, title, detail = '', steps = []) => C.push({ status, area, title, detail, steps });
  const cur = m.fusion.version, target = o.target, dep = o.deployment;
  const sp = spec(matrix, target, dep);
  const ocpMin = minor(m.ocp?.version);
  const hr = Object.fromEntries((health || []).map((r) => [r.id, r]));

  // ---- Ruta y compatibilidad (matriz)
  if (!m.fusion.installed) add('fail', 'Ruta', 'Fusion no está instalado en este clúster', 'No hay nada que actualizar: usa el runbook de instalación.');
  else if (!cur) add('warn', 'Ruta', 'No se pudo leer la versión instalada de Fusion', 'Revisa el CSV del operador.', [D('Versión del operador de Fusion', `oc get csv -n ${FUSION_NS}`)]);
  else {
    const u = upgradeCheck(sp, cur, target);
    if (!sp.exists) add('warn', 'Ruta', `La matriz no tiene datos de Fusion ${target} ${dep.toUpperCase()}`);
    else if (u?.status === 'ok') add('ok', 'Ruta', `Actualización directa soportada: ${cur} → ${target}`, `La matriz permite actualizar a ${target} desde ${u.allowed.join(', ')}.`);
    else if (u?.status === 'no') add('fail', 'Ruta', `No hay actualización directa de ${cur} a ${target}`, `Según la matriz, a ${target} se llega desde ${u.allowed.join(', ')}: planifica versiones intermedias.`);
    else if (u?.status === 'same') add('info', 'Ruta', `Ya está en ${target}`);
    else if (u?.status === 'downgrade') add('fail', 'Ruta', `${target} es anterior a la versión instalada (${cur})`);
    else add('warn', 'Ruta', 'La matriz no documenta desde qué versiones se actualiza a ' + target);
  }
  if (sp.exists && sp.ocp?.length && ocpMin) {
    if (sp.ocp.includes(ocpMin)) add('ok', 'Ruta', `OpenShift ${m.ocp.version} soportado por Fusion ${target}`, `Versiones soportadas: ${sp.ocp.join(', ')}.`);
    else {
      const now = cur ? spec(matrix, minor(cur), dep) : null;
      const both = now?.ocp ? sp.ocp.filter((x) => now.ocp.includes(x)) : [];
      add('fail', 'Ruta', `OpenShift ${m.ocp.version} no está soportado por Fusion ${target}`,
        `Fusion ${target} soporta OpenShift ${sp.ocp.join(', ')}.${both.length ? ` Versiones soportadas tanto por la versión actual de Fusion como por ${target}: ${both.join(', ')}.` : ''} Consulta en la guía el orden de actualización de OpenShift y Fusion.`);
    }
  }

  // ---- Estado de OpenShift
  if (m.ocp) {
    if (m.ocp.progressing) add('fail', 'OpenShift', 'Hay una actualización de OpenShift en curso', m.ocp.progressingMsg, [D('Estado de la actualización', 'oc get clusterversion')]);
    else if (m.ocp.failing) add('fail', 'OpenShift', 'ClusterVersion con errores (Failing)', '', [D('Detalle', "oc get clusterversion -o jsonpath='{.items[0].status.conditions}' | jq")]);
    else add('ok', 'OpenShift', 'ClusterVersion estable');
  }
  const coBad = m.clusterOperators.filter((c) => c.degraded || !c.available);
  if (m.clusterOperators.length) coBad.length ? add('fail', 'OpenShift', `${coBad.length} ClusterOperator(s) degradados o no disponibles`, coBad.map((c) => c.name).join(', '), [D('ClusterOperators con problemas', 'oc get co | grep -v -E "True +False +False"')]) : add('ok', 'OpenShift', 'ClusterOperators disponibles y sin degradar');
  const mcpBad = m.mcps.filter((p) => p.degraded || p.updating);
  if (m.mcps.length) mcpBad.length ? add('fail', 'OpenShift', 'MachineConfigPools actualizándose o degradados', mcpBad.map((p) => p.name).join(', '), [D('Estado de los pools', 'oc get mcp')]) : add('ok', 'OpenShift', 'MachineConfigPools actualizados');
  const nBad = m.nodes.filter((n) => !n.ready || n.unschedulable || n.pressure.length);
  if (m.nodes.length) nBad.length ? add('fail', 'OpenShift', `${nBad.length} nodo(s) no Ready, cordoned o con presión`, nBad.map((n) => n.name).join(', '), [D('Nodos', 'oc get nodes')]) : add('ok', 'OpenShift', `${m.nodes.length} nodos Ready y planificables`);

  // ---- Operadores
  const csvBad = m.csvs.filter((c) => c.phase && c.phase !== 'Succeeded');
  if (m.csvs.length) csvBad.length ? add('fail', 'Operadores', `${csvBad.length} operador(es) no están en Succeeded`, csvBad.map((c) => `${c.display} (${c.phase})`).join(', '), [D('CSVs', "oc get csv -A | grep -v Succeeded")]) : add('ok', 'Operadores', 'Todos los operadores en Succeeded');
  const subs = m.subscriptions.filter((s) => /isf|fusion/i.test(s.name));
  const pending = m.installPlans.filter((p) => p.approved === false && p.phase === 'RequiresApproval');
  const pendFusion = pending.filter((p) => subs.some((s) => s.planRef === p.name));
  if (pendFusion.length) add('warn', 'Operadores', 'La suscripción de Fusion tiene un InstallPlan esperando aprobación', `${pendFusion.map((p) => `${p.name}: ${p.csvs.join(', ')}`).join(' · ')}. Comprueba qué versión instala antes de aprobarlo.`, [D('InstallPlans de Fusion', `oc get installplan -n ${FUSION_NS}`)]);
  else if (pending.length) add('info', 'Operadores', `${pending.length} InstallPlan(s) pendientes en otros operadores`, 'No bloquean la actualización de Fusion; revisa en el health check si conviene aprobarlos o limpiarlos.');
  for (const s of subs) {
    if (s.approval === 'Automatic') add('warn', 'Operadores', `Suscripción ${s.name} en aprobación automática`, `Canal ${s.channel}. En automático, OLM puede actualizar el operador en cuanto haya una versión nueva en el canal. Para controlar el momento, pásala a Manual.`, [{ kind: 'fix', title: 'Cambiar a aprobación manual', cmds: [`oc patch subscription ${s.name} -n ${s.ns} --type merge -p '{"spec":{"installPlanApproval":"Manual"}}'`] }]);
    else add('ok', 'Operadores', `Suscripción ${s.name}: aprobación ${s.approval || 'n/d'}, canal ${s.channel || 'n/d'}`);
  }

  // ---- Catálogos y air-gapped
  const catBad = m.catalogSources.filter((c) => c.state && c.state !== 'READY');
  if (m.catalogSources.length) catBad.length ? add('fail', 'Catálogos', 'Catálogos de operadores no disponibles', catBad.map((c) => `${c.name} (${c.state})`).join(', '), [D('Estado de los catálogos', 'oc get catalogsource -A -o wide')]) : add('ok', 'Catálogos', 'Catálogos de operadores en READY');
  if (m.mirrors.length) add('warn', 'Catálogos', 'Clúster air-gapped (IDMS/ICSP): hay que replicar antes el contenido de la nueva versión',
    'Actualiza el ImageSetConfiguration (catálogo y paquetes de la versión objetivo), replica con oc-mirror, aplica los recursos generados y comprueba que el CatalogSource ofrece la versión nueva. El runbook de la herramienta lo genera.',
    [D('Versión que ofrece el catálogo', `oc get packagemanifest isf-operator -n openshift-marketplace -o jsonpath='{range .status.channels[*]}{.name}{" -> "}{.currentCSV}{"\\n"}{end}'`)]);

  // ---- Salud de Fusion y del almacenamiento (health check)
  const H = [['HC-FUS-001', 'Fusion'], ['HC-CR-001', 'Fusion'], ['HC-POD-001', 'Fusion'], ['HC-CEPH-001', 'Almacenamiento'], ['HC-CAP-001', 'Almacenamiento'], ['HC-PVC-001', 'Almacenamiento'], ['HC-BR-001', 'Backup']];
  if (!health) add('warn', 'Salud', 'No se ha ejecutado el health check', 'Ejecútalo para incluir el estado de Fusion, del almacenamiento y de los backups.');
  for (const [id, area] of H) {
    const r = hr[id];
    if (!r || r.status === 'skip' || r.status === 'info') continue;
    add(r.status === 'ok' ? 'ok' : r.status, area, r.title, r.summary, r.steps || []);
  }
  add('info', 'Backup', 'Backup de las aplicaciones y de la configuración antes de actualizar', 'Confirma con el cliente que hay un backup reciente y correcto de las aplicaciones críticas y haz un backup de etcd (fase "Antes de actualizar").');

  const order = { fail: 0, warn: 1, info: 2, ok: 3 };
  C.sort((a, b) => order[a.status] - order[b.status]);
  const fails = C.filter((c) => c.status === 'fail').length, warns = C.filter((c) => c.status === 'warn').length;
  return { checks: C, fails, warns, ready: !fails, plan: plan(m, o) };
}

/** Pasos de la actualización. */
export function plan(m, o) {
  const sds = o.deployment === 'sds';
  const master = m.nodes.find((n) => n.isMaster)?.name || '<nodo-control>';
  const sub = m.subscriptions.find((s) => /isf|fusion/i.test(s.name));
  const P = [];
  P.push({ title: 'Antes de actualizar', steps: [
    { kind: 'diag', title: 'Bundle "antes" con el collector (guárdalo para compararlo después)', cmds: ['bash collector.sh'] },
    { kind: 'diag', title: 'Notas de la versión y ruta de actualización de la guía de Fusion ' + o.target, cmds: [] },
    { kind: 'fix', title: 'Backup de etcd', cmds: [`oc debug --as-root node/${master}`, '# dentro del pod de depuración:', 'chroot /host', '/usr/local/bin/cluster-backup.sh /home/core/assets/backup'], note: 'Copia el contenido de /home/core/assets/backup fuera del clúster.' },
    { kind: 'diag', title: 'Backup reciente y correcto de las aplicaciones críticas', cmds: [] },
    ...(m.mirrors.length ? [{ kind: 'diag', title: 'Contenido de la versión nueva replicado en el registry espejo', cmds: [`oc get packagemanifest isf-operator -n openshift-marketplace -o jsonpath='{range .status.channels[*]}{.name}{" -> "}{.currentCSV}{"\\n"}{end}'`] }] : []),
  ] });
  if (sds) P.push({ title: 'Actualizar el operador de Fusion (SDS)', steps: [
    { kind: 'diag', title: 'Canal que corresponde a la versión objetivo', cmds: [`oc get packagemanifest isf-operator -n openshift-marketplace -o jsonpath='{range .status.channels[*]}{.name}{" -> "}{.currentCSV}{"\\n"}{end}'`], note: `Canal actual: ${sub?.channel || 'n/d'}. Elige el canal cuyo CSV es la versión ${o.target}.` },
    { kind: 'fix', title: 'Cambiar el canal de la suscripción', cmds: [`oc patch subscription ${sub?.name || 'isf-operator'} -n ${sub?.ns || FUSION_NS} --type merge -p '{"spec":{"channel":"<CANAL>"}}'`] },
    { kind: 'fix', title: 'Aprobar el InstallPlan (aprobación manual)', cmds: [`oc get installplan -n ${sub?.ns || FUSION_NS}`, `oc patch installplan <NOMBRE> -n ${sub?.ns || FUSION_NS} --type merge -p '{"spec":{"approved":true}}'`], note: 'Comprueba en la columna CSV que instala la versión esperada.' },
    { kind: 'diag', title: 'El operador llega a Succeeded con la versión nueva', cmds: [`oc get csv -n ${sub?.ns || FUSION_NS} -w`] },
    { kind: 'diag', title: 'Servicios de Fusion actualizados', cmds: [], note: 'Revisa en la consola de Fusion y en la guía si algún servicio necesita una actualización aparte después del operador.' },
  ] });
  else P.push({ title: 'Actualizar Fusion HCI', steps: [
    { kind: 'diag', title: 'Actualización desde la consola de Fusion según la guía de HCI de la versión', cmds: [], note: 'La guía de HCI indica qué componentes (firmware, OpenShift, Fusion) se actualizan y en qué orden.' },
    { kind: 'diag', title: 'Progreso de la actualización', cmds: ['oc get clusterversion', `oc get csv -n ${FUSION_NS}`, 'oc get nodes'] },
  ] });
  P.push({ title: 'Después de actualizar', steps: [
    { kind: 'diag', title: 'Sin pods con problemas en los namespaces de Fusion', cmds: ["oc get pods -A | grep -i -E 'fusion|isf|scale|backup|ibm' | grep -v -E 'Running|Completed'"] },
    { kind: 'diag', title: 'Bundle "después" con el collector y comparación con el de antes', cmds: ['bash collector.sh   # luego: Comparar bundles en la herramienta'] },
    { kind: 'diag', title: 'Prueba de backup y restauración de una aplicación', cmds: [] },
  ] });
  return P;
}

export function markdown(m, r, o) {
  const ST = { fail: 'FALLO', warn: 'AVISO', ok: 'OK', info: 'INFO' };
  const L = [`# Preparación para la actualización — Fusion ${m.fusion.version || '?'} → ${o.target} (${o.deployment.toUpperCase()})`, '',
    `- Cliente: ${m.manifest.client || '—'}`, `- OpenShift: ${m.ocp?.version || '—'}`, `- Datos del bundle: ${m.manifest.collected_at || '—'}`, `- Resultado: ${r.ready ? 'sin bloqueos' : `${r.fails} bloqueo(s)`}, ${r.warns} aviso(s)`, '', '## Comprobaciones', ''];
  for (const c of r.checks) {
    L.push(`- **${ST[c.status]}** · ${c.area} · ${c.title}${c.detail ? `  \n  ${c.detail}` : ''}`);
    for (const s of c.steps || []) if (s.cmds?.length) L.push('', '  ```bash', ...s.cmds.map((x) => '  ' + x), '  ```', '');
  }
  for (const p of r.plan) {
    L.push('', `## ${p.title}`, '');
    for (const s of p.steps) {
      L.push(`- [ ] ${s.kind === 'fix' ? '**[modifica el clúster]** ' : ''}${s.title}${s.note ? `  \n  _${s.note}_` : ''}`);
      if (s.cmds.length) L.push('', '  ```bash', ...s.cmds.map((x) => '  ' + x), '  ```', '');
    }
  }
  return L.join('\n') + '\n';
}
