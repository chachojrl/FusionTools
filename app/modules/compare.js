// Comparador de dos bundles (antes / después): qué ha cambiado en el clúster y en el health check.
const ORDER = { fail: 0, warn: 1, info: 2, ok: 3, skip: 4 };
const r1 = (x) => Math.round(x * 10) / 10;

/** Compara dos listas por clave. fields: [[etiqueta, fn]] → filas added/removed/changed. */
function diffBy(a, b, key, fields, label = (x) => key(x)) {
  const A = new Map(a.map((x) => [key(x), x])), B = new Map(b.map((x) => [key(x), x]));
  const rows = [];
  for (const [k, x] of A) if (!B.has(k)) rows.push({ change: 'removed', item: label(x), before: fields.map(([l, f]) => `${l}: ${f(x) ?? '—'}`).join(' · '), after: '' });
  for (const [k, y] of B) {
    const x = A.get(k);
    if (!x) { rows.push({ change: 'added', item: label(y), before: '', after: fields.map(([l, f]) => `${l}: ${f(y) ?? '—'}`).join(' · ') }); continue; }
    const ch = fields.filter(([, f]) => String(f(x) ?? '') !== String(f(y) ?? ''));
    if (ch.length) rows.push({ change: 'changed', item: label(y), before: ch.map(([l, f]) => `${l}: ${f(x) ?? '—'}`).join(' · '), after: ch.map(([l, f]) => `${l}: ${f(y) ?? '—'}`).join(' · ') });
  }
  return rows.sort((p, q) => p.change.localeCompare(q.change) || String(p.item).localeCompare(String(q.item)));
}

export function compareModels(a, b) {
  const S = [];
  const kv = (title, pairs) => {
    const rows = pairs.filter(([, x, y]) => String(x ?? '') !== String(y ?? '')).map(([item, x, y]) => ({ change: 'changed', item, before: x ?? '—', after: y ?? '—' }));
    S.push({ id: title, title, rows });
  };
  kv('Clúster y versiones', [
    ['OpenShift', a.ocp?.version, b.ocp?.version], ['Canal de OpenShift', a.ocp?.channel, b.ocp?.channel], ['Plataforma', a.infra?.platform, b.infra?.platform],
    ['IBM Storage Fusion', a.fusion.version, b.fusion.version], ['Operador de Fusion', a.fusion.csv?.name, b.fusion.csv?.name],
    ['Red (tipo · MTU)', a.network && `${a.network.type} · ${a.network.mtu}`, b.network && `${b.network.type} · ${b.network.mtu}`],
    ['Proxy', a.proxy?.enabled ? a.proxy.https || a.proxy.http : 'No', b.proxy?.enabled ? b.proxy.https || b.proxy.http : 'No'],
    ['Mirrors (IDMS/ICSP)', a.mirrors.map((x) => x.name).join(', ') || 'No', b.mirrors.map((x) => x.name).join(', ') || 'No'],
    ...Object.keys({ ...a.fusion.services, ...b.fusion.services }).map((k) => [`Servicio: ${k}`, a.fusion.services[k] ? 'Detectado' : 'No', b.fusion.services[k] ? 'Detectado' : 'No']),
  ]);
  S.push({ id: 'nodes', title: 'Nodos', rows: diffBy(a.nodes, b.nodes, (n) => n.name, [['Roles', (n) => n.roles.join(',')], ['Estado', (n) => (n.ready ? 'Ready' : 'NotReady') + (n.unschedulable ? ' (cordoned)' : '')], ['vCPU', (n) => n.cpu], ['GiB', (n) => n.memGi.toFixed(0)], ['kubelet', (n) => n.kubelet], ['SO', (n) => n.os]]) });
  S.push({ id: 'co', title: 'ClusterOperators', rows: diffBy(a.clusterOperators, b.clusterOperators, (c) => c.name, [['Versión', (c) => c.version], ['Estado', (c) => (c.degraded ? 'Degraded' : c.available ? 'Available' : 'No disponible')]]) });
  S.push({ id: 'csv', title: 'Operadores (CSV)', rows: diffBy(a.csvs, b.csvs, (c) => `${c.ns}/${c.display}`, [['Versión', (c) => c.version], ['Fase', (c) => c.phase]], (c) => `${c.display} (${c.ns})`) });
  S.push({ id: 'subs', title: 'Suscripciones', rows: diffBy(a.subscriptions, b.subscriptions, (s) => `${s.ns}/${s.name}`, [['Canal', (s) => s.channel], ['Catálogo', (s) => s.source], ['Aprobación', (s) => s.approval], ['CSV instalado', (s) => s.installed]], (s) => `${s.name} (${s.ns})`) });
  S.push({ id: 'cat', title: 'Catálogos de operadores', rows: diffBy(a.catalogSources, b.catalogSources, (c) => `${c.ns}/${c.name}`, [['Imagen', (c) => c.image], ['Estado', (c) => c.state]], (c) => c.name) });
  S.push({ id: 'sc', title: 'StorageClasses', rows: diffBy(a.storageClasses, b.storageClasses, (s) => s.name, [['Provisioner', (s) => s.provisioner], ['Default', (s) => (s.isDefault ? 'Sí' : 'No')], ['Reclaim', (s) => s.reclaim], ['Expansión', (s) => (s.expansion ? 'Sí' : 'No')]]) });
  const bySc = (m) => { const o = {}; m.pvcs.forEach((p) => { const k = p.sc || '(sin SC)'; o[k] = o[k] || { sc: k, n: 0, gi: 0 }; o[k].n++; o[k].gi += p.sizeGi; }); return Object.values(o); };
  S.push({ id: 'cap', title: 'Capacidad solicitada por StorageClass (PVCs)', rows: diffBy(bySc(a), bySc(b), (x) => x.sc, [['PVCs', (x) => x.n], ['GiB', (x) => r1(x.gi)]]) });
  const kinds = (m) => { const o = {}; m.crs.forEach((c) => { const k = c.kind || c.crd; o[k] = o[k] || { kind: k, n: 0 }; o[k].n++; }); return Object.values(o); };
  S.push({ id: 'crs', title: 'Recursos de Fusion / Scale / DF / Backup / DR', rows: diffBy(kinds(a), kinds(b), (x) => x.kind, [['Cantidad', (x) => x.n]]) });
  const ns = (m) => m.namespaces.map((n) => ({ n }));
  S.push({ id: 'ns', title: 'Namespaces', rows: diffBy(ns(a), ns(b), (x) => x.n, []) });
  return S;
}

