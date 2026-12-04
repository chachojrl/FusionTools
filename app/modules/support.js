// Paquete para un caso de soporte de IBM: texto del caso, entorno, hallazgos, comandos de recogida
// (must-gather) y nombres a sustituir. Las imágenes de must-gather no se suponen: se descubren en el clúster.

export const SEVERITY = {
  1: { es: 'Severidad 1 — impacto crítico: no se puede usar el producto y las operaciones críticas están paradas. Requiere un contacto disponible 24x7.', en: 'Severity 1 - Critical business impact: the program cannot be used, resulting in a critical impact on operations.' },
  2: { es: 'Severidad 2 — impacto significativo: el producto se puede usar pero con limitaciones graves.', en: 'Severity 2 - Significant business impact: the program is usable but severely limited.' },
  3: { es: 'Severidad 3 — algún impacto: funciones no críticas no están disponibles.', en: 'Severity 3 - Some business impact: the program is usable with less significant features unavailable.' },
  4: { es: 'Severidad 4 — impacto mínimo: consulta o petición no técnica.', en: 'Severity 4 - Minimal business impact: an inquiry or non-technical request.' },
};

export const AREAS = [
  ['install', 'Instalación', 'Installation'],
  ['upgrade', 'Actualización', 'Upgrade'],
  ['operator', 'Operador / consola de Fusion', 'Fusion operator / console'],
  ['gdp', 'Global Data Platform (Storage Scale)', 'Global Data Platform (Storage Scale)'],
  ['df', 'Data Foundation (Ceph)', 'Data Foundation (Ceph)'],
  ['br', 'Backup & Restore', 'Backup & Restore'],
  ['dr', 'Disaster Recovery', 'Disaster Recovery'],
  ['hci', 'Hardware HCI (nodos, red, discos)', 'HCI hardware (nodes, network, disks)'],
  ['other', 'Otro', 'Other'],
];

export const defaults = (m) => ({
  lang: 'en', severity: '3', area: 'operator', caseNo: '', title: '', symptom: '', started: '', impact: '', changes: '', tried: '', contact: '',
  incHealth: true, incPreflight: false, incLogs: true, incBundle: true, ips: false,
  names: suggestNames(m).map(([a, b]) => `${a} = ${b}`).join('\n'),
});

/** Nombres que conviene sustituir: cliente, nombre del clúster y dominio base (del API URL). */
export function suggestNames(m) {
  if (!m) return [];
  const out = [];
  const api = m.infra?.apiURL || '';
  const host = (api.match(/^https?:\/\/api\.([^:/]+)/) || [])[1] || '';
  if (host) {
    const [cluster, ...dom] = host.split('.');
    if (dom.length >= 2) out.push([dom.join('.'), 'example.com']);
    if (cluster && cluster.length >= 3) out.push([cluster, 'cluster']);
  }
  const c = m.manifest?.client;
  if (c && c.length >= 3 && !/ejemplo|example/i.test(c)) out.push([c, 'CLIENT']);
  return out;
}

export function parseNames(txt) {
  return String(txt || '').split('\n').map((l) => l.split('=').map((x) => x.trim())).filter((p) => p.length === 2 && p[0].length >= 3);
}

/** Datos del entorno sacados del bundle. */
export function environment(m, deployment) {
  if (!m) return null;
  const svc = Object.entries(m.fusion.services || {}).filter(([, v]) => v).map(([k]) => k);
  const ready = m.nodes.filter((n) => n.ready).length;
  return {
    product: deployment === 'hci' ? 'IBM Storage Fusion HCI' : 'IBM Storage Fusion (SDS)',
    fusion: m.fusion.version || 'n/a',
    ocp: m.ocp?.version || 'n/a',
    channel: m.ocp?.channel || 'n/a',
    clusterID: m.ocp?.clusterID || 'n/a',
    platform: m.infra?.platform || 'n/a',
    topology: m.infra?.topology || 'n/a',
    nodes: `${m.nodes.length} (${ready} Ready)`,
    services: svc.join(', ') || 'n/a',
    proxy: m.proxy?.enabled ? 'yes' : 'no',
    disconnected: m.mirrors?.length ? 'yes (image mirrors configured)' : 'no',
    collected: m.manifest?.collected_at || 'n/a',
  };
}

const ENV_LABELS = {
  en: { product: 'Product', fusion: 'Fusion version', ocp: 'OpenShift version', channel: 'OpenShift channel', clusterID: 'Cluster ID', platform: 'Platform', topology: 'Topology', nodes: 'Nodes', services: 'Fusion services', proxy: 'Cluster-wide proxy', disconnected: 'Disconnected / mirrored', collected: 'Data collected at' },
  es: { product: 'Producto', fusion: 'Versión de Fusion', ocp: 'Versión de OpenShift', channel: 'Canal de OpenShift', clusterID: 'Cluster ID', platform: 'Plataforma', topology: 'Topología', nodes: 'Nodos', services: 'Servicios de Fusion', proxy: 'Proxy del clúster', disconnected: 'Desconectado / mirror', collected: 'Datos recogidos' },
};
export const envLabels = (lang) => ENV_LABELS[lang] || ENV_LABELS.en;

