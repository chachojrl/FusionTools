// Limpieza de datos sensibles y reempaquetado en .tar.gz, todo en el navegador.
// Los informes solo guardan regla, fichero y número de línea: nunca el valor encontrado.
import { openStream, walkTar, concat, stripTop, isJunk } from './archive.js';

const R = '<REDACTED>';
const done = (v) => /<REDACTED/.test(v || '');

/** Reglas de secretos (siempre activas). fn(match, ...grupos) devuelve el reemplazo o null si no hay que contar. */
export const RULES = [
  { id: 'jwt', label: 'Tokens JWT (service accounts, entitlement key)', re: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/g, fn: () => '<REDACTED-JWT>' },
  { id: 'ocp', label: 'Tokens de OpenShift (sha256~)', re: /sha256~[A-Za-z0-9_-]{20,}/g, fn: () => 'sha256~<REDACTED>' },
  { id: 'bearer', label: 'Cabeceras Bearer', re: /(Bearer\s+)([A-Za-z0-9._~+/-]+=*)/g, fn: (m, a, v) => done(v) ? null : a + R },
  { id: 'certField', label: 'Campos de certificados y pull secrets', re: /("(?:caBundle|ca\.crt|tls\.crt|tls\.key|ca-bundle\.crt|\.dockerconfigjson|\.dockercfg|ssh-privatekey)"\s*:\s*")([^"]*)"/g, fn: (m, a, v) => !v || done(v) ? null : a + R + '"' },
  { id: 'dockerAuth', label: 'Credenciales de registry (auth)', re: /("auth"\s*:\s*")([A-Za-z0-9+/=]{8,})"/g, fn: (m, a) => a + R + '"' },
  { id: 'jsonSecret', label: 'Campos de contraseña, token o clave en JSON/YAML', re: /("(?:token|password|passwd|secret|secretKey|secret_key|accessKey|access_key|accessKeyId|secretAccessKey|apiKey|api_key|apikey|bearerToken|clientSecret|client_secret|privateKey)"\s*:\s*")([^"]*)"/gi, fn: (m, a, v) => !v || done(v) ? null : a + R + '"' },
  { id: 'kvSecret', label: 'Pares clave=valor con contraseñas o tokens', re: /\b((?:password|passwd|pwd|token|secret|apikey|api_key|access_key|secret_key|aws_secret_access_key|aws_access_key_id)\s*[=:]\s*(?:\\?")?)([^\s",'\\}{]+)/gi, fn: (m, a, v) => done(v) || v.length < 3 || /^(true|false|null|none|\*+|xxx+)$/i.test(v) || (!a.includes('=') && !/[\d_+/=.-]/.test(v) && v.length < 16) ? null : a + R },
    // Con «:» (texto de logs: «Secret: failed…») solo si el valor parece una credencial (dígitos/símbolos o largo).
  { id: 'urlCreds', label: 'Usuario y contraseña en URLs', re: /\b([a-z][a-z0-9+.-]*:\/\/[^/\s:@"']+:)([^@\s/"']+)@/gi, fn: (m, a, v) => done(v) ? null : a + R + '@' },
  // Al final: es la única regla que quita saltos de línea, así los números de línea de las demás son exactos.
  { id: 'pem', label: 'Claves privadas y certificados PEM', re: /-----BEGIN ([A-Z0-9 ]*PRIVATE KEY|CERTIFICATE)-----[\s\S]*?-----END \1-----/g, fn: () => '<REDACTED-PEM>' },
  { id: 'aws', label: 'Access keys de AWS/S3', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, fn: () => '<REDACTED-AKID>' },
];

const IPV4 = /\b(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}\b/g;
const KEEP_IP = /^(0\.0\.0\.0|127\.|255\.|169\.254\.)/;

/**
 * Crea un limpiador con estado (mapeos consistentes de IPs y nombres entre ficheros).
 * opts: { ips: bool, names: [[texto, sustituto], ...] }
 */
export function makeRedactor(opts = {}) {
  const ipMap = new Map();
  const names = (opts.names || []).filter(([a]) => a && a.length >= 3).sort((x, y) => y[0].length - x[0].length)
    .map(([a, b]) => [new RegExp(a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), b]);
  const report = { files: 0, changed: 0, skipped: [], binary: [], totals: {}, perFile: [] };
  const nextIp = () => { const n = ipMap.size + 1; return `198.18.${Math.floor(n / 254)}.${(n % 254) + 1}`; };

  function text(t, path) {
    const hits = {}; const lines = {};
    const lineOf = (s, off) => { let n = 1; for (let i = 0; i < off; i++) if (s.charCodeAt(i) === 10) n++; return n; };
    const count = (id, off, s) => { hits[id] = (hits[id] || 0) + 1; if (!lines[id]) lines[id] = []; if (lines[id].length < 5) lines[id].push(lineOf(s, off)); };
    let out = t;
    for (const r of RULES) {
      r.re.lastIndex = 0;
      if (!r.re.test(out)) continue;
      r.re.lastIndex = 0;
      const cur = out;
      out = out.replace(r.re, (...a) => { const off = a[a.length - 2]; const v = r.fn(...a); if (v == null) return a[0]; count(r.id, off, cur); return v; });
    }
    if (opts.ips) { const cur = out; out = out.replace(IPV4, (ip, off) => { if (KEEP_IP.test(ip)) return ip; if (!ipMap.has(ip)) ipMap.set(ip, nextIp()); count('ip', off, cur); return ipMap.get(ip); }); }
    for (const [re, b] of names) { const cur = out; out = out.replace(re, (m, off) => { count('name', off, cur); return b; }); }
    const n = Object.values(hits).reduce((a, b) => a + b, 0);
    report.files++;
    if (n) {
      report.changed++;
      for (const [k, v] of Object.entries(hits)) report.totals[k] = (report.totals[k] || 0) + v;
      report.perFile.push({ path, hits, lines });
    }
    return out;
  }
  return { text, report, ipMap, labels: { ...Object.fromEntries(RULES.map((r) => [r.id, r.label])), ip: 'Direcciones IPv4 (anonimizadas)', name: 'Nombres sustituidos (cliente, dominio…)' } };
}

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });
const isBinary = (b) => { const n = Math.min(b.length, 8192); for (let i = 0; i < n; i++) if (b[i] === 0) return true; return false; };

/** Aplica el limpiador a un fichero en bytes; devuelve bytes (sin tocar si es binario o no es UTF-8). */
export function redactBytes(rd, path, bytes) {
  if (!bytes.length) return bytes;
  if (isBinary(bytes)) { rd.report.binary.push(path); return bytes; }
  let t; try { t = dec.decode(bytes); } catch { rd.report.binary.push(path); return bytes; }
  const out = rd.text(t, path);
  return out === t ? bytes : enc.encode(out);
}

// ---------------- Escritor de tar (ustar + nombres largos GNU) ----------------
function header(name, size, type = '0') {
  const h = new Uint8Array(512);
  const put = (s, off, len) => { const b = enc.encode(s); h.set(b.subarray(0, len), off); };
  const oct = (n, off, len) => put(n.toString(8).padStart(len - 1, '0') + '\0', off, len);
  put(name, 0, 100); oct(0o644, 100, 8); oct(0, 108, 8); oct(0, 116, 8); oct(size, 124, 12);
  oct(Math.floor(Date.now() / 1000), 136, 12); h.fill(32, 148, 156); h[156] = type.charCodeAt(0);
  put('ustar\0', 257, 6); put('00', 263, 2);
  let sum = 0; for (const b of h) sum += b;
  put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return h;
}
const pad = (n) => new Uint8Array((512 - (n % 512)) % 512);

export class TarWriter {
  constructor() { this.parts = []; this.count = 0; this.bytes = 0; }
  add(path, data) {
    const b = typeof data === 'string' ? enc.encode(data) : data;
    const nb = enc.encode(path);
    if (nb.length > 100) { this.parts.push(header('././@LongLink', nb.length + 1, 'L'), nb, new Uint8Array(1), pad(nb.length + 1)); }
    this.parts.push(header(nb.length > 100 ? path.slice(0, 99) : path, b.length), b, pad(b.length));
    this.count++; this.bytes += b.length;
  }
  async gzip() {
    const tar = new Blob([...this.parts, new Uint8Array(1024)]);
    return new Response(tar.stream().pipeThrough(new CompressionStream('gzip'))).blob();
  }
}

const MAX = 200 * 1024 * 1024;

/**
 * Recorre ficheros (un .tar/.tar.gz o los ficheros de una carpeta), limpia cada uno y lo añade al tar bajo prefix.
 * Devuelve el número de ficheros añadidos.
 */
export async function redactInto(tw, rd, files, prefix, onProgress) {
  const list = [...files]; let n = 0;
  const total = list.reduce((a, f) => a + f.size, 0) || 1; let base = 0;
  for (const f of list) {
    if (/\.(tar|tar\.gz|tgz)$/i.test(f.name)) {
      const got = [];
      await walkTar(await openStream(f), (path, size) => {
        if (size > MAX) { rd.report.skipped.push({ path, size }); return null; }
        const parts = [];
        return { write: (c) => parts.push(c.slice()), close: () => got.push([path, concat(parts)]) };
      }, (b) => onProgress && onProgress(Math.min(0.99, (base + b * 0.3) / total)));
      const strip = stripTop(got.map(([p]) => p));
      for (const [p, b] of got) { tw.add(prefix + strip(p), redactBytes(rd, strip(p), b)); n++; }
    } else {
      const rel = f.webkitRelativePath || f.name;
      if (isJunk(rel)) continue;
      if (f.size > MAX) { rd.report.skipped.push({ path: rel, size: f.size }); continue; }
      const p = list.length > 1 ? rel.split('/').slice(1).join('/') || rel : rel;
      tw.add(prefix + p, redactBytes(rd, p, new Uint8Array(await f.arrayBuffer()))); n++;
    }
    base += f.size; onProgress && onProgress(Math.min(0.99, base / total));
  }
  return n;
}

/** Informe de limpieza en texto (sin valores). */
export function reportText(rd) {
  const r = rd.report; const L = [];
  L.push('Informe de limpieza de datos sensibles', '======================================', '');
  L.push(`Ficheros revisados: ${r.files}`, `Ficheros con cambios: ${r.changed}`, '');
  L.push('Reemplazos por tipo:');
  for (const [k, v] of Object.entries(r.totals)) L.push(`  - ${rd.labels[k] || k}: ${v}`);
  if (!Object.keys(r.totals).length) L.push('  (ninguno)');
  if (r.binary.length) L.push('', 'Ficheros binarios o no UTF-8, incluidos sin revisar:', ...r.binary.map((p) => '  - ' + p));
  if (r.skipped.length) L.push('', 'Ficheros no incluidos por tamaño (> 200 MB):', ...r.skipped.map((s) => `  - ${s.path} (${Math.round(s.size / 1048576)} MB)`));
  if (r.perFile.length) {
    L.push('', 'Detalle por fichero (regla: primeras líneas):');
    for (const f of r.perFile) L.push(`  ${f.path}`, ...Object.entries(f.hits).map(([k, v]) => `      ${k}: ${v} (líneas ${f.lines[k].join(', ')})`));
  }
  if (rd.ipMap.size) L.push('', `IPs anonimizadas: ${rd.ipMap.size} (mapeo consistente a 198.18.0.0/15; la tabla de correspondencias no se incluye).`);
  L.push('', 'La herramienta reduce el riesgo pero no lo elimina: revisa el contenido antes de enviarlo.');
  return L.join('\n') + '\n';
}
