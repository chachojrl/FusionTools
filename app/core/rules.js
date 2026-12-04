// Motor de reglas: cada regla recibe (modelo, contexto) y devuelve un resultado.
// status: 'ok' | 'warn' | 'fail' | 'info' | 'skip'

export const STATUS = {
  fail: { label: 'Fallo', icon: '✕', weight: 3 },
  warn: { label: 'Aviso', icon: '!', weight: 1 },
  ok:   { label: 'OK',    icon: '✓', weight: 0 },
  info: { label: 'Info',  icon: 'i', weight: 0 },
  skip: { label: 'Sin datos', icon: '–', weight: 0 },
};

/**
 * steps (opcional): { [ruleId]: (model, ctx, result) => [{kind, title, cmds, note}] }
 * Solo se generan comandos para resultados fail/warn.
 */
export function runRules(rules, model, ctx, steps = {}) {
  const results = [];
  for (const r of rules) {
    let res;
    try {
      res = r.run(model, ctx) || { status: 'skip' };
    } catch (e) {
      res = { status: 'skip', summary: 'Error evaluando la regla: ' + e.message };
    }
    const out = {
      id: r.id, title: r.title, category: r.category, severity: r.severity || 'fail',
      status: res.status === 'fail' && r.severity === 'warn' ? 'warn' : res.status,
      summary: res.summary || '', detail: res.detail || [], fix: res.status === 'ok' ? '' : (res.fix || r.fix || ''),
      table: res.table || null, steps: [],
    };
    if (['fail', 'warn'].includes(out.status) && steps[r.id]) {
      try { out.steps = (steps[r.id](model, ctx, out) || []).filter((s) => s && s.cmds.length); }
      catch (e) { out.steps = []; console.warn('steps', r.id, e); }
    }
    results.push(out);
  }
  return results;
}

/** Puntuación 0-100 (100 = sin problemas) */
export function score(results) {
  const evaluated = results.filter((r) => r.status !== 'skip' && r.status !== 'info');
  if (!evaluated.length) return null;
  const max = evaluated.length * 3;
  const lost = evaluated.reduce((a, r) => a + STATUS[r.status].weight, 0);
  return Math.round(100 * (1 - lost / max));
}

export function counts(results) {
  const c = { fail: 0, warn: 0, ok: 0, info: 0, skip: 0 };
  results.forEach((r) => c[r.status]++);
  return c;
}

// Utilidades para reglas
export const ok = (summary, extra = {}) => ({ status: 'ok', summary, ...extra });
export const fail = (summary, extra = {}) => ({ status: 'fail', summary, ...extra });
export const warn = (summary, extra = {}) => ({ status: 'warn', summary, ...extra });
export const info = (summary, extra = {}) => ({ status: 'info', summary, ...extra });
export const skip = (summary = 'No hay datos en el bundle para esta comprobación') => ({ status: 'skip', summary });

export function minor(v) { const m = String(v || '').match(/^(\d+)\.(\d+)/); return m ? `${m[1]}.${m[2]}` : null; }
export function cmpVer(a, b) {
  const pa = String(a).split(/[.-]/).map((x) => parseInt(x) || 0), pb = String(b).split(/[.-]/).map((x) => parseInt(x) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
  return 0;
}