const T = {
  en: { sev: 'Severity', area: 'Area', started: 'Problem started', symptom: 'Problem description', impact: 'Business impact', changes: 'Recent changes', tried: 'Actions already taken', contact: 'Contact and availability', env: 'Environment', health: 'Health check findings (failed / warning)', pre: 'Preflight findings (failed / warning)', logs: 'Log analysis', known: 'Known issues matched', unknown: 'Most frequent unrecognized errors', spikes: 'Error spikes', att: 'Attached', none: 'not provided', occ: 'occurrences', first: 'first seen' },
  es: { sev: 'Severidad', area: 'Área', started: 'Inicio del problema', symptom: 'Descripción del problema', impact: 'Impacto en el negocio', changes: 'Cambios recientes', tried: 'Acciones ya realizadas', contact: 'Contacto y disponibilidad', env: 'Entorno', health: 'Hallazgos del health check (fallo / aviso)', pre: 'Hallazgos del preflight (fallo / aviso)', logs: 'Análisis de logs', known: 'Problemas conocidos detectados', unknown: 'Errores no reconocidos más frecuentes', spikes: 'Picos de errores', att: 'Adjuntos', none: 'sin indicar', occ: 'ocurrencias', first: 'primera vez' },
};

const iso = (t) => t ? new Date(t).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '';
const bad = (res) => (res?.results || []).filter((r) => r.status === 'fail' || r.status === 'warn');

/** Asunto del caso (corto, para el campo de título del portal). */
export function subject(o, env) {
  const area = AREAS.find((a) => a[0] === o.area);
  const lbl = area ? (o.lang === 'es' ? area[1] : area[2]) : '';
  const pre = env ? `[${env.product.replace('IBM Storage ', '')} ${env.fusion} / OCP ${env.ocp}]` : '[IBM Storage Fusion]';
  return `${pre} ${lbl}: ${o.title || (o.lang === 'es' ? '(título del problema)' : '(problem title)')}`.slice(0, 250);
}

/**
 * Texto del caso. src: { m, env, health, preflight, logs }
 * attachments: nombres de los ficheros que se adjuntarán.
 */
export function caseText(o, src, attachments = []) {
  const t = T[o.lang] || T.en; const L = [];
  const v = (x) => (x && String(x).trim()) || t.none;
  const area = AREAS.find((a) => a[0] === o.area);
  L.push(`${t.sev}: ${SEVERITY[o.severity]?.[o.lang] || o.severity}`);
  L.push(`${t.area}: ${area ? (o.lang === 'es' ? area[1] : area[2]) : o.area}`);
  L.push(`${t.started}: ${o.started ? iso(o.started) : t.none}`, '');
  L.push(`${t.symptom}:`, v(o.symptom), '');
  L.push(`${t.impact}:`, v(o.impact), '');
  L.push(`${t.changes}:`, v(o.changes), '');
  L.push(`${t.tried}:`, v(o.tried), '');
  if (src.env) {
    const lb = envLabels(o.lang);
    L.push(`${t.env}:`, ...Object.entries(src.env).map(([k, x]) => `- ${lb[k]}: ${x}`), '');
  }
  if (o.incHealth && bad(src.health).length) L.push(`${t.health}:`, ...bad(src.health).map((r) => `- [${r.status.toUpperCase()}] ${r.id} ${r.title}: ${r.summary || ''}`.trim()), '');
  if (o.incPreflight && bad(src.preflight).length) L.push(`${t.pre}:`, ...bad(src.preflight).map((r) => `- [${r.status.toUpperCase()}] ${r.id} ${r.title}: ${r.summary || ''}`.trim()), '');
  if (o.incLogs && src.logs) {
    const lg = src.logs;
    L.push(`${t.logs}: ${lg.stats.files} files, ${lg.stats.lines} lines, ${iso(lg.stats.minT)} - ${iso(lg.stats.maxT)}`);
    if (lg.findings.length) L.push(`${t.known}:`, ...lg.findings.slice(0, 10).map((f) => `- [${f.severity}] ${f.title} (${f.count} ${t.occ}, ${t.first} ${iso(f.first)})`));
    const unk = lg.templates.filter((x) => !x.matched && !x.muted && x.lvl >= 3).slice(0, 5);
    if (unk.length) L.push(`${t.unknown}:`, ...unk.map((x) => `- (${x.count}x) ${x.template.slice(0, 200)}`));
    if (lg.spikes.length) L.push(`${t.spikes}: ${lg.spikes.slice(0, 5).map((p) => `${iso(p.t)} (${p.count})`).join(', ')}`);
    L.push('');
  }
  L.push(`${t.contact}:`, v(o.contact));
  if (attachments.length) L.push('', `${t.att}:`, ...attachments.map((a) => '- ' + a));
  return L.join('\n') + '\n';
}

