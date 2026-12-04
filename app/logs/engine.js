// Motor del analizador de logs: procesa líneas, aplica firmas, agrupa, construye línea de tiempo.
import { normalize, mask, LEVELS } from './normalize.js';
import { Drain } from './drain.js';

const MAX_INDEX = 300000;     // líneas warn+ guardadas para búsqueda
const SAMPLES_PER_SIG = 6;

export class LogEngine {
  constructor(signatures, opts = {}) {
    this.refYear = opts.refYear || new Date().getUTCFullYear();
    this.sigs = signatures.map((s, i) => {
      let re;
      try { re = new RegExp(s.pattern, s.flags || 'i'); } catch { re = null; }
      return { ...s, re, idx: i };
    }).filter((s) => s.re);
    this.sigsWarn = this.sigs.filter((s) => !s.any_level);
    this.sigsAny = this.sigs.filter((s) => s.any_level);
    this.drain = new Drain();
    this.sources = [];               // {path, ns, pod, container, component, lines, errors}
    this.levelCounts = [0, 0, 0, 0, 0];
    this.timeline = new Map();       // minuto -> [warn, error, critical]
    this.compStats = new Map();      // componente -> {lines, warn, error, critical}
    this.findings = new Map();       // sigId -> hallazgo
    this.index = [];                 // líneas para búsqueda
    this.indexTruncated = false;
    this.totalLines = 0;
    this.noTs = 0;
    this.minT = null; this.maxT = null;
  }

  addSource(src) {
    const s = { ...src, id: this.sources.length, lines: 0, warn: 0, error: 0, critical: 0, lastT: null, ring: [] };
    this.sources.push(s);
    return s;
  }

  line(src, raw, lineNo) {
    if (!raw) return;
    this.totalLines++;
    src.lines++;
    const n = normalize(raw, this.refYear);
    // Líneas sin timestamp (multilínea, stacktraces): heredan el último del fichero
    if (n.t == null) { n.t = src.lastT; this.noTs++; } else src.lastT = n.t;
    const lvl = n.lvl;
    this.levelCounts[lvl]++;

    let cs = this.compStats.get(src.component);
    if (!cs) { cs = { lines: 0, warn: 0, error: 0, critical: 0, ns: src.ns }; this.compStats.set(src.component, cs); }
    cs.lines++;

    // Ring buffer para mostrar contexto previo en las muestras
    const ring = src.ring;
    if (ring.length >= 3) ring.shift();

    if (n.t) {
      if (this.minT == null || n.t < this.minT) this.minT = n.t;
      if (this.maxT == null || n.t > this.maxT) this.maxT = n.t;
    }

    if (lvl >= 2) {
      const key = LEVELS[lvl] === 'critical' ? 'critical' : LEVELS[lvl];
      cs[key]++; src[key]++;
      if (n.t) {
        const b = Math.floor(n.t / 60000);
        let tl = this.timeline.get(b);
        if (!tl) { tl = [0, 0, 0]; this.timeline.set(b, tl); }
        tl[lvl - 2]++;
      }
      const info = { t: n.t, lvl, raw: raw.length > 800 ? raw.slice(0, 800) + '…' : raw, src: src.id, lineNo, component: src.component };
      const cl = this.drain.add(mask(n.msg), info);
      if (this.index.length < MAX_INDEX) {
        this.index.push({ t: n.t, l: lvl, s: src.id, n: lineNo, c: cl ? cl.id : -1, m: info.raw });
      } else this.indexTruncated = true;
      for (const sig of this.sigsWarn) if (sig.re.test(n.msg)) this.hit(sig, src, n, raw, lineNo);
    }
    for (const sig of this.sigsAny) if (sig.re.test(raw)) this.hit(sig, src, n, raw, lineNo);
    ring.push(raw.length > 400 ? raw.slice(0, 400) + '…' : raw);
  }

  hit(sig, src, n, raw, lineNo) {
    let f = this.findings.get(sig.id);
    if (!f) {
      f = { sig, count: 0, first: null, last: null, components: new Map(), pods: new Set(), samples: [], extracted: new Map(), buckets: new Map() };
      this.findings.set(sig.id, f);
    }
    f.count++;
    if (n.t) {
      if (!f.first || n.t < f.first) f.first = n.t;
      if (!f.last || n.t > f.last) f.last = n.t;
      const b = Math.floor(n.t / 60000);
      f.buckets.set(b, (f.buckets.get(b) || 0) + 1);
    }
    f.components.set(src.component, (f.components.get(src.component) || 0) + 1);
    if (src.pod) f.pods.add((src.ns ? src.ns + '/' : '') + src.pod);
    if (f.samples.length < SAMPLES_PER_SIG) {
      f.samples.push({ src: src.id, lineNo, t: n.t, line: raw.length > 800 ? raw.slice(0, 800) + '…' : raw, before: src.ring.slice() });
    }
    const m = sig.re.exec(n.msg) || sig.re.exec(raw);
    if (m && m.groups) {
      for (const [k, v] of Object.entries(m.groups)) {
        if (v == null) continue;
        const key = `${k}=${v}`;
        if (f.extracted.size < 200 || f.extracted.has(key)) f.extracted.set(key, (f.extracted.get(key) || 0) + 1);
      }
    }
  }

