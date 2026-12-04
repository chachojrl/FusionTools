// Comandos de remediación por regla (preflight y health check).
// Cada función recibe (modelo, contexto, resultado) y devuelve pasos de diag() / fix().
// Criterio: primero diagnosticar con comandos de solo lectura; las correcciones llevan aviso
// y, cuando son delicadas, una nota con el impacto (reinicios, pérdida de datos...).
import { diag, fix, sq, first, moreNote } from '../core/steps.js';
import { minor, cmpVer } from '../core/rules.js';
import { spec } from '../core/matrix.js';

const workers = (m) => m.nodes.filter((n) => n.isWorker && !n.isMaster);
const FUSION_NS = /ibm-spectrum-fusion|ibm-spectrum-scale|ibm-fusion|isf|fusion|openshift-storage|openshift-adp|ibm-backup|dataprotection|ramen|odf|velero/i;
const debugNode = (node, cmd) => `oc debug node/${node} -- chroot /host ${cmd}`;
const RECREATED = /ReplicaSet|StatefulSet|DaemonSet|Job/;

// ---------------------------------------------------------------- comunes
function nodeSteps(bad) {
  const { list, more } = first(bad, 6);
  const steps = [diag('Estado y condiciones de los nodos', ['oc get nodes -o wide', ...list.map((n) => `oc describe node ${n.name} | sed -n '/Conditions:/,/Addresses:/p'`)], moreNote(more, 'nodos'))];
  const notReady = list.filter((n) => !n.ready);
  if (notReady.length) {
    steps.push(diag('Kubelet y CRI-O en los nodos NotReady', notReady.flatMap((n) => [
      debugNode(n.name, 'systemctl status kubelet crio --no-pager'),
      debugNode(n.name, "journalctl -u kubelet --since '-1h' --no-pager | tail -50"),
    ]), `Si "oc debug" no responde porque el nodo está caído, entra por SSH: ${notReady.map((n) => `ssh core@${n.addresses[0] || '<IP>'}`).join(' · ')}`));
    steps.push(fix('Reiniciar kubelet en el nodo', notReady.map((n) => debugNode(n.name, 'systemctl restart kubelet')), 'Solo si el diagnóstico apunta al kubelet. Los pods del nodo no se paran, pero el nodo puede tardar un par de minutos en volver a Ready.'));
  }
  const cordoned = list.filter((n) => n.unschedulable);
  if (cordoned.length) steps.push(fix('Volver a permitir la planificación (uncordon)', cordoned.map((n) => `oc adm uncordon ${n.name}`), 'Confirma antes que nadie tiene el nodo en mantenimiento (drain intencionado).'));
  return steps;
}

function coSteps(bad) {
  return [
    diag('Detalle de los ClusterOperators con problemas', ['oc get co', ...bad.slice(0, 8).flatMap((c) => [
      `oc get co ${c.name} -o jsonpath='{range .status.conditions[*]}{.type}={.status}: {.message}{"\\n"}{end}'`,
      `oc get co ${c.name} -o jsonpath='{range .status.relatedObjects[*]}{.resource} {.namespace}/{.name}{"\\n"}{end}'`,
    ])], 'relatedObjects indica el namespace del operador: revisa allí sus pods y eventos (oc get pods,events -n <ns>).'),
  ];
}

