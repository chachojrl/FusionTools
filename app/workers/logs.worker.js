// Web Worker: procesa logs en segundo plano para no bloquear la interfaz.
// Acepta: .tar/.tar.gz/.tgz (bundles del collector, must-gather), .gz sueltos y ficheros de texto.
import { openStream, walkTar, looksLikeTar } from '../core/archive.js';
import { isLogPath, sourceFromPath } from '../logs/normalize.js';
import { LogEngine } from '../logs/engine.js';

let engine = null;
let cancelled = false;

function lineSink(src, onBytes) {
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let rest = '';
  let lineNo = 0;
  return {
    write(chunk) {
      onBytes && onBytes(chunk.length);
      const text = rest + decoder.decode(chunk, { stream: true });
      const parts = text.split('\n');
      rest = parts.pop();
      for (const l of parts) { lineNo++; engine.line(src, l.endsWith('\r') ? l.slice(0, -1) : l, lineNo); }
      if (rest.length > 1e6) { lineNo++; engine.line(src, rest.slice(0, 2000), lineNo); rest = ''; }
    },
    close() {
      rest += decoder.decode();
      if (rest) { lineNo++; engine.line(src, rest, lineNo); }
    },
  };
}

// health/events.json del collector -> líneas de log sintéticas
function eventsSink(path) {
  const parts = [];
  return {
    write(c) { parts.push(c.slice()); },
    close() {
      try {
        const txt = new TextDecoder().decode(concat(parts));
        const items = JSON.parse(txt).items || [];
        const src = engine.addSource({ path, ns: '', pod: '', container: '', component: 'k8s-events', previous: false });
        let n = 0;
        for (const e of items) {
          const ts = e.lastTimestamp || e.eventTime || e.metadata?.creationTimestamp || '';
          const obj = `${e.involvedObject?.namespace || ''}/${e.involvedObject?.kind || ''}/${e.involvedObject?.name || ''}`;
          engine.line(src, `${ts} WARNING ${e.reason} ${obj} (x${e.count || 1}): ${e.message || ''}`, ++n);
        }
      } catch { /* JSON inválido */ }
    },
  };
}
function concat(parts) { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; }

async function processFile(file, progress) {
  const name = file.webkitRelativePath || file.name;
  if (looksLikeTar(file.name)) {
    const stream = await openStream(file);
    const nested = [];
    await walkTar(stream, (path, size) => {
      if (cancelled) return null;
      if (/\.(tar\.gz|tgz|tar)$/i.test(path) && size < 1.5e9) {
        const parts = [];
        return { write: (c) => parts.push(c.slice()), close: () => nested.push(new File(parts, path.split('/').pop())) };
      }
      if (/(^|\/)health\/events\.json$/.test(path)) return eventsSink(path);
      if (!isLogPath(path) && !/\.gz$/.test(path)) return null;
      if (/\.gz$/.test(path) && !/\.tar\.gz$/.test(path)) {
        // .log.gz dentro del tar: se descomprime aparte
        const parts = [];
        return { write: (c) => parts.push(c.slice()), close: () => nested.push(new File(parts, path)) };
      }
      const src = engine.addSource({ path, ...sourceFromPath(path) });
      progress.file(path);
      return lineSink(src);
    }, (n) => progress.bytes(n));
    for (const f of nested) await processFile(f, progress);
  } else {
    const stream = await openStream(file);
    const path = name.replace(/\.gz$/, '');
    const src = engine.addSource({ path, ...sourceFromPath(path) });
    progress.file(path);
    const reader = stream.getReader();
    const sink = lineSink(src);
    let total = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (value) { sink.write(value); total += value.length; progress.bytes(total); }
      if (done || cancelled) break;
    }
    sink.close();
  }
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  if (msg.type === 'analyze') {
    cancelled = false;
    engine = new LogEngine(msg.signatures, { refYear: msg.refYear });
    const t0 = performance.now();
    let lastPost = 0, curFile = '';
    const progress = {
      file(p) { curFile = p; },
      bytes(n) {
        const now = performance.now();
        if (now - lastPost > 250) { lastPost = now; self.postMessage({ type: 'progress', lines: engine.totalLines, file: curFile, files: engine.sources.length }); }
      },
    };
    try {
      for (const f of msg.files) { if (cancelled) break; await processFile(f, progress); }
      const res = engine.result();
      res.stats.ms = Math.round(performance.now() - t0);
      self.postMessage({ type: 'result', result: res });
    } catch (e) {
      self.postMessage({ type: 'error', error: String(e && e.message || e) });
    }
  } else if (msg.type === 'search') {
    if (!engine) return self.postMessage({ type: 'search', id: msg.id, result: { total: 0, rows: [] } });
    self.postMessage({ type: 'search', id: msg.id, result: engine.search(msg.query) });
  } else if (msg.type === 'cancel') {
    cancelled = true;
  }
};
