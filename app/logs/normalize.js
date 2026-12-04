// Normalización de líneas de log de formatos heterogéneos.
// Devuelve { t: epoch ms | null, lvl: 0..4, msg }
//   lvl: 4=critical 3=error 2=warn 1=info 0=debug

export const LEVELS = ['debug', 'info', 'warn', 'error', 'critical'];
const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };

const RE_ISO = /^\[?(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:[.,](\d+))?(Z|[+-]\d{2}:?\d{2})?\]?\s*/;
const RE_SCALE = /^(\d{4}-\d{2}-\d{2})_(\d{2}:\d{2}:\d{2})(?:\.(\d+))?([+-]\d{4})?\s*/;
const RE_KLOG = /^([IWEF])(\d{2})(\d{2}) (\d{2}:\d{2}:\d{2})(?:\.(\d+))?\s+\d+\s+[\w.-]+:\d+\]\s*/;
const RE_SYSLOG = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2}) (\d{2}:\d{2}:\d{2})\s+/;
const RE_LVL_KV = /\b(?:level|lvl|severity)[=:]\s*"?(\w+)"?/i;
const RE_LVL_BRACKET = /^\s*\[?\s*(FATAL|PANIC|CRITICAL|CRIT|ERROR|ERR|EROR|WARNING|WARN|INFO|DEBUG|TRACE|NOTICE)\s*\]?[\s:|-]/i;
const RE_LVL_LETTER = /^\s*\[([IWEXND])\]\s/;          // Storage Scale: [I] [W] [E] [X] [N]
const RE_LVL_CEPH = /\[(DBG|INF|WRN|ERR|SEC)\]/;          // Ceph cluster log
const RE_CRIT = /\b(FATAL|PANIC|CRITICAL|panic:|HEALTH_ERR|Kernel panic|segfault)\b/;
const RE_ERR = /\b(ERROR|Error:|ERR!?|Exception|Traceback|failed|failure|cannot|unable to|refused|timed? ?out|denied)\b/i;
const RE_WARN = /\b(WARN|WARNING|HEALTH_WARN|deprecated|retrying|Back-off|backoff)\b/i;

function lvlFromWord(w) {
  w = String(w).toLowerCase();
  if (/^(fatal|panic|crit|critical|emerg|alert)/.test(w)) return 4;
  if (/^(err|error|eror|e)$/.test(w) || w.startsWith('err')) return 3;
  if (/^(warn|warning|w)$/.test(w)) return 2;
  if (/^(info|notice|i|information)$/.test(w)) return 1;
  if (/^(debug|trace|d|verbose)$/.test(w)) return 0;
  return null;
}

function isoToMs(date, time, frac, tz) {
  let s = `${date}T${time}`;
  if (frac) s += '.' + frac.slice(0, 3).padEnd(3, '0');
  if (tz) s += tz.length === 5 && !tz.includes(':') ? tz.slice(0, 3) + ':' + tz.slice(3) : tz;
  else s += 'Z';
  const v = Date.parse(s);
  return isNaN(v) ? null : v;
}

