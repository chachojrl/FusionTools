// Plantillas de error silenciadas (ruido conocido) y utilidades para convertir plantillas en patrones.

/** Plantilla de Drain («<*>», «<NUM>»…) → expresión regular que encuentra mensajes de esa plantilla. */
export function templateToRegex(tpl) {
  const parts = tpl.split(' ').filter(Boolean);
  const reParts = parts.map((p) => (/^<(\*|NUM|IP|UUID|HEX|TS|POD|MAC)>$/.test(p) ? '.*?' : p.replace(/<(\*|NUM|IP|UUID|HEX|TS|POD|MAC)>/g, '\u0000').replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\u0000/g, '.*?')));
  // Quitar comodines al inicio y final y unir con separadores flexibles
  while (reParts[0] === '.*?') reParts.shift();
  while (reParts[reParts.length - 1] === '.*?') reParts.pop();
  return reParts.join('.{0,40}?');
}

/** Marca t.muted en las plantillas del resultado según la lista guardada [{re, template, at}]. Devuelve cuántas quedan silenciadas. */
export function applyMuted(r, muted = []) {
  if (!r) return 0;
  const res = muted.map((m) => { try { return new RegExp(m.re, 'i'); } catch { return null; } }).filter(Boolean);
  let n = 0;
  for (const t of r.templates) { t.muted = res.some((re) => re.test(t.sample || '')); if (t.muted) n++; }
  return n;
}

/** Errores sin firma conocida y no silenciados. */
export const unknownErrors = (r) => (r?.templates || []).filter((t) => !t.matched && !t.muted && t.lvl >= 3);

/** Estado en el bundle de los pods «ns/pod» de un hallazgo. */
export function podStates(model, pods) {
  if (!model?.pods?.length || !pods?.length) return [];
  const by = new Map(model.pods.map((p) => [`${p.ns}/${p.name}`, p]));
  return pods.map((k) => by.get(k)).filter(Boolean).map((p) => ({
    key: `${p.ns}/${p.name}`, node: p.node, phase: p.phase, ready: p.ready, restarts: p.restarts,
    waiting: p.waiting.join(', '), lastTerm: p.lastTerm.join(', '),
    bad: !p.ready || p.restarts >= 5 || p.waiting.length > 0 || p.lastTerm.some((x) => /OOMKilled|Error/i.test(x)),
  }));
}
