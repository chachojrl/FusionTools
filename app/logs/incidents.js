// Agrupa los problemas detectados en incidentes: ventanas de tiempo en las que varios problemas
// empiezan seguidos. Ordena la secuencia por la primera aparición. Coincidir en el tiempo no prueba
// la causa, pero indica por dónde empezar a mirar.

const SEV = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };
const GAP = 15 * 60000; // un problema que empieza más de 15 min después del anterior abre otro incidente

/**
 * r: resultado del analizador (state.logs). Devuelve incidentes ordenados por gravedad:
 * [{ start, end, sev, findings:[{id,title,severity,first,last,count,delta,components}], components, pods, errors, spikes }]
 */
export function incidents(r, { minSev = 'medium', gap = GAP } = {}) {
  const fs = (r?.findings || []).filter((f) => f.first && SEV[f.severity] >= SEV[minSev]).sort((a, b) => a.first - b.first || SEV[b.severity] - SEV[a.severity]);
  const groups = [];
  let cur = null;
  for (const f of fs) {
    if (!cur || f.first - cur.lastOnset > gap) { cur = { members: [], lastOnset: f.first }; groups.push(cur); }
    cur.members.push(f); cur.lastOnset = f.first;
  }
  const out = groups.map((g) => {
    const start = g.members[0].first;
    const end = Math.max(...g.members.map((f) => f.last || f.first));
    const comps = new Map(); const pods = new Set();
    for (const f of g.members) {
      for (const [c, n] of f.components) comps.set(c, (comps.get(c) || 0) + n);
      for (const p of f.pods || []) pods.add(p);
    }
    const inWin = (t) => t >= start && t <= end + 60000;
    const errors = (r.timeline || []).filter((b) => inWin(b.t)).reduce((a, b) => a + b.error + b.critical, 0);
    return {
      start, end, sev: Math.max(...g.members.map((f) => SEV[f.severity])),
      severity: Object.keys(SEV).find((k) => SEV[k] === Math.max(...g.members.map((f) => SEV[f.severity]))),
      findings: g.members.map((f) => ({ id: f.id, title: f.title, severity: f.severity, first: f.first, last: f.last, count: f.count, delta: Math.round((f.first - start) / 60000), components: f.components.slice(0, 3).map((c) => c[0]) })),
      components: [...comps.entries()].sort((a, b) => b[1] - a[1]).map((c) => c[0]),
      pods: [...pods],
      errors,
      spikes: (r.spikes || []).filter((p) => inWin(p.t)),
    };
  });
  // Un único problema medio aislado no es un incidente: queda fuera salvo que no haya nada más
  const relevant = out.filter((i) => i.sev >= SEV.high || i.findings.length > 1);
  return (relevant.length ? relevant : out).sort((a, b) => b.sev - a.sev || b.findings.length - a.findings.length || a.start - b.start);
}

/** Resumen en una frase (texto plano) de un incidente. fmt: función de formato de hora. */
export function narrative(inc, fmt) {
  const [first, ...rest] = inc.findings;
  const dur = Math.max(1, Math.round((inc.end - inc.start) / 60000));
  let s = `Entre ${fmt(inc.start)} y ${fmt(inc.end)} (${dur} min) empieza con «${first.title}»${first.components[0] ? ` en ${first.components[0]}` : ''}`;
  if (rest.length) s += `; después: ${rest.slice(0, 4).map((f) => `«${f.title}» (+${f.delta} min)`).join(', ')}${rest.length > 4 ? ` y ${rest.length - 4} más` : ''}`;
  s += `. ${inc.components.length} componente(s) afectado(s)`;
  if (inc.spikes.length) s += `, pico de errores a las ${fmt(inc.spikes[0].t)}`;
  return s + '.';
}