/** refYear: año para formatos sin año (klog/syslog) */
export function normalize(line, refYear) {
  let t = null, lvl = null, rest = line, m;

  // 1) Timestamp inicial (oc logs --timestamps, must-gather, ceph, etc.)
  if ((m = RE_ISO.exec(rest))) { t = isoToMs(m[1], m[2], m[3], m[4]); rest = rest.slice(m[0].length); }
  else if ((m = RE_SCALE.exec(rest))) { t = isoToMs(m[1], m[2], m[3], m[4]); rest = rest.slice(m[0].length); }
  else if ((m = RE_SYSLOG.exec(rest))) { t = Date.UTC(refYear, MONTHS[m[1]], +m[2], ...m[3].split(':').map(Number)); rest = rest.slice(m[0].length); }
  // Segundo timestamp propio de la aplicación (p. ej. oc logs --timestamps + log de Scale/Ceph)
  if ((m = RE_SCALE.exec(rest)) || (m = RE_ISO.exec(rest))) { if (t == null) t = isoToMs(m[1], m[2], m[3], m[4]); rest = rest.slice(m[0].length).replace(/^:\s*/, ''); }

  // 2) JSON estructurado
  const trimmed = rest.trimStart();
  if (trimmed[0] === '{') {
    try {
      const j = JSON.parse(trimmed);
      const ts = j.ts ?? j.time ?? j.timestamp ?? j['@timestamp'] ?? j.T;
      if (t == null && ts != null) { const v = typeof ts === 'number' ? (ts < 1e12 ? ts * 1000 : ts) : Date.parse(ts); if (!isNaN(v)) t = v; }
      const lv = j.level ?? j.lvl ?? j.severity ?? j.L;
      if (lv != null) lvl = lvlFromWord(lv);
      const msg = j.msg ?? j.message ?? j.M;
      const extra = j.error || j.err || '';
      if (msg) rest = String(msg) + (extra ? ' error=' + extra : '') + (j.logger ? ` [${j.logger}]` : '') + (j.controller ? ` controller=${j.controller}` : '');
    } catch { /* no es JSON válido */ }
  }

  // 3) klog (I0501 10:00:00.123456  1 file.go:12] msg)
  if ((m = RE_KLOG.exec(rest))) {
    lvl = { I: 1, W: 2, E: 3, F: 4 }[m[1]];
    if (t == null) t = Date.UTC(refYear, +m[2] - 1, +m[3], ...m[4].split(':').map(Number), m[5] ? +m[5].slice(0, 3) : 0);
    rest = rest.slice(m[0].length);
  }

  // 4) Nivel explícito
  if (lvl == null) {
    if ((m = RE_LVL_LETTER.exec(rest))) lvl = { I: 1, N: 1, D: 0, W: 2, E: 3, X: 4 }[m[1]];
    else if ((m = RE_LVL_CEPH.exec(rest))) lvl = { DBG: 0, INF: 1, WRN: 2, ERR: 3, SEC: 3 }[m[1]];
    else if ((m = RE_LVL_BRACKET.exec(rest))) lvl = lvlFromWord(m[1]);
    else if ((m = RE_LVL_KV.exec(rest))) lvl = lvlFromWord(m[1]);
  }
  // 5) Heurística por palabras clave
  if (lvl == null) {
    if (RE_CRIT.test(rest)) lvl = 4;
    else if (RE_ERR.test(rest)) lvl = 3;
    else if (RE_WARN.test(rest)) lvl = 2;
    else lvl = 1;
  } else if (lvl < 4 && RE_CRIT.test(rest) && /panic|HEALTH_ERR|segfault/.test(rest)) lvl = 4;

  return { t, lvl, msg: rest };
}

// ----- Enmascarado de variables para agrupar mensajes similares -----
const MASKS = [
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<UUID>'],
  [/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '<IP>'],
  [/\b(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\b/gi, '<MAC>'],
  [/\b(?:sha256:)?[0-9a-f]{12,}\b/gi, '<HEX>'],
  [/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g, '<TS>'],
  [/\b[a-z0-9]([-a-z0-9]*[a-z0-9])?-[a-z0-9]{8,10}-[a-z0-9]{5}\b/g, '<POD>'],
  [/\b\d+(?:\.\d+)?(?:ms|s|m|h|µs|us|ns|Ki|Mi|Gi|Ti|KB|MB|GB|TB|%)\b/g, '<NUM>'],
  [/(?<![\w.])-?\d+(?:\.\d+)?(?![\w.])/g, '<NUM>'],
];
export function mask(msg) {
  let s = msg.length > 600 ? msg.slice(0, 600) : msg;
  for (const [re, rep] of MASKS) s = s.replace(re, rep);
  return s;
}

// ----- Contexto (namespace / pod / contenedor) a partir de la ruta -----
const POD_HASH = /-(?:[a-z0-9]{8,10}-[a-z0-9]{5}|[a-z0-9]{5}|\d+)$/;
export function sourceFromPath(path) {
  const p = path.replace(/^\.?\//, '');
  let m;
  // Collector: logs/<ns>/<pod>/<container>(.previous).log
  if ((m = p.match(/(?:^|\/)logs\/([^/]+)\/([^/]+)\/([^/]+?)(\.previous)?\.log$/))) {
    return { ns: m[1], pod: m[2], container: m[3], previous: !!m[4], component: m[2].replace(POD_HASH, '') + '/' + m[3] };
  }
  // must-gather: namespaces/<ns>/pods/<pod>/<container>/<container>/logs/current.log
  if ((m = p.match(/namespaces\/([^/]+)\/pods\/([^/]+)\/([^/]+)\/[^/]+\/logs\/(current|previous)[^/]*\.log$/))) {
    return { ns: m[1], pod: m[2], container: m[3], previous: m[4] === 'previous', component: m[2].replace(POD_HASH, '') + '/' + m[3] };
  }
  // Journal / ficheros sueltos
  const file = p.split('/').pop();
  const comp = /mmfs|gpfs/i.test(p) ? 'storage-scale/' + file : /ceph/i.test(p) ? 'ceph/' + file : file;
  return { ns: '', pod: '', container: '', previous: false, component: comp };
}

export function isLogPath(path) {
  if (/\.(err)$/.test(path)) return false;
  if (/(^|\/)health\/events\.json$/.test(path)) return true;
  return /(\.log|\.txt|\.out|journal|messages|syslog|mmfs\.log[^/]*|current\.log|previous\.log)$/i.test(path) &&
    !/(commands\.log|top\.txt|top-pods\.txt|fusion-crds\.txt|chrony\.txt)$/.test(path);
}
