// Generador de runbook, YAML de instalación y asistente air-gapped.
// Solo genera formatos estables y documentados de OpenShift/OLM/oc-mirror. Lo que depende de la versión de
// Fusion (canal de la suscripción, imagen del catálogo, paquetes por servicio) es editable y va acompañado
// del comando que lo consulta en el clúster: no se inventa.
import { SERVICE_LABELS, spec } from '../core/matrix.js';

export const FUSION_NS = 'ibm-spectrum-fusion-ns';
export const FUSION_PKG = 'isf-operator';
export const IBM_CATALOG = 'icr.io/cpopen/ibm-operator-catalog:latest';
const list = (s) => String(s || '').split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
const ocpMinor = (v) => (String(v || '').match(/^(\d+\.\d+)/) || [])[1] || '';
const FULL = /^\d+\.\d+\.\d+$/;
/** Ruta de una imagen dentro del registry espejo (oc-mirror v2 conserva la ruta de origen sin el host). */
export const mirrorPath = (img) => String(img || '').replace(/^[^/]+\//, '');
const q = (s) => (/^[\w./:@-]+$/.test(String(s)) ? String(s) : JSON.stringify(String(s)));

export function defaults(target) {
  return {
    deployment: 'sds', version: target || '', services: ['gdp', 'br'], ocpVersion: '4.16', ocpNew: false,
    cluster: '', domain: '', internet: 'direct', proxy: '', noProxy: '', registry: '', regUser: '', hasCA: false,
    catalogName: 'ibm-operator-catalog', catalogImage: IBM_CATALOG, channel: '', approval: 'Manual',
    ibmPackages: FUSION_PKG, rhPackages: '', extraImages: '', mirrorOcp: false, ocpMin: '', ocpMax: '', client: '', author: '',
    mirrorMode: 'm2d', workdir: '/opt/fusion-mirror', checks: {},
  };
}

/** Respuestas del cuestionario de sitio → campos del runbook. */
export function fromSurvey(a) {
  const o = {};
  if (a.deployment) o.deployment = a.deployment;
  if (a.version) o.version = a.version;
  if (a.services) o.services = list(a.services);
  if (a.ocpVersion) o.ocpVersion = a.ocpVersion;
  if (a.client) o.client = a.client;
  if (a.ocpExisting) o.ocpNew = a.ocpExisting === 'no';
  for (const k of ['cluster', 'domain', 'proxy', 'registry']) if (a[k]) o[k] = String(a[k]).trim();
  if (['direct', 'proxy', 'airgap'].includes(a.internet)) o.internet = a.internet;
  if (a.ca === 'si' || a.proxyTls === 'si' || a.s3Cert === 'si') o.hasCA = true;
  return o;
}

export const isAir = (i) => i.internet === 'airgap';
const reg = (i) => i.registry || '<REGISTRY>:<PUERTO>';
const chan = (i) => i.channel || '<CANAL>';

// ================================================================ YAML
export function installYaml(i) {
  const src = isAir(i) ? '<CATALOGSOURCE_GENERADO_POR_OC_MIRROR>' : i.catalogName;
  const docs = [
    `apiVersion: v1\nkind: Namespace\nmetadata:\n  name: ${FUSION_NS}`,
  ];
  if (!isAir(i)) docs.push(`apiVersion: operators.coreos.com/v1alpha1\nkind: CatalogSource\nmetadata:\n  name: ${i.catalogName}\n  namespace: openshift-marketplace\nspec:\n  displayName: IBM Operator Catalog\n  publisher: IBM\n  sourceType: grpc\n  image: ${q(i.catalogImage)}\n  updateStrategy:\n    registryPoll:\n      interval: 45m`);
  docs.push(`apiVersion: operators.coreos.com/v1\nkind: OperatorGroup\nmetadata:\n  name: isf-operatorgroup\n  namespace: ${FUSION_NS}\nspec:\n  targetNamespaces:\n  - ${FUSION_NS}`);
  docs.push(`apiVersion: operators.coreos.com/v1alpha1\nkind: Subscription\nmetadata:\n  name: ${FUSION_PKG}\n  namespace: ${FUSION_NS}\nspec:\n  name: ${FUSION_PKG}\n  channel: ${q(chan(i))}\n  source: ${q(src)}\n  sourceNamespace: openshift-marketplace\n  installPlanApproval: ${i.approval}`);
  const head = [`# IBM Storage Fusion ${i.version || ''} — operador (Fusion SDS)`, `# Generado por Fusion Delivery Toolkit. Revisa los valores marcados con <...> antes de aplicar.`,
    `# Canal: ${i.channel ? i.channel : 'consúltalo con el comando del paso "Canal de la suscripción" del runbook'}`];
  if (isAir(i)) head.push('# Air-gapped: el CatalogSource lo genera oc-mirror en working-dir/cluster-resources; pon su nombre en "source".');
  return head.join('\n') + '\n---\n' + docs.join('\n---\n') + '\n';
}

export function iscYaml(i) {
  const L = ['kind: ImageSetConfiguration', 'apiVersion: mirror.openshift.io/v2alpha1', 'mirror:'];
  const m = ocpMinor(i.ocpVersion);
  if (i.mirrorOcp) {
    L.push('  platform:', '    channels:', `    - name: stable-${m || '<4.X>'}`);
    if ((i.ocpMin && !FULL.test(i.ocpMin)) || (i.ocpMax && !FULL.test(i.ocpMax))) L.push('      # ATENCIÓN: minVersion y maxVersion deben ser versiones completas (4.X.Z)');
    if (i.ocpMin) L.push(`      minVersion: ${i.ocpMin}`);
    if (i.ocpMax || i.ocpMin) L.push(`      maxVersion: ${i.ocpMax || i.ocpMin}`);
    L.push('    graph: true');
  }
  L.push('  operators:', `  - catalog: ${i.catalogImage}`, '    packages:');
  for (const p of list(i.ibmPackages).length ? list(i.ibmPackages) : [FUSION_PKG]) {
    L.push(`    - name: ${p}`);
    if (p === FUSION_PKG && i.channel) L.push('      channels:', `      - name: ${q(i.channel)}`);
  }
  const rh = list(i.rhPackages);
  if (rh.length) { L.push(`  - catalog: registry.redhat.io/redhat/redhat-operator-index:v${m || '<4.X>'}`, '    packages:'); rh.forEach((p) => L.push(`    - name: ${p}`)); }
  const extra = list(i.extraImages);
  if (extra.length) { L.push('  additionalImages:'); extra.forEach((x) => L.push(`  - name: ${x}`)); }
  return `# oc-mirror v2 — ${new Date().toISOString().slice(0, 10)}\n# Paquetes IBM: añade los que la guía air-gapped de Fusion ${i.version || ''} indique para cada servicio.\n` + L.join('\n') + '\n';
}

export function installConfigFragment(i) {
  const L = ['# Fragmento para install-config.yaml (instalación nueva de OpenShift)'];
  if (i.internet === 'proxy') L.push('proxy:', `  httpProxy: ${q(i.proxy || 'http://<proxy>:<puerto>')}`, `  httpsProxy: ${q(i.proxy || 'http://<proxy>:<puerto>')}`, `  noProxy: ${q(noProxy(i))}`);
  if (i.hasCA || isAir(i)) L.push('additionalTrustBundlePolicy: ' + (isAir(i) ? 'Always' : 'Proxyonly'), 'additionalTrustBundle: |', '  -----BEGIN CERTIFICATE-----', `  <CA ${isAir(i) ? 'del registry espejo' : 'corporativa / del proxy'} en PEM>`, '  -----END CERTIFICATE-----');
  if (isAir(i)) L.push('imageDigestSources:', '- mirrors:', `  - ${reg(i)}/openshift/release`, '  source: quay.io/openshift-release-dev/ocp-v4.0-art-dev', '- mirrors:', `  - ${reg(i)}/openshift/release-images`, '  source: quay.io/openshift-release-dev/ocp-release',
    `# pullSecret: solo con las credenciales del registry espejo: '{"auths":{"${reg(i)}":{"auth":"<base64 usuario:contraseña>"}}}'`);
  if (L.length === 1) L.push('# Sin proxy, CA ni registry espejo: no hace falta nada adicional en install-config.yaml.');
  return L.join('\n') + '\n';
}

export function noProxy(i) {
  const base = i.noProxy ? list(i.noProxy) : [];
  if (i.cluster && i.domain) base.push(`.${i.cluster}.${i.domain}`);
  base.push('.svc', '.cluster.local', 'localhost', '127.0.0.1');
  if (i.registry) base.push(i.registry.replace(/:\d+$/, ''));
  return [...new Set(base)].join(',');
}

// ================================================================ runbook
const S = (id, kind, title, cmds = [], note = '') => ({ id, kind, title, cmds: [].concat(cmds).filter(Boolean), note });

export function phases(i) {
  const hci = i.deployment === 'hci', air = isAir(i), R = reg(i);
  const P = [];
  P.push({ id: 'pre', title: 'Antes de ir al cliente', steps: [
    S('pre-survey', 'diag', 'Cuestionario de sitio sin bloqueantes y con las obligatorias respondidas', [], 'Pestaña Alertas del cuestionario.'),
    hci ? S('pre-net', 'diag', 'Plan de red HCI validado y entregado al equipo de red; registros DNS creados', [], 'Ejecuta el script de verificación del planificador de red desde la red del cliente.') : S('pre-pf', 'diag', 'Preflight del clúster sin fallos', ['bash collector.sh   # luego carga el bundle y revisa Preflight']),
    S('pre-keys', 'diag', 'Pull secret de Red Hat y entitlement key de IBM disponibles', ['# La entitlement key se guarda solo en una variable de entorno de la sesión, nunca en ficheros del repositorio:', 'read -rs IBM_ENTITLEMENT_KEY && export IBM_ENTITLEMENT_KEY']),
    S('pre-ent', 'diag', 'La entitlement key funciona contra cp.icr.io', ['printf \'%s\' "$IBM_ENTITLEMENT_KEY" | podman login cp.icr.io -u cp --password-stdin'], air ? 'Desde el bastión con internet que hará el mirror.' : ''),
    i.internet === 'proxy' ? S('pre-proxy', 'diag', 'Salida por el proxy hacia los registries', [`curl -sS -o /dev/null -w '%{http_code}\\n' -x ${q(i.proxy || 'http://<proxy>:<puerto>')} https://cp.icr.io/v2/`, `curl -sS -o /dev/null -w '%{http_code}\\n' -x ${q(i.proxy || 'http://<proxy>:<puerto>')} https://registry.redhat.io/v2/`], 'Un 401 es correcto (responde y pide credenciales); un error de conexión o de certificado no.') : null,
    i.internet === 'direct' ? S('pre-egress', 'diag', 'Salida directa hacia los registries', ["curl -sS -o /dev/null -w '%{http_code}\\n' https://cp.icr.io/v2/", "curl -sS -o /dev/null -w '%{http_code}\\n' https://registry.redhat.io/v2/"], 'Un 401 es correcto.') : null,
  ].filter(Boolean) });

  if (air) P.push({ id: 'mirror', title: 'Air-gapped: réplica de imágenes', steps: [
    S('m-tools', 'diag', 'oc y oc-mirror v2 instalados en el bastión (misma versión menor que OpenShift)', ['oc version --client', 'oc mirror --v2 --help | head -5']),
    S('m-auth', 'diag', 'Credenciales para los registries de origen y destino', ['mkdir -p "${XDG_RUNTIME_DIR}/containers"', '# Copia ahí el pull secret de Red Hat como auth.json y añade IBM y el registry espejo:', 'cp pull-secret.json "${XDG_RUNTIME_DIR}/containers/auth.json"', 'printf \'%s\' "$IBM_ENTITLEMENT_KEY" | podman login cp.icr.io -u cp --password-stdin', `podman login ${R}${i.regUser ? ` -u ${i.regUser}` : ''}`]),
    S('m-ca', 'host', 'El bastión confía en la CA del registry espejo', [`sudo mkdir -p /etc/containers/certs.d/${R}`, `sudo cp /ruta/ca-registry.crt /etc/containers/certs.d/${R}/ca.crt`, `curl -sS -o /dev/null -w '%{http_code}\\n' --cacert /ruta/ca-registry.crt https://${R}/v2/`],
      i.hasCA ? 'Sin esto, la carga al registry falla con "x509: certificate signed by unknown authority". Hazlo en cada bastión que hable con el registry.' : 'Solo si el registry usa un certificado de una CA interna. Un 401 o 200 en el curl indica que el certificado es de confianza.'),
    S('m-isc', 'diag', 'Guarda el ImageSetConfiguration como imageset-config.yaml y revisa los paquetes', [], 'Está en el anexo de este runbook y en la pestaña Air-gapped.'),
    ...(i.mirrorMode === 'm2m'
      ? [S('m-m2m', 'write', 'Réplica directa al registry (bastión con acceso a internet y al registry)', [`oc mirror -c imageset-config.yaml --workspace file://${i.workdir} docker://${R} --v2`])]
      : [S('m-space', 'diag', 'Espacio libre en el directorio de trabajo (lado con internet y lado desconectado)', [`mkdir -p ${i.workdir} && df -h ${i.workdir}`], 'OpenShift y los catálogos completos ocupan decenas o cientos de GB: deja margen. El tamaño real lo da el du del paso siguiente.'),
        S('m-m2d', 'write', 'Réplica a disco (lado con internet)', [`oc mirror -c imageset-config.yaml file://${i.workdir} --v2`, `du -sh ${i.workdir}`]),
        S('m-move', 'diag', 'Transporte al lado desconectado', [`find ${i.workdir} -type f | wc -l && du -sb ${i.workdir}   # anota ambos valores y compáralos en el lado desconectado`, '# Lleva: el directorio completo (incluido working-dir), imageset-config.yaml y los binarios oc y oc-mirror de la misma versión'], 'La carga necesita el mismo imageset-config.yaml y oc-mirror en el lado desconectado.'),
        S('m-d2m', 'write', 'Carga del disco al registry (lado desconectado)', [`oc mirror -c imageset-config.yaml --from file://${i.workdir} docker://${R} --v2`])]),
    S('m-check', 'diag', 'Las imágenes están en el registry espejo', [
      `skopeo inspect --no-tags docker://${R}/${mirrorPath(i.catalogImage)} | jq -r '.Digest'`,
      ...(list(i.rhPackages).length && ocpMinor(i.ocpVersion) ? [`skopeo inspect --no-tags docker://${R}/redhat/redhat-operator-index:v${ocpMinor(i.ocpVersion)} | jq -r '.Digest'`] : []),
      ...list(i.extraImages).map((x) => `skopeo inspect --no-tags docker://${R}/${mirrorPath(x)} | jq -r '.Digest'`),
      ...(i.mirrorOcp ? [`skopeo list-tags docker://${R}/openshift/release-images | jq -r '.Tags[]' | head`] : []),
    ], 'Cada comando debe devolver un digest sha256.'),
    S('m-res', 'diag', 'Recursos generados para el clúster (IDMS, ITMS y CatalogSource)', [`ls ${i.workdir}/working-dir/cluster-resources/`]),
  ] });

  if (!hci) {
    const cl = [];
    if (air) {
      cl.push(S('c-hub', 'fix', 'Desactiva los catálogos por defecto (no son accesibles sin internet)', [`oc patch OperatorHub cluster --type json -p '[{"op":"add","path":"/spec/disableAllDefaultSources","value":true}]'`]));
      cl.push(S('c-regca', 'fix', 'Confianza en la CA del registry espejo', [`oc create configmap registry-cas -n openshift-config --from-file=${R.replace(':', '..')}=/ruta/ca-registry.crt`, `oc patch image.config.openshift.io/cluster --type merge -p '{"spec":{"additionalTrustedCA":{"name":"registry-cas"}}}'`], 'Si el registry usa un puerto, en el nombre de la clave los ":" se escriben "..".'));
      cl.push(S('c-res', 'fix', 'Aplica los recursos generados por oc-mirror', [`oc apply -f ${i.workdir}/working-dir/cluster-resources/`, 'oc get imagedigestmirrorset,imagetagmirrorset', 'oc get catalogsource -n openshift-marketplace'], 'Los IDMS provocan una actualización de los nodos (MachineConfig): espera a que termine.'));
      cl.push(S('c-mcp', 'diag', 'Espera a que los nodos apliquen la configuración', ['oc get mcp', 'oc wait mcp --all --for=condition=Updated=True --timeout=60m']));
    }
    if (i.internet === 'proxy') cl.push(S('c-proxy', 'diag', 'Proxy del clúster configurado', ["oc get proxy cluster -o jsonpath='{.spec}{\"\\n\"}'"], `Si falta, configúralo con el paso siguiente. noProxy recomendado: ${noProxy(i)}`));
    if (i.internet === 'proxy' || i.hasCA) cl.push(S('c-ca', 'fix', 'CA corporativa de confianza en el clúster' + (i.internet === 'proxy' ? ' y proxy' : ''), [
      'oc create configmap user-ca-bundle -n openshift-config --from-file=ca-bundle.crt=/ruta/ca-corporativa.pem',
      i.internet === 'proxy' ? `oc patch proxy/cluster --type merge -p '{"spec":{"httpProxy":"${i.proxy || '<proxy>'}","httpsProxy":"${i.proxy || '<proxy>'}","noProxy":"${noProxy(i)}","trustedCA":{"name":"user-ca-bundle"}}}'` : `oc patch proxy/cluster --type merge -p '{"spec":{"trustedCA":{"name":"user-ca-bundle"}}}'`,
    ], 'Provoca una actualización de los nodos: hazlo en la ventana de cambio.'));
    cl.push(S('c-pull', 'fix', 'Añade la entitlement key de IBM al pull secret global', [
      `oc get secret/pull-secret -n openshift-config --template='{{index .data ".dockerconfigjson" | base64decode}}' > pull-secret.json`,
      air ? `oc registry login --registry=${R} --auth-basic='<usuario>:<contraseña>' --to=pull-secret.json` : 'oc registry login --registry=cp.icr.io --auth-basic="cp:${IBM_ENTITLEMENT_KEY}" --to=pull-secret.json',
      'oc set data secret/pull-secret -n openshift-config --from-file=.dockerconfigjson=pull-secret.json',
      'rm -f pull-secret.json',
    ], air ? 'En air-gapped, el clúster solo necesita las credenciales del registry espejo.' : 'Borra el fichero al terminar: contiene credenciales.'));
    P.push({ id: 'cluster', title: 'Preparar OpenShift', steps: cl });

    P.push({ id: 'install', title: 'Instalar el operador de Fusion', steps: [
      S('i-chan', 'diag', 'Canal de la suscripción y versión que instala', [
        ...(air ? ['oc get catalogsource -n openshift-marketplace   # nombre del CatalogSource generado → campo "source"'] : []),
        `oc get packagemanifest ${FUSION_PKG} -n openshift-marketplace -o jsonpath='{range .status.channels[*]}{.name}{" -> "}{.currentCSV}{"\\n"}{end}'`,
      ], i.channel ? `Canal elegido: ${i.channel}.` : 'Elige el canal cuyo CSV corresponde a la versión que vas a instalar y escríbelo en el formulario.'),
      S('i-apply', 'fix', 'Aplica el YAML de instalación (pestaña YAML)', ['oc apply -f fusion-install.yaml']),
      ...(i.approval === 'Manual' ? [S('i-ip', 'fix', 'Aprueba el InstallPlan (aprobación manual)', [`oc get installplan -n ${FUSION_NS}`, `oc patch installplan <NOMBRE> -n ${FUSION_NS} --type merge -p '{"spec":{"approved":true}}'`], 'Comprueba antes qué CSV instala: columna CSV del primer comando.')] : []),
      S('i-csv', 'diag', 'El operador termina en estado Succeeded', [`oc get csv -n ${FUSION_NS} -w`, `oc get pods -n ${FUSION_NS}`]),
      S('i-ui', 'diag', 'Consola de Fusion accesible', ["oc get route -A | grep -i -E 'fusion|isf'"]),
    ] });
  } else {
    P.push({ id: 'hci', title: 'Instalación de Fusion HCI', steps: [
      S('h-site', 'diag', 'Racks colocados, alimentación A/B conectada y uplinks cableados según el plan de red', []),
      S('h-wizard', 'diag', 'Asistente de instalación con los valores de la pestaña "Resumen para la instalación" del planificador de red', []),
      air ? S('h-reg', 'diag', 'Registry empresarial configurado según la guía de HCI de la versión', [], `El ImageSetConfiguration del anexo sirve de base para OpenShift y el catálogo de IBM; los repositorios exactos los indica la guía de HCI.${i.hasCA ? ' Incluye la CA del registry en la configuración del registry de HCI.' : ''}`) : null,
      S('h-ocp', 'diag', 'OpenShift operativo tras la instalación', ['oc get clusterversion', 'oc get co | grep -v -E "True +False +False"', 'oc get nodes']),
      S('h-fusion', 'diag', 'Operador de Fusion instalado', [`oc get csv -n ${FUSION_NS}`, `oc get pods -n ${FUSION_NS} | grep -v -E 'Running|Completed'`]),
    ].filter(Boolean) });
  }

  const svc = i.services.map((s) => SERVICE_LABELS[s] || s);
  P.push({ id: 'services', title: 'Servicios y configuración', steps: [
    S('s-enable', 'diag', `Activar servicios desde la consola de Fusion: ${svc.join(', ') || '—'}`, [], 'Sigue el orden y los requisitos de la guía de la versión para cada servicio.'),
    i.services.includes('br') ? S('s-bkp', 'diag', 'Backup & Restore: ubicación de backup (S3) y una política de prueba', [], 'Si el S3 usa una CA interna, añádela antes de crear la ubicación.') : null,
    i.services.includes('dr') ? S('s-dr', 'diag', 'Disaster Recovery: conexión entre clústeres y prueba de failover planificada', []) : null,
    S('s-pods', 'diag', 'Sin pods con problemas en los namespaces de Fusion', ["oc get pods -A | grep -i -E 'fusion|isf|scale|backup|ibm' | grep -v -E 'Running|Completed'"]),
  ].filter(Boolean) });

  P.push({ id: 'post', title: 'Cierre', steps: [
    S('p-hc', 'diag', 'Health check con el collector: sin fallos', ['bash collector.sh   # carga el bundle en la herramienta → Health check']),
    S('p-asbuilt', 'diag', 'Inventario as-built y documentación entregados al cliente', []),
    S('p-handover', 'diag', 'Traspaso a operación: accesos, contactos de soporte IBM (ICN) y procedimientos', []),
  ] });
  return P;
}

/** Avisos sobre los datos introducidos. */
export function warnings(i, matrix = null) {
  const w = [];
  const sp = matrix && i.version ? spec(matrix, i.version, i.deployment) : null;
  const m = ocpMinor(i.ocpVersion);
  if (sp?.ocp?.length && m && !sp.ocp.includes(m)) w.push(`OpenShift ${m} no figura entre las versiones soportadas por Fusion ${i.version} ${i.deployment.toUpperCase()} en la matriz (${sp.ocp.join(', ')}).`);
  if (isAir(i) && i.mirrorOcp) for (const [k, l] of [['ocpMin', 'mínima'], ['ocpMax', 'máxima']]) if (i[k] && !FULL.test(i[k])) w.push(`Versión ${l} de OpenShift "${i[k]}": oc-mirror necesita la versión completa (4.X.Z), por ejemplo ${i[k]}.0 o la última z publicada.`);
  if (isAir(i) && i.mirrorOcp && m && ((i.ocpMin && ocpMinor(i.ocpMin) !== m) || (i.ocpMax && ocpMinor(i.ocpMax) !== m))) w.push(`Las versiones a replicar no son de OpenShift ${m}: revisa el canal stable-${m}.`);
  if (isAir(i) && i.mirrorOcp && FULL.test(i.ocpMin || '') && i.ocpMin === i.ocpMax) w.push(`Versión mínima y máxima iguales (${i.ocpMin}): solo se replica esa release. Confirma que es la z que vas a instalar (la guía de HCI o el canal stable-${ocpMinor(i.ocpMin)} indican la recomendada); para pasar después a otra z tendrás que replicar de nuevo.`);
  if (isAir(i) && /:latest$/.test(i.catalogImage)) w.push('El catálogo usa la etiqueta latest: en air-gapped es mejor una etiqueta fija para que la réplica sea reproducible.');
  if (i.deployment === 'sds' && !i.channel) w.push('Sin canal de suscripción: el YAML lleva <CANAL>. Consúltalo con el primer paso de "Instalar el operador".');
  if (isAir(i) && !i.registry) w.push('Air-gapped sin registry espejo: indica host y puerto.');
  if (isAir(i) && !ocpMinor(i.ocpVersion)) w.push('Indica la versión de OpenShift (4.X) para el índice de operadores de Red Hat y el canal de plataforma.');
  if (isAir(i) && list(i.ibmPackages).length <= 1) w.push(`Solo se replica ${FUSION_PKG}: añade los paquetes que la guía air-gapped de la versión indique para los servicios elegidos.`);
  if (i.internet === 'proxy' && !i.proxy) w.push('Indica la URL del proxy.');
  if (isAir(i) && i.mirrorOcp && !i.ocpMin) w.push('Replicar OpenShift sin versión mínima descarga todo el canal: fija minVersion y maxVersion.');
  return w;
}

export function markdown(i, checks = {}, matrix = null) {
  const L = [`# Runbook de instalación — IBM Storage Fusion ${i.version || ''} ${i.deployment.toUpperCase()}`, '',
    ...(i.client ? [`- Cliente: ${i.client}`] : []), `- Clúster: ${i.cluster && i.domain ? `${i.cluster}.${i.domain}` : '—'}`, `- OpenShift: ${i.ocpVersion || '—'}`,
    ...(i.deployment === 'sds' || isAir(i) ? [`- Catálogo de IBM: ${i.catalogImage}`] : []), `- Servicios: ${i.services.map((s) => SERVICE_LABELS[s] || s).join(', ') || '—'}`,
    `- Conectividad: ${{ direct: 'salida directa', proxy: `proxy ${i.proxy || ''}`, airgap: `air-gapped (registry ${i.registry || '—'})` }[i.internet]}`, `- Generado: ${new Date().toLocaleString('es-ES')}${i.author ? ` por ${i.author}` : ''}`, ''];
  const w = warnings(i, matrix);
  if (w.length) { L.push('> **Pendiente:**'); w.forEach((x) => L.push(`> - ${x}`)); L.push(''); }
  for (const p of phases(i)) {
    L.push(`## ${p.title}`, '');
    for (const s of p.steps) {
      L.push(`- [${checks[s.id] ? 'x' : ' '}] ${s.kind === 'fix' ? '**[modifica el clúster]** ' : s.kind === 'write' ? '**[escribe en disco o registry]** ' : s.kind === 'host' ? '**[modifica el bastión]** ' : ''}${s.title}`);
      if (s.note) L.push(`  _${s.note}_`);
      if (s.cmds.length) L.push('', '  ```bash', ...s.cmds.map((c) => '  ' + c), '  ```', '');
    }
    L.push('');
  }
  const annex = [];
  if (isAir(i)) annex.push(['imageset-config.yaml', iscYaml(i)]);
  if (i.deployment === 'sds') annex.push(['fusion-install.yaml', installYaml(i)]);
  if (i.deployment === 'sds' && i.ocpNew) annex.push(['Fragmento de install-config.yaml', installConfigFragment(i)]);
  if (annex.length) {
    L.push('## Anexos', '');
    annex.forEach(([t, y]) => L.push(`### ${t}`, '', '```yaml', y.trimEnd(), '```', ''));
  }
  return L.join('\n');
}