function podSteps(pods, title) {
  const { list, more } = first(pods, 8);
  const steps = [diag(title, list.flatMap((p) => [
    `oc describe pod ${p.name} -n ${p.ns} | tail -30`,
    p.restarts || p.lastTerm.length || p.waiting.some((w) => /CrashLoop/.test(w))
      ? `oc logs ${p.name} -n ${p.ns} --all-containers --previous --tail=100`
      : `oc logs ${p.name} -n ${p.ns} --all-containers --tail=100`,
  ]), moreNote(more, 'pods'))];
  const pull = list.filter((p) => p.waiting.some((w) => /ImagePull|ErrImage/.test(w)));
  if (pull.length) steps.push(diag('Errores de descarga de imagen', [
    ...pull.map((p) => `oc get events -n ${p.ns} --field-selector involvedObject.name=${p.name} | grep -i -E 'pull|image'`),
    "oc get secret/pull-secret -n openshift-config --template='{{index .data \".dockerconfigjson\" | base64decode}}' | grep -o '\"[a-z0-9.-]*icr.io\"'",
    'oc get imagedigestmirrorset,imagecontentsourcepolicy',
  ], 'Causas típicas: falta cp.icr.io en el pull secret, mirror incompleto o proxy que bloquea el registry.'));
  const pending = list.filter((p) => p.phase === 'Pending' && !p.waiting.length);
  if (pending.length) steps.push(diag('Pods Pending: por qué no se planifican', pending.map((p) => `oc get events -n ${p.ns} --field-selector involvedObject.name=${p.name},reason=FailedScheduling`)));
  const oom = list.filter((p) => p.lastTerm.includes('OOMKilled'));
  if (oom.length) steps.push(diag('Límites de memoria de los pods OOMKilled', oom.map((p) => `oc get pod ${p.name} -n ${p.ns} -o jsonpath='{range .spec.containers[*]}{.name}: {.resources}{"\\n"}{end}'`), 'En pods de operadores de IBM no cambies los límites a mano en el Deployment (el operador lo revierte): usa la CR del servicio o abre caso con soporte.'));
  const recreate = list.filter((p) => RECREATED.test(p.owner) && p.phase !== 'Pending');
  if (recreate.length) steps.push(fix('Recrear los pods (los vuelve a crear su controlador)', recreate.map((p) => `oc delete pod ${p.name} -n ${p.ns}`), 'Útil tras corregir la causa (secret, imagen, nodo). No borres pods de StatefulSets de almacenamiento (Ceph/Scale) sin entender antes el estado del clúster.'));
  return steps;
}