  // ---------------------------------------------------------------
  result() {
    const SEV = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };
    const findings = [...this.findings.values()].map((f) => ({
      id: f.sig.id, title: f.sig.title, component: f.sig.component, severity: f.sig.severity || 'medium',
      cause: f.sig.cause || [], fix: f.sig.fix || '', refs: f.sig.refs || [], scope: f.sig.scope || 'generic', custom: !!f.sig.custom,
      count: f.count, first: f.first, last: f.last,
      components: [...f.components.entries()].sort((a, b) => b[1] - a[1]),
      pods: [...f.pods].slice(0, 50),
      samples: f.samples,
      extracted: [...f.extracted.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20),
      related: f.sig.related || [],
      commands: f.sig.commands || [],
    })).sort((a, b) => (SEV[b.severity] - SEV[a.severity]) || (b.count - a.count));

    // Correlación temporal: qué otros hallazgos empezaron poco antes (≤10 min) de cada crítico/alto
    for (const f of findings) {
      if (!f.first || SEV[f.severity] < 3) continue;
      f.precededBy = findings
        .filter((o) => o !== f && o.first && o.first <= f.first && f.first - o.first <= 10 * 60000)
        .map((o) => ({ id: o.id, title: o.title, deltaMin: Math.round((f.first - o.first) / 60000), severity: o.severity }))
        .sort((a, b) => b.deltaMin - a.deltaMin)
        .slice(0, 6);
    }

    // Línea de tiempo agregada en ≤ 150 barras
    let buckets = [];
    if (this.timeline.size) {
      const mins = [...this.timeline.keys()].sort((a, b) => a - b);
      const span = mins[mins.length - 1] - mins[0] + 1;
      const step = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440].find((s) => span / s <= 150) || 1440;
      const agg = new Map();
      for (const [k, v] of this.timeline) {
        const kb = Math.floor(k / step) * step;
        const a = agg.get(kb) || [0, 0, 0];
        a[0] += v[0]; a[1] += v[1]; a[2] += v[2];
        agg.set(kb, a);
      }
      const start = Math.floor(mins[0] / step) * step;
      for (let k = start; k <= mins[mins.length - 1]; k += step) {
        const a = agg.get(k) || [0, 0, 0];
        buckets.push({ t: k * 60000, warn: a[0], error: a[1], critical: a[2] });
      }
      buckets.step = step;
    }

    // Picos: barras con errores muy por encima de la media
    const errs = buckets.map((b) => b.error + b.critical);
    const mean = errs.reduce((a, b) => a + b, 0) / (errs.length || 1);
    const sd = Math.sqrt(errs.reduce((a, b) => a + (b - mean) ** 2, 0) / (errs.length || 1));
    const spikes = buckets.filter((b) => b.error + b.critical > Math.max(20, mean + 3 * sd)).map((b) => ({ t: b.t, count: b.error + b.critical }));

    const templates = this.drain.clusters
      .map((c) => ({
        id: c.id, template: c.template, count: c.count, lvl: c.maxLvl, first: c.first, last: c.last, sample: c.sample,
        sampleSrc: c.sampleSrc, sampleLine: c.sampleLine, components: [...c.components.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8),
        burst: maxBurst(c.buckets),
        matched: false,
      }))
      .sort((a, b) => (b.lvl - a.lvl) || (b.count - a.count));
    // Marcar plantillas cubiertas por alguna firma (para destacar "errores desconocidos")
    for (const t of templates.slice(0, 3000)) t.matched = this.sigs.some((s) => s.re.test(t.sample));

    return {
      stats: {
        files: this.sources.length, lines: this.totalLines, levels: this.levelCounts, noTs: this.noTs,
        minT: this.minT, maxT: this.maxT, templates: templates.length, findings: findings.length,
        indexed: this.index.length, indexTruncated: this.indexTruncated, step: buckets.step || 1,
      },
      sources: this.sources.map(({ ring, lastT, ...s }) => s),
      components: [...this.compStats.entries()].map(([k, v]) => ({ component: k, ...v })).sort((a, b) => (b.critical * 100 + b.error * 10 + b.warn) - (a.critical * 100 + a.error * 10 + a.warn)),
      findings, templates: templates.slice(0, 1500), timeline: buckets, spikes,
    };
  }

  search({ q, minLvl = 2, component, source, cluster, from, to, limit = 500 }) {
    let re = null;
    if (q) { try { re = new RegExp(q, 'i'); } catch { re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); } }
    const out = [];
    let total = 0;
    for (const e of this.index) {
      if (e.l < minLvl) continue;
      if (cluster != null && e.c !== cluster) continue;
      if (source != null && e.s !== source) continue;
      if (component && this.sources[e.s].component !== component) continue;
      if (from && (!e.t || e.t < from)) continue;
      if (to && (!e.t || e.t > to)) continue;
      if (re && !re.test(e.m)) continue;
      total++;
      if (out.length < limit) out.push(e);
    }
    return { total, rows: out };
  }
}

function maxBurst(buckets) {
  let max = 0, at = null;
  for (const [k, v] of buckets) if (v > max) { max = v; at = k * 60000; }
  return { perMin: max, at };
}
