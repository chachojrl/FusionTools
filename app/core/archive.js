// Lectura de .tar / .tar.gz en streaming, 100% en el navegador.
// Usa DecompressionStream (nativo) y un parser de tar propio (ustar, GNU longname, PAX).

const dec = new TextDecoder();

function cstr(buf, off, len) {
  let end = off;
  while (end < off + len && buf[end] !== 0) end++;
  return dec.decode(buf.subarray(off, end));
}
function octal(buf, off, len) {
  // Soporta el formato binario base-256 de GNU para tamaños grandes
  if (buf[off] & 0x80) {
    let v = 0;
    for (let i = off + 1; i < off + len; i++) v = v * 256 + buf[i];
    return v;
  }
  const s = cstr(buf, off, len).trim();
  return s ? parseInt(s, 8) : 0;
}
function parsePax(data) {
  const out = {};
  const txt = dec.decode(data);
  let i = 0;
  while (i < txt.length) {
    const sp = txt.indexOf(' ', i);
    if (sp < 0) break;
    const len = parseInt(txt.slice(i, sp), 10);
    if (!len) break;
    const rec = txt.slice(sp + 1, i + len - 1);
    const eq = rec.indexOf('=');
    if (eq > 0) out[rec.slice(0, eq)] = rec.slice(eq + 1);
    i += len;
  }
  return out;
}

/** Metadatos que añaden macOS (._*, __MACOSX, .DS_Store) o Windows (Thumbs.db): se ignoran siempre. */
export function isJunk(path) {
  return /(^|\/)(\._[^/]*|__MACOSX(\/.*)?|\.DS_Store|Thumbs\.db)$/.test(path);
}

export function isGzip(bytes) { return bytes[0] === 0x1f && bytes[1] === 0x8b; }

/** Devuelve un ReadableStream descomprimido si el fichero es gzip. */
export async function openStream(file) {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const s = file.stream();
  return isGzip(head) ? s.pipeThrough(new DecompressionStream('gzip')) : s;
}

export function looksLikeTar(name) {
  return /\.(tar|tar\.gz|tgz)$/i.test(name);
}

/**
 * Recorre un tar en streaming.
 * onFile(path, size) -> devuelve null para saltarlo, o {write(Uint8Array), close()}.
 * onProgress(bytesLeidos) opcional.
 */
export async function walkTar(stream, onFile, onProgress) {
  const reader = stream.getReader();
  let buf = new Uint8Array(0);
  let total = 0;
  let state = 'header';
  let remaining = 0, padding = 0, sink = null, collect = null, collectKind = null;
  let longName = null, pax = null;

  const append = (chunk) => {
    if (!buf.length) { buf = chunk; return; }
    const n = new Uint8Array(buf.length + chunk.length);
    n.set(buf); n.set(chunk, buf.length); buf = n;
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (value) { append(value); total += value.length; onProgress && onProgress(total); }
    let off = 0;
    for (;;) {
      if (state === 'header') {
        if (buf.length - off < 512) break;
        const h = buf.subarray(off, off + 512);
        off += 512;
        if (h.every((b) => b === 0)) continue; // bloque vacío (fin)
        let name = cstr(h, 0, 100);
        const size = octal(h, 124, 12);
        const type = String.fromCharCode(h[156] || 48);
        const magic = cstr(h, 257, 6);
        if (magic.startsWith('ustar')) {
          const prefix = cstr(h, 345, 155);
          if (prefix) name = prefix + '/' + name;
        }
        if (longName) { name = longName; longName = null; }
        if (pax && pax.path) { name = pax.path; }
        pax = null;
        remaining = size;
        padding = (512 - (size % 512)) % 512;
        sink = null; collect = null; collectKind = null;
        if (type === 'L' || type === 'x' || type === 'g') {
          collect = []; collectKind = type;
        } else if (type === '0' || type === '\0' || type === '7') {
          sink = isJunk(name) ? null : onFile(name, size);
        }
        state = remaining > 0 ? 'data' : 'pad';
        if (remaining === 0 && sink) { sink.close(); sink = null; }
      } else if (state === 'data') {
        const avail = buf.length - off;
        if (avail <= 0) break;
        const take = Math.min(avail, remaining);
        const piece = buf.subarray(off, off + take);
        if (sink) sink.write(piece);
        if (collect) collect.push(piece.slice());
        off += take; remaining -= take;
        if (remaining === 0) {
          if (sink) { sink.close(); sink = null; }
          if (collect) {
            const all = concat(collect);
            if (collectKind === 'L') longName = cstr(all, 0, all.length);
            else if (collectKind === 'x') pax = parsePax(all);
            collect = null;
          }
          state = 'pad';
        } else break;
      } else if (state === 'pad') {
        if (buf.length - off < padding) break;
        off += padding; padding = 0; state = 'header';
      }
    }
    buf = off >= buf.length ? new Uint8Array(0) : buf.slice(off);
    if (done) break;
  }
}

export function concat(parts) {
  let n = 0; for (const p of parts) n += p.length;
  const out = new Uint8Array(n); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Quita el primer directorio común (fusion-bundle-xxx/...) */
export function stripTop(paths) {
  paths = paths.filter((p) => !isJunk(p));
  const tops = new Set(paths.map((p) => p.split('/')[0]));
  if (tops.size === 1 && paths.every((p) => p.includes('/'))) {
    const t = [...tops][0] + '/';
    return (p) => p.slice(t.length);
  }
  return (p) => p;
}