// ================================================================ PREFLIGHT
export const preflightSteps = {
  'PF-OCP-001'(m, ctx, r) {
    const sp = spec(ctx.matrix, ctx.target, ctx.deployment);
    const cur = minor(m.ocp.version);
    const steps = [diag('Versión, canal y actualizaciones disponibles', ['oc get clusterversion', 'oc adm upgrade'])];
    if (r.status === 'fail' && sp.ocp) {
      const target = sp.ocp.filter((v) => cmpVer(v, cur) > 0).sort(cmpVer)[0];
      if (target) {
        const [maj, cm] = cur.split('.').map(Number);
        const tm = +target.split('.')[1];
        const cmds = [];
        for (let x = cm + 1; x <= tm; x++) cmds.push(`oc adm upgrade channel stable-${maj}.${x}`, 'oc adm upgrade --to-latest=true', `# esperar a que termine: watch oc get clusterversion,co,mcp`);
        steps.push(fix(`Actualizar OpenShift ${cur} → ${target}`, cmds.join('\n'), `OpenShift se actualiza de minor en minor${tm - cm > 1 ? ` (${tm - cm} saltos)` : ''}. Revisa antes la compatibilidad del resto de operadores y haz backup de etcd. En versiones EUS pares se puede usar la ruta EUS-to-EUS.`));
      } else steps.push(diag('OCP más nuevo que lo soportado', [`# Fusion ${ctx.target} soporta OCP ${sp.ocp.join(', ')}: elige una versión de Fusion más reciente en el selector.`]));
    }
    return steps;
  },
  'PF-UPG-001'(m, ctx, r) {
    const sub = m.subscriptions.find((s) => /isf|fusion/i.test(s.name + s.current + s.installed)) || {};
    const ns = sub.ns || m.fusion.csv?.ns || 'ibm-spectrum-fusion-ns';
    const steps = [diag('Versión instalada, canal y canales disponibles', [
      `oc get subscription -n ${ns}`,
      `oc get csv -n ${ns} | grep -i isf`,
      `oc get packagemanifest isf-operator -n openshift-marketplace -o jsonpath='{range .status.channels[*]}{.name}{" -> "}{.currentCSV}{"\\n"}{end}'`,
    ], 'Compara con la ruta de upgrade de la documentación de Fusion: puede requerir versiones intermedias (y antes, subir OpenShift).')];
    if (r.status === 'fail' && sub.name) {
      steps.push(fix('Cambiar el canal de la suscripción de Fusion (un salto cada vez)', `oc patch subscription ${sub.name} -n ${ns} --type merge -p '{"spec":{"channel":"<canal-siguiente>"}}'`, `Canal actual: ${sub.channel || 'n/d'}; aprobación ${sub.approval || 'n/d'}. Con aprobación Manual hay que aprobar después el InstallPlan. Espera a que todos los servicios de Fusion terminen de actualizarse antes del siguiente salto.`));
    }
    return steps;
  },
  'PF-OCP-002': () => [diag('Estado de la actualización en curso', ['oc get clusterversion', "oc get clusterversion version -o jsonpath='{range .status.conditions[*]}{.type}={.status}: {.message}{\"\\n\"}{end}'", 'oc get co | grep -v -E "True +False +False"', 'oc get mcp'])],
  'PF-CO-001': (m) => coSteps(m.clusterOperators.filter((c) => !c.available || c.degraded)),
  'PF-MCP-001'(m) {
    const bad = m.mcps.filter((p) => p.degraded || p.updating);
    return [
      diag('Estado de los MachineConfigPools', ['oc get mcp', ...bad.map((p) => `oc get mcp ${p.name} -o jsonpath='{range .status.conditions[*]}{.type}={.status}: {.message}{"\\n"}{end}'`), `oc get nodes -o custom-columns=NODO:.metadata.name,ACTUAL:.metadata.annotations.machineconfiguration\\.openshift\\.io/currentConfig,DESEADA:.metadata.annotations.machineconfiguration\\.openshift\\.io/desiredConfig,ESTADO:.metadata.annotations.machineconfiguration\\.openshift\\.io/state`]),
      diag('Logs del machine-config-daemon del nodo afectado', ['oc get pods -n openshift-machine-config-operator -l k8s-app=machine-config-daemon -o wide', 'oc logs -n openshift-machine-config-operator <pod-mcd-del-nodo> -c machine-config-daemon --tail=100'], 'El nodo con ESTADO=Degraded en la tabla anterior es el que hay que mirar.'),
    ];
  },
  'PF-NODE-001': () => [diag('Nodos y roles', ['oc get nodes -L node-role.kubernetes.io/worker,node-role.kubernetes.io/master,topology.kubernetes.io/zone', 'oc get machinesets -n openshift-machine-api'])],
  'PF-NODE-002': (m) => nodeSteps(m.nodes.filter((n) => !n.ready || n.unschedulable)),
  'PF-NODE-003'(m) {
    const bad = m.nodes.filter((n) => n.pressure.length);
    const steps = [diag('Origen de la presión de recursos', ['oc adm top nodes', 'oc adm top pods -A --sort-by=memory | head -20', ...bad.filter((n) => n.pressure.includes('DiskPressure')).map((n) => debugNode(n.name, 'df -h /var /var/lib/containers'))])];
    const disk = bad.filter((n) => n.pressure.includes('DiskPressure'));
    if (disk.length) steps.push(fix('Liberar imágenes no usadas en los nodos con DiskPressure', disk.map((n) => debugNode(n.name, 'crictl rmi --prune')), 'Borra solo imágenes que ningún contenedor usa. Si /var sigue lleno, revisa logs y volúmenes emptyDir grandes.'));
    return steps;
  },
  'PF-CAP-001': () => [diag('Recursos asignados y uso real', ['oc adm top nodes', "oc describe nodes -l node-role.kubernetes.io/worker | grep -E '^Name:|cpu |memory ' | grep -v -E 'Allocatable|Capacity'"], 'Para ganar capacidad: escalar el MachineSet (oc scale machineset <ms> -n openshift-machine-api --replicas=N) en IPI, o añadir nodos en UPI/bare metal.')],
  'PF-NODE-004'(m, ctx) {
    const steps = [diag('Etiquetas y zonas de los nodos', ['oc get nodes -L cluster.ocs.openshift.io/openshift-storage,topology.kubernetes.io/zone -l node-role.kubernetes.io/worker'])];
    if (ctx.services.includes('df')) {
      const unl = workers(m).filter((n) => !('cluster.ocs.openshift.io/openshift-storage' in n.labels)).slice(0, 3);
      if (unl.length) steps.push(fix('Etiquetar nodos para Data Foundation', unl.map((n) => `oc label node ${n.name} cluster.ocs.openshift.io/openshift-storage=""`), 'Elige 3 nodos (idealmente uno por zona) con discos libres. Los nodos propuestos son los primeros workers sin la etiqueta: ajústalos.'));
    }
    if (ctx.services.includes('gdp')) steps.push(diag('Global Data Platform', ['# Los nodos de Storage Scale se seleccionan en la consola de Fusion al configurar el servicio; no hace falta etiquetarlos a mano.']));
    return steps;
  },
  'PF-GPU-001': () => [diag('GPUs y NVIDIA GPU Operator', ["oc get nodes -o custom-columns=NODO:.metadata.name,GPU:.status.capacity.nvidia\\.com/gpu,MODELO:.metadata.labels.nvidia\\.com/gpu\\.product", 'oc get csv -A | grep -i -E "gpu|nfd"', 'oc get clusterpolicy -A', 'oc get pods -n nvidia-gpu-operator'], 'Content Aware Storage necesita Node Feature Discovery y el NVIDIA GPU Operator instalados desde OperatorHub, con una ClusterPolicy en estado ready.')],
  'PF-NODE-007': (m) => [diag('Versiones de kernel y MCP', ['oc get nodes -o custom-columns=NODO:.metadata.name,KERNEL:.status.nodeInfo.kernelVersion,OS:.status.nodeInfo.osImage', 'oc get mcp'])],
  'PF-DISK-001'(m) {
    const sn = m.nodes.filter((n) => n.disks && !n.disks.some((d) => d.free)).slice(0, 6);
    return [
      diag('Discos de los nodos de almacenamiento', sn.map((n) => debugNode(n.name, 'lsblk -f -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINT,ROTA'))),
      fix('Limpiar un disco que tiene restos (particiones / firmas antiguas)', sn.slice(0, 2).map((n) => `${debugNode(n.name, 'wipefs -a /dev/<disco>')}\n${debugNode(n.name, 'sgdisk --zap-all /dev/<disco>')}`), '⚠ DESTRUCTIVO: borra todo el contenido del disco. Confirma con el cliente y con lsblk que no es el disco del sistema ni tiene datos. Sustituye <disco> (p. ej. sdb, nvme1n1).'),
    ];
  },
  'PF-NTP-001'(m) {
    const bad = m.nodes.filter((n) => n.chrony && !n.chrony.synced).concat(m.nodes.filter((n) => n.chrony?.synced)).slice(0, 4);
    return [
      diag('Estado de chrony en los nodos', bad.flatMap((n) => [debugNode(n.name, 'chronyc tracking'), debugNode(n.name, 'chronyc sources -v')])),
      fix('Configurar los servidores NTP del cliente (MachineConfig para master y worker)', [`NTP=<servidor-ntp-del-cliente>
cat > chrony.conf <<EOF
server $NTP iburst
driftfile /var/lib/chrony/drift
makestep 1.0 3
rtcsync
logdir /var/log/chrony
EOF
B64=$(base64 < chrony.conf | tr -d '\\n')
for role in master worker; do
cat <<EOF | oc apply -f -
apiVersion: machineconfiguration.openshift.io/v1
kind: MachineConfig
metadata:
  name: 99-$role-chrony
  labels:
    machineconfiguration.openshift.io/role: $role
spec:
  config:
    ignition:
      version: 3.2.0
    storage:
      files:
      - path: /etc/chrony.conf
        mode: 420
        overwrite: true
        contents:
          source: data:text/plain;charset=utf-8;base64,$B64
EOF
done
watch oc get mcp`], 'Provoca un reinicio escalonado de todos los nodos (lo gestiona el MCP). Hazlo en ventana de cambio y antes de instalar Fusion.'),
    ];
  },
  'PF-NET-001'(m) {
    const nodes = m.nodes.filter((n) => n.addresses[0]);
    const [a, b] = nodes;
    return [
      diag('Configuración de red del clúster', ['oc get network.config cluster -o jsonpath=\'{.status.networkType} MTU={.status.clusterNetworkMTU}{"\\n"}\'', 'oc get network.operator cluster -o jsonpath=\'{.spec.defaultNetwork}{"\\n"}\'']),
      a && b ? diag(`MTU real entre ${a.name} y ${b.name}`, [debugNode(a.name, `ping -M do -s 1472 -c 3 ${b.addresses[0]}`), debugNode(a.name, `ping -M do -s 8972 -c 3 ${b.addresses[0]}`)], 'El primero comprueba MTU 1500 y el segundo 9000 (jumbo). Si el de 1500 falla, hay un equipo de red con MTU menor en el camino.') : null,
      diag('Cambiar la MTU del clúster', ['# Es una migración en caliente con reinicios: sigue el procedimiento oficial "Changing the MTU for the cluster network" de OpenShift.']),
    ].filter(Boolean);
  },
  'PF-PROXY-001'(m) {
    const missing = ['.svc', '.cluster.local'].filter((x) => !m.proxy.noProxy.includes(x));
    const steps = [diag('Configuración del proxy', ["oc get proxy cluster -o jsonpath='{.spec}{\"\\n\"}'", "oc get proxy cluster -o jsonpath='{.status.noProxy}{\"\\n\"}'"])];
    if (missing.length) {
      const specNp = m.proxy.noProxy.split(',').filter(Boolean);
      const val = [...new Set([...specNp, ...missing])].join(',');
      steps.push(fix('Añadir dominios internos a noProxy', `oc patch proxy/cluster --type=merge -p ${sq(JSON.stringify({ spec: { noProxy: val } }))}`, 'Revisa el valor antes de aplicarlo: se ha construido a partir del noProxy actual. Cambiar el proxy reinicia nodos (MachineConfig).'));
    }
    return steps;
  },
  'PF-REG-001': () => [
    diag('Registries presentes en el pull secret (sin mostrar credenciales)', ["oc get secret/pull-secret -n openshift-config --template='{{index .data \".dockerconfigjson\" | base64decode}}' | grep -o '\"[a-z0-9.-]*\\.[a-z]*\":' | tr -d '\":'"]),
    fix('Añadir la entitlement key de IBM al pull secret global', [`oc get secret/pull-secret -n openshift-config --template='{{index .data ".dockerconfigjson" | base64decode}}' > pull-secret.json
oc registry login --registry="cp.icr.io" --auth-basic="cp:<ENTITLEMENT_KEY>" --to=pull-secret.json
oc set data secret/pull-secret -n openshift-config --from-file=.dockerconfigjson=pull-secret.json
rm -f pull-secret.json`], 'La entitlement key se obtiene en myibm.ibm.com/products-services/containerlibrary. El cambio se propaga a los nodos sin reiniciarlos.'),
  ],
  'PF-REG-002': () => [
    diag('Mirrors configurados', ['oc get imagedigestmirrorset -o yaml | grep -E "source|- "', 'oc get imagecontentsourcepolicy']),
    fix('Ejemplo de ImageDigestMirrorSet para los registries de IBM', [`cat <<EOF | oc apply -f -
apiVersion: config.openshift.io/v1
kind: ImageDigestMirrorSet
metadata:
  name: ibm-fusion-mirror
spec:
  imageDigestMirrors:
  - source: cp.icr.io/cp
    mirrors: [<registry-del-cliente>/cp]
  - source: icr.io/cpopen
    mirrors: [<registry-del-cliente>/cpopen]
EOF`], 'Lo normal es usar el IDMS que genera oc-mirror (carpeta results-*/). Este es solo de referencia. Aplicarlo reinicia los nodos.'),
  ],
  'PF-CAT-001'(m) {
    const bad = m.catalogSources.filter((c) => c.state && c.state !== 'READY');
    return [
      diag('Estado de los catálogos', ['oc get catalogsource -A', ...bad.flatMap((c) => [`oc get pods -n ${c.ns} -l olm.catalogSource=${c.name}`, `oc describe pod -n ${c.ns} -l olm.catalogSource=${c.name} | tail -20`])]),
      fix('Recrear el pod del catálogo', bad.map((c) => `oc delete pod -n ${c.ns} -l olm.catalogSource=${c.name}`), 'Solo tras corregir la causa (acceso al registry, mirror, proxy). OLM vuelve a crear el pod.'),
    ];
  },
  'PF-STO-001'(m) {
    const def = m.storageClasses.filter((s) => s.isDefault);
    return [fix('Dejar solo una StorageClass por defecto', def.slice(1).map((s) => `oc patch storageclass ${s.name} -p '{"metadata":{"annotations":{"storageclass.kubernetes.io/is-default-class":"false"}}}'`), `Se propone mantener "${def[0]?.name}" como default; cambia la elección si debe ser otra.`)];
  },
};

