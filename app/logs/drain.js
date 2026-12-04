// Agrupación de mensajes en plantillas (versión simplificada del algoritmo Drain).
// Convierte miles de líneas parecidas en unas pocas plantillas con <*> en las partes variables.

export class Drain {
  constructor({ sim = 0.5, maxPerBucket = 400, maxClusters = 20000 } = {}) {
    this.sim = sim;
    this.maxPerBucket = maxPerBucket;
    this.maxClusters = maxClusters;
    this.buckets = new Map();
    this.clusters = [];
  }

  static tokenize(s) { return s.split(/[\s=,;()[\]{}"']+/).filter(Boolean).slice(0, 60); }

  add(masked, info) {
    const toks = Drain.tokenize(masked);
    if (!toks.length) return null;
    const first = /[<\d]/.test(toks[0]) ? '*' : toks[0];
    const key = toks.length + '|' + first;
    let list = this.buckets.get(key);
    if (!list) { list = []; this.buckets.set(key, list); }

    let best = null, bestSim = -1;
    for (const c of list) {
      let same = 0;
      const t = c.tokens;
      for (let i = 0; i < toks.length; i++) if (t[i] === toks[i] || t[i] === '<*>') same++;
      const s = same / toks.length;
      if (s > bestSim) { bestSim = s; best = c; }
    }
    if (best && bestSim >= this.sim) {
      for (let i = 0; i < toks.length; i++) if (best.tokens[i] !== toks[i]) best.tokens[i] = '<*>';
      best.count++;
      best.update(info);
      return best;
    }
    if (list.length >= this.maxPerBucket || this.clusters.length >= this.maxClusters) {
      // Bucket saturado: se agrega al más parecido aunque no supere el umbral
      if (best) { best.count++; best.update(info); return best; }
      return null;
    }
    const c = new Cluster(this.clusters.length, toks, info);
    list.push(c);
    this.clusters.push(c);
    return c;
  }
}

class Cluster {
  constructor(id, tokens, info) {
    this.id = id;
    this.tokens = tokens.slice();
    this.count = 1;
    this.maxLvl = info.lvl;
    this.first = info.t; this.last = info.t;
    this.sample = info.raw;
    this.sampleSrc = info.src; this.sampleLine = info.lineNo;
    this.components = new Map([[info.component, 1]]);
    this.buckets = new Map(); // minuto -> recuento (para detectar picos por plantilla)
    if (info.t) this.buckets.set(Math.floor(info.t / 60000), 1);
  }
  update(info) {
    if (info.lvl > this.maxLvl) { this.maxLvl = info.lvl; this.sample = info.raw; this.sampleSrc = info.src; this.sampleLine = info.lineNo; }
    if (info.t) {
      if (!this.first || info.t < this.first) this.first = info.t;
      if (!this.last || info.t > this.last) this.last = info.t;
      const k = Math.floor(info.t / 60000);
      if (this.buckets.size < 5000 || this.buckets.has(k)) this.buckets.set(k, (this.buckets.get(k) || 0) + 1);
    }
    this.components.set(info.component, (this.components.get(info.component) || 0) + 1);
  }
  get template() { return this.tokens.join(' '); }
}