/** Cambios de estado en las reglas (health check o preflight) entre dos ejecuciones. */
export function compareResults(ra, rb) {
  const A = new Map((ra || []).map((r) => [r.id, r])), B = new Map((rb || []).map((r) => [r.id, r]));
  const rows = [];
  for (const [id, y] of B) {
    const x = A.get(id);
    const before = x?.status || 'skip', after = y.status;
    if (before === after) continue;
    const kind = ORDER[after] < ORDER[before] ? (ORDER[after] <= 1 ? 'worse' : 'changed') : ORDER[before] <= 1 ? 'better' : 'changed';
    rows.push({ id, title: y.title, category: y.category, before, after, kind, summary: y.summary });
  }
  const rank = { worse: 0, better: 1, changed: 2 };
  return rows.sort((p, q) => rank[p.kind] - rank[q.kind] || ORDER[p.after] - ORDER[q.after]);
}

export function summary(sections, hdiff) {
  const all = sections.flatMap((s) => s.rows);
  return { added: all.filter((r) => r.change === 'added').length, removed: all.filter((r) => r.change === 'removed').length, changed: all.filter((r) => r.change === 'changed').length,
    worse: hdiff.filter((r) => r.kind === 'worse').length, better: hdiff.filter((r) => r.kind === 'better').length };
}

export const CHANGE = { added: ['Añadido', 'green'], removed: ['Eliminado', 'red'], changed: ['Cambiado', 'blue'] };

export function sheets(la, lb, sections, hdiff) {
  const ST = { fail: 'Fallo', warn: 'Aviso', ok: 'OK', info: 'Info', skip: 'Sin datos' };
  return [
    { name: 'Cambios', rows: [['Área', 'Cambio', 'Elemento', `Antes (${la})`, `Después (${lb})`], ...sections.flatMap((s) => s.rows.map((r) => [s.title, CHANGE[r.change][0], r.item, r.before, r.after]))] },
    { name: 'Health check', rows: [['Comprobación', 'Categoría', 'Antes', 'Después', 'Resultado actual'], ...hdiff.map((r) => [r.title, r.category, ST[r.before], ST[r.after], r.summary])] },
  ];
}