// ================================================================ HEALTH
export const healthSteps = {
  'HC-FUS-001'(m) {
    const c = m.fusion.csv;
    return [diag('Operador de Fusion', ['oc get csv -A | grep -i -E "fusion|isf"', ...(c ? [`oc describe csv ${c.name} -n ${c.ns} | tail -30`, `oc get pods -n ${c.ns}`, `oc get events -n ${c.ns} --sort-by=.lastTimestamp | tail -20`] : [])])];
  },
  'HC-CSV-001'(m) {
    const { list, more } = first(m.csvs.filter((c) => c.phase !== 'Succeeded'), 6);
    return [diag('Operadores que no están en Succeeded', list.flatMap((c) => [`oc describe csv ${c.name} -n ${c.ns} | sed -n '/Conditions:/,$p' | tail -20`, `oc get installplan,subscription -n ${c.ns}`, `oc get events -n ${c.ns} --sort-by=.lastTimestamp | tail -15`]), moreNote(more, 'operadores'))];
  },
  'HC-IP-001'(m) {
    const pend = m.installPlans.filter((p) => p.approved === false && p.phase === 'RequiresApproval');
    // OLM deja InstallPlans antiguos sin aprobar: solo hay que aprobar el que referencia cada Subscription.
    const refs = new Map(m.subscriptions.filter((s) => s.planRef).map((s) => [`${s.ns}/${s.planRef}`, s.name]));
    const current = pend.filter((p) => refs.has(`${p.ns}/${p.name}`));
    const stale = pend.length - current.length;
    const nss = [...new Set(pend.map((p) => p.ns))];
    const subsNoRef = m.subscriptions.filter((s) => nss.includes(s.ns) && !s.planRef);
    return [
      diag('InstallPlan vigente de cada Subscription', nss.slice(0, 8).map((ns) => `oc get subscription -n ${ns} -o jsonpath='{range .items[*]}{.metadata.name}{" -> "}{.status.installPlanRef.name}{" ("}{.status.currentCSV}{")"}{"\\n"}{end}'`),
        stale ? `${stale} de los ${pend.length} InstallPlans pendientes no los referencia ninguna Subscription: son antiguos (sustituidos) y no hay que aprobarlos.` : ''),
      diag(current.length ? 'Qué instala cada InstallPlan vigente' : 'Qué instalaría cada InstallPlan pendiente (probablemente obsoletos: no requieren acción)', (current.length ? current : pend).slice(0, 10).map((p) => `oc get installplan ${p.name} -n ${p.ns} -o jsonpath='{.spec.clusterServiceVersionNames}{"\\n"}'`)),
      fix('Aprobar el InstallPlan vigente', [
        ...current.slice(0, 10).map((p) => `oc patch installplan ${p.name} -n ${p.ns} --type merge -p '{"spec":{"approved":true}}'  # ${refs.get(`${p.ns}/${p.name}`)}`),
        ...(current.length ? [] : subsNoRef.slice(0, 6).map((s) => `oc patch installplan "$(oc get subscription ${s.name} -n ${s.ns} -o jsonpath='{.status.installPlanRef.name}')" -n ${s.ns} --type merge -p '{"spec":{"approved":true}}'`)),
      ], 'Aprobar un InstallPlan actualiza el operador (y en Fusion, sus servicios). Hazlo en la ventana de cambio y en el orden que indique la guía de upgrade. Un InstallPlan puede cubrir varias Subscriptions del mismo namespace.'),
    ];
  },
  'HC-CO-001': (m) => coSteps(m.clusterOperators.filter((c) => !c.available || c.degraded)),
  'HC-NODE-001': (m) => nodeSteps(m.nodes.filter((n) => !n.ready || n.pressure.length || n.unschedulable)),
  'HC-NODE-002': () => [diag('Qué consume los recursos', ['oc adm top nodes', 'oc adm top pods -A --sort-by=cpu | head -20', 'oc adm top pods -A --sort-by=memory | head -20'])],
  'HC-POD-001': (m) => podSteps(m.pods.filter((p) => FUSION_NS.test(p.ns) && p.phase !== 'Succeeded' && (p.phase !== 'Running' || !p.ready)), 'Detalle y logs de los pods'),
  'HC-POD-002'(m) {
    const bad = m.pods.filter((p) => p.restarts >= 5).sort((a, b) => b.restarts - a.restarts);
    return podSteps(bad, 'Por qué se reinician (logs del contenedor anterior)').filter((s) => s.kind === 'diag');
  },
  'HC-POD-003'(m) {
    const failed = m.pods.filter((p) => p.phase === 'Failed');
    const steps = [diag('Pods con problemas en todo el clúster', ['oc get pods -A --field-selector=status.phase!=Running,status.phase!=Succeeded', "oc get pods -A | grep -E 'BackOff|Err|Invalid'"])];
    if (failed.length) steps.push(fix(`Limpiar ${failed.length} pod(s) en estado Failed (p. ej. Evicted)`, 'oc delete pods -A --field-selector=status.phase=Failed', 'Solo elimina pods ya terminados; no afecta a las aplicaciones. Antes, revisa por qué se desalojaron (presión del nodo).'));
    return steps;
  },
  'HC-PVC-001'(m) {
    const { list, more } = first(m.pvcs.filter((p) => p.phase !== 'Bound'), 8);
    const scs = [...new Set(list.map((p) => p.sc).filter(Boolean))];
    return [
      diag('Por qué no se aprovisionan', [...list.map((p) => `oc get events -n ${p.ns} --field-selector involvedObject.name=${p.name}`), ...scs.map((s) => `oc get storageclass ${s} -o jsonpath='{.provisioner} {.volumeBindingMode}{"\\n"}'`)], `${moreNote(more, 'PVCs')} Con volumeBindingMode WaitForFirstConsumer es normal estar Pending hasta que un pod use el PVC.`),
      diag('Pods del driver CSI', ['oc get pods -A | grep -i -E "csi|provisioner" | grep -v Running']),
    ];
  },
  'HC-PV-001'(m) {
    const { list, more } = first(m.pvs.filter((p) => ['Released', 'Failed'].includes(p.phase)), 10);
    return [
      diag('PVs liberados y su política', ["oc get pv -o custom-columns=PV:.metadata.name,ESTADO:.status.phase,POLITICA:.spec.persistentVolumeReclaimPolicy,SC:.spec.storageClassName,CLAIM:.spec.claimRef.name | grep -E 'Released|Failed'"], moreNote(more, 'PVs')),
      fix('Eliminar los PVs liberados', list.map((p) => `oc delete pv ${p.name}`), '⚠ Con reclaimPolicy Retain, borrar el PV NO borra el volumen en el backend (Ceph/Scale): queda huérfano y ocupando espacio. Confirma con el cliente que los datos no se necesitan y limpia también el volumen en el almacenamiento.'),
    ];
  },
  'HC-CR-001'(m) {
    const bad = m.crs.filter((c) => (c.conditions || []).some((x) => (/^(Ready|Available|Healthy|Succeeded|Reconciled|Established)$/i.test(x.type) && String(x.status) === 'False') || (/^(Degraded|Failed|Error|ReconcileFailed)$/i.test(x.type) && String(x.status) === 'True')) || /fail|error|degraded|unhealthy|HEALTH_ERR/i.test(String(c.phase)));
    const { list, more } = first(bad, 8);
    return [diag('Detalle de los recursos con error', list.map((c) => `oc describe ${c.crd} ${c.name}${c.ns ? ' -n ' + c.ns : ''} | sed -n '/Status:/,$p' | head -40`), moreNote(more, 'recursos'))];
  },
  'HC-CEPH-001'(m) {
    const ns = m.crs.find((c) => /^cephclusters\./.test(c.crd))?.ns || 'openshift-storage';
    const t = (c) => `oc rsh -n ${ns} deploy/rook-ceph-tools ${c}`;
    return [
      fix('Habilitar la herramienta rook-ceph-tools (si no existe)', `oc patch OCSInitialization ocsinit -n ${ns} --type json --patch '[{"op":"replace","path":"/spec/enableCephTools","value":true}]'`, 'No afecta a los datos: solo despliega un pod de utilidades.'),
      diag('Diagnóstico de Ceph', [t('ceph status'), t('ceph health detail'), t('ceph osd tree'), t('ceph df'), t('ceph osd df')]),
    ];
  },
  'HC-CAP-001'(m) {
    const ceph = m.crs.find((c) => /^cephclusters\./.test(c.crd));
    const fs = m.crs.filter((c) => /^filesystems\.scale/.test(c.crd));
    const s = [];
    if (ceph) s.push(diag('Uso de Ceph por pool', [`oc rsh -n ${ceph.ns} deploy/rook-ceph-tools ceph df`, `oc rsh -n ${ceph.ns} deploy/rook-ceph-tools ceph osd df`], 'Ceph pasa a solo lectura al llegar a full_ratio (95 % por defecto). Por encima del 75 %, planifica ampliar OSDs.'));
    if (fs.length) s.push(diag('Uso de Storage Scale', [`oc get pods -n ${fs[0].ns} -l app.kubernetes.io/name=core -o name | head -1`, ...fs.map((f) => `oc exec -n ${f.ns} <pod-core> -c gpfs -- mmdf ${f.name}`)]));
    return s;
  },
  'HC-BR-001'(m) {
    const bk = m.crs.filter((c) => (/^backups\./.test(c.crd) || /Backup$/.test(c.kind || '')) && /fail|error|partial/i.test(String(c.phase)));
    const { list, more } = first(bk, 5);
    const ns = [...new Set(m.pods.filter((p) => /backup|velero|adp/i.test(p.ns)).map((p) => p.ns))][0] || 'ibm-backup-restore';
    return [
      diag('Detalle de los backups fallidos', list.map((c) => `oc describe ${c.crd} ${c.name} -n ${c.ns} | sed -n '/Status:/,$p' | head -40`), moreNote(more, 'backups')),
      diag('Destino S3 y servicios de Backup & Restore', ['oc get backupstoragelocations.velero.io -A', `oc get pods -n ${ns}`, `for p in $(oc get pods -n ${ns} -o name); do oc logs -n ${ns} $p --all-containers --since=24h 2>/dev/null | grep -i -E 'error|fail' | tail -5; done`]),
      diag('Hora de los nodos (el desfase rompe la firma de S3)', m.nodes.slice(0, 3).map((n) => debugNode(n.name, 'chronyc tracking'))),
    ];
  },
  'HC-EVT-001'(m) {
    const by = {};
    m.events.forEach((e) => { by[e.reason] = (by[e.reason] || 0) + (e.count || 1); });
    const top = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([r]) => r);
    return [diag('Eventos Warning recientes', ['oc get events -A --field-selector type=Warning --sort-by=.lastTimestamp | tail -40', ...top.map((r) => `oc get events -A --field-selector reason=${r} --sort-by=.lastTimestamp | tail -15`)])];
  },
  'HC-SNAP-001'(m) {
    const drivers = new Set(m.snapshotClasses.map((s) => s.driver));
    const missing = [...new Set(m.storageClasses.map((s) => s.provisioner).filter((p) => /csi|spectrumscale|rbd|cephfs/i.test(p)))].filter((p) => !drivers.has(p));
    return [
      diag('VolumeSnapshotClasses existentes', ['oc get volumesnapshotclass']),
      fix('Crear la VolumeSnapshotClass que falta', missing.map((d) => `cat <<EOF | oc apply -f -
apiVersion: snapshot.storage.k8s.io/v1
kind: VolumeSnapshotClass
metadata:
  name: ${d.replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-')}-snapclass
driver: ${d}
deletionPolicy: Delete
EOF`), 'Para Storage Scale suele bastar así. Los drivers de Ceph (rbd/cephfs) necesitan además parameters (clusterID y secretos): copia esos valores de la StorageClass correspondiente.'),
    ];
  },
};
