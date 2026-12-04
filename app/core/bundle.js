// Carga de un bundle del collector (tar.gz o carpeta) en memoria.
import { openStream, walkTar, concat, stripTop, isJunk } from './archive.js';

const MAX_FILE = 200 * 1024 * 1024; // un JSON mayor no cabe en un string del navegador

const dec = new TextDecoder();

export class Bundle {
  constructor(files, sources) {
    this.files = files;          // Map<ruta, Uint8Array>
    this.sources = sources;      // File[] originales (para el analizador de logs)
    this.cache = new Map();
  }
  has(p) { return this.files.has(p); }
  text(p) {
    const b = this.files.get(p);
    return b ? dec.decode(b) : null;
  }
  json(p) {
    if (this.cache.has(p)) return this.cache.get(p);
    let v = null;
    const t = this.text(p);
    if (t && t.trim()) { try { v = JSON.parse(t); } catch { v = null; } }
    this.cache.set(p, v);
    return v;
  }
  items(p) { const j = this.json(p); return (j && Array.isArray(j.items)) ? j.items : []; }
  list(prefix) { return [...this.files.keys()].filter((k) => k.startsWith(prefix)); }
  get manifest() { return this.json('manifest.json') || {}; }
  get logPaths() { return [...this.logIndex]; }
}

/**
 * files: FileList / File[] (un .tar.gz o los ficheros de una carpeta seleccionada)
 * Los ficheros bajo logs/ no se cargan en memoria aquí (los procesa el worker de logs).
 */
export async function loadBundle(files, onProgress) {
  const map = new Map();
  const logIndex = new Set();
  const skipped = [];
  const list = [...files];
  const totalBytes = list.reduce((a, f) => a + f.size, 0);
  let done = 0;

  for (const f of list) {
    const rel = f.webkitRelativePath || f.name;
    if (/\.(tar|tar\.gz|tgz)$/i.test(f.name)) {
      const raw = new Map();
      const stream = await openStream(f);
      await walkTar(stream, (path, size) => {
        if (/\/logs\//.test('/' + path) || /\.log$/.test(path)) { logIndex.add(path); return null; }
        if (size > MAX_FILE) { skipped.push({ path, size }); return null; }
        const parts = [];
        return { write: (c) => parts.push(c.slice()), close: () => raw.set(path, concat(parts)) };
      }, (n) => onProgress && onProgress(Math.min(0.99, (done + n * 0.3) / totalBytes)));
      const strip = stripTop([...raw.keys(), ...logIndex]);
      for (const [k, v] of raw) map.set(strip(k), v);
      const li = [...logIndex].map(strip); logIndex.clear(); li.forEach((x) => logIndex.add(x));
      skipped.forEach((s) => { s.path = strip(s.path); });
    } else {
      const path = rel;
      if (isJunk(path)) { done += f.size; continue; }
      if (f.size > MAX_FILE && !/\/logs\//.test('/' + path)) { skipped.push({ path, size: f.size }); done += f.size; continue; }
      if (/\/logs\//.test('/' + path) || /\.log$/.test(path)) { logIndex.add(path); }
      else map.set(path, new Uint8Array(await f.arrayBuffer()));
    }
    done += f.size;
    onProgress && onProgress(done / totalBytes);
  }

  // Carpeta seleccionada: quitar el directorio superior común
  if (list.length > 1 || list[0]?.webkitRelativePath) {
    const strip = stripTop([...map.keys()]);
    const m2 = new Map();
    for (const [k, v] of map) m2.set(strip(k), v);
    const s2 = stripTop([...map.keys(), ...skipped.map((s) => s.path)]);
    skipped.forEach((s) => { s.path = s2(s.path); });
    const b = new Bundle(m2, list); b.logIndex = logIndex; b.skipped = skipped; return b;
  }
  const b = new Bundle(map, list);
  b.logIndex = logIndex;
  b.skipped = skipped;
  return b;
}