const FUSION_NS_RE = /^(ibm-spectrum-fusion-ns|ibm-spectrum-scale.*|ibm-spectrum-scale-csi|openshift-storage|ibm-backup-restore|ibm-dataprotection.*|ibm-fusion.*|isf-.*|openshift-dr-.*|ramen-.*|ibm-data-cataloging)$/;

/** Pasos para recoger datos adicionales que suele pedir soporte. */
export function collectSteps(m, o) {
  const ns = (m?.namespaces || []).filter((n) => FUSION_NS_RE.test(n));
  const nss = ns.length ? ns : ['ibm-spectrum-fusion-ns'];
  const tag = (o.caseNo || 'caso').replace(/[^\w-]+/g, '');
  const since = o.started ? Math.max(1, Math.ceil((Date.now() - Date.parse(o.started)) / 3600000) + 1) : 0;
  const sinceArg = since && since <= 24 * 14 ? ` --since=${since}h` : '';
  return [
    { kind: 'diag', title: 'Imágenes de must-gather que publican los operadores instalados', cmds: [`oc get csv -A -o jsonpath='{range .items[*]}{.metadata.namespace}{"\\t"}{range .spec.relatedImages[*]}{.image}{" "}{end}{"\\n"}{end}' | tr ' ' '\\n' | grep -i must-gather | sort -u`], note: 'Usa la imagen que corresponda al servicio afectado (Fusion, Scale, Data Foundation, Backup & Restore) y los parámetros que indique la documentación de soporte de tu versión o el ingeniero de IBM.' },
    { kind: 'write', title: 'must-gather de OpenShift', cmds: [`oc adm must-gather --dest-dir=./must-gather-ocp-${tag}`], note: 'Crea un namespace y un pod temporales y escribe en el directorio local. Puede tardar varios minutos.' },
    { kind: 'write', title: 'must-gather del servicio de Fusion afectado', cmds: [`oc adm must-gather --image=<IMAGEN_MUST_GATHER> --dest-dir=./must-gather-fusion-${tag}`], note: 'Sustituye <IMAGEN_MUST_GATHER> por la del paso anterior. En entornos air-gapped, la imagen debe estar replicada en el registry espejo.' },
    { kind: 'write', title: 'Inspección de los namespaces de Fusion y almacenamiento', cmds: [`oc adm inspect ${nss.map((n) => 'ns/' + n).join(' ')} --dest-dir=./inspect-fusion-${tag}${sinceArg}`], note: since ? `--since limita los logs a las últimas ${since} h (desde el inicio indicado del problema).` : 'Indica la fecha de inicio del problema para limitar los logs con --since.' },
    { kind: 'write', title: 'Comprimir para adjuntar al caso', cmds: [`tar czf ${tag}-must-gather.tar.gz must-gather-*-${tag} inspect-fusion-${tag}`], note: 'Antes de subirlo, pásalo por «Limpiar otro fichero» en esta misma página.' },
  ];
}

/** Hallazgos en Markdown para el paquete. */
export function findingsMd(src, o) {
  const L = ['# Findings / Hallazgos', ''];
  for (const [k, res, on] of [['Health check', src.health, o.incHealth], ['Preflight', src.preflight, o.incPreflight]]) {
    if (!on || !res) continue;
    L.push(`## ${k}`, '', '| Status | ID | Check | Summary |', '|---|---|---|---|');
    for (const r of bad(res)) L.push(`| ${r.status} | ${r.id} | ${r.title} | ${String(r.summary || '').replace(/\|/g, '/').replace(/\n/g, ' ')} |`);
    for (const r of bad(res)) if (r.detail?.length) L.push('', `### ${r.id} ${r.title}`, '', ...r.detail.slice(0, 30).map((d) => '- ' + (typeof d === 'string' ? d : JSON.stringify(d))));
    L.push('');
  }
  if (o.incLogs && src.logs) {
    const lg = src.logs;
    L.push('## Logs', '', `Files: ${lg.stats.files} · Lines: ${lg.stats.lines} · Range: ${iso(lg.stats.minT)} - ${iso(lg.stats.maxT)}`, '');
    for (const f of lg.findings.slice(0, 20)) {
      L.push(`### [${f.severity}] ${f.title}`, '', `Occurrences: ${f.count} · First: ${iso(f.first)} · Last: ${iso(f.last)} · Components: ${f.components.slice(0, 4).map((c) => c[0]).join(', ')}`, '');
      if (f.samples?.[0]) L.push('```', f.samples[0].line, '```', '');
    }
    const unk = lg.templates.filter((x) => !x.matched && !x.muted && x.lvl >= 3).slice(0, 15);
    if (unk.length) L.push('### Unrecognized errors (grouped)', '', ...unk.map((x) => `- (${x.count}x, ${x.components.slice(0, 2).map((c) => c[0]).join(', ')}) \`${x.template.slice(0, 300).replace(/`/g, "'")}\``), '');
  }
  return L.join('\n') + '\n';
}
