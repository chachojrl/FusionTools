// Pasos de remediación: comandos concretos para cada hallazgo.
// kind 'diag' = solo lectura (seguro de ejecutar); kind 'fix' = modifica el clúster (revisar antes).
// Los comandos usan los nombres reales del bundle; lo que hay que completar va entre <ángulos>.

export const diag = (title, cmds, note = '') => ({ kind: 'diag', title, cmds: [].concat(cmds).filter(Boolean), note });
export const fix = (title, cmds, note = '') => ({ kind: 'fix', title, cmds: [].concat(cmds).filter(Boolean), note });

/** Comillas simples seguras para shell (los nombres de Kubernetes no las necesitan, pero los valores sí). */
export const sq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** Limita una lista de elementos y añade una nota si se recorta. */
export function first(items, n = 8) {
  return { list: items.slice(0, n), more: Math.max(0, items.length - n) };
}
export const moreNote = (more, what = 'elementos') => (more ? `Se muestran los primeros; hay ${more} ${what} más con el mismo patrón.` : '');

/** Plan completo en shell: diagnósticos activos, correcciones comentadas. */
export function toShell(title, results) {
  const out = [
    '#!/bin/bash',
    `# ${title}`,
    `# Generado por Fusion Delivery Toolkit el ${new Date().toISOString()}`,
    '#',
    '# Los comandos de DIAGNÓSTICO (solo lectura) están activos.',
    '# Los de CORRECCIÓN modifican el clúster y están COMENTADOS: revísalos y descoméntalos uno a uno,',
    '# preferiblemente en una ventana de cambio y tras validar el diagnóstico.',
    'set -u',
    '',
  ];
  for (const r of results) {
    if (!r.steps?.length) continue;
    out.push('# ' + '='.repeat(76), `# [${r.status.toUpperCase()}] ${r.id} — ${r.title}`, `# ${r.summary}`, '# ' + '='.repeat(76));
    for (const s of r.steps) {
      out.push('', `# --- ${s.kind === 'fix' ? 'CORRECCIÓN (modifica el clúster)' : 'Diagnóstico'}: ${s.title}`);
      if (s.note) out.push(...s.note.split('\n').map((l) => '# ' + l));
      for (const c of s.cmds) {
        const placeholder = /<[a-zA-Z][\w-]*>/.test(c) && !/<<'?EOF/.test(c);
        if (s.kind === 'fix') out.push(...c.split('\n').map((l) => '# ' + l));
        else if (placeholder || c.trim().startsWith('#')) {
          if (placeholder) out.push('# (completa los valores <...> y descomenta)');
          out.push(...c.split('\n').map((l) => (l.startsWith('#') ? l : '# ' + l)));
        } else out.push(c.includes('\n') ? c : `echo '$ ${c.replace(/'/g, `'\\''`)}'; ${c}`);
      }
    }
    out.push('');
  }
  return out.join('\n') + '\n';
}

/**
 * Rellena plantillas de comandos de las firmas de logs.
 * {ns}, {pod}, {container}, grupos extraídos {nombre}; {var|defecto} usa el valor por defecto si no hay dato.
 * Lo que no se puede rellenar queda como <var> para que el consultor lo complete.
 */
export function fillTemplate(cmd, vars) {
  return cmd.replace(/\{(\w+)(?:\|([^}]*))?\}/g, (m, k, def) => {
    if (k === 'end' || k === 'range') return m; // palabras de jsonpath, no variables
    return vars[k] != null && vars[k] !== '' ? vars[k] : def != null ? def : `<${k}>`;
  });
}

/** Comandos de la firma con los datos reales del hallazgo (primer pod afectado y valores extraídos). */
export function findingSteps(f) {
  if (!f.commands?.length) return [];
  const [ns, pod] = (f.pods[0] || '').includes('/') ? f.pods[0].split('/') : ['', f.pods[0] || ''];
  const vars = { ns, pod };
  for (const [kv] of f.extracted) { const i = kv.indexOf('='); const k = kv.slice(0, i); if (!(k in vars)) vars[k] = kv.slice(i + 1); }
  const nss = f.pods.map((p) => p.split('/')[0]);
  vars.cephns = nss.find((n) => /openshift-storage|odf/.test(n)) || '';
  vars.scalens = nss.find((n) => /scale/.test(n) && !/csi/.test(n)) || '';
  const others = f.pods.slice(1, 6);
  return f.commands.map((st, i) => ({
    ...st,
    cmds: st.cmds.map((c) => fillTemplate(c, vars)),
    note: [st.note || '', i === 0 && pod && others.length ? `Comandos para ${f.pods[0]}. También afectados: ${others.join(', ')}${f.pods.length > 6 ? '…' : ''}.` : ''].filter(Boolean).join(' '),
  }));
}
