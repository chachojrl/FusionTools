// Persistencia local en el navegador (IndexedDB). Nada sale del equipo.
const DB = 'fusion-toolkit';
const VERSION = 3;
const STORES = ['clients', 'history', 'signatures', 'settings', 'plans', 'surveys'];

let dbp = null;
function db() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const s of STORES) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    const out = fn(s);
    t.oncomplete = () => res(out && 'result' in out ? out.result : out);
    t.onerror = () => rej(t.error);
  });
}

export const store = {
  all: (s) => tx(s, 'readonly', (st) => st.getAll()),
  get: (s, id) => tx(s, 'readonly', (st) => st.get(id)),
  put: (s, obj) => tx(s, 'readwrite', (st) => st.put(obj)),
  del: (s, id) => tx(s, 'readwrite', (st) => st.delete(id)),
  async exportAll() {
    const out = { tool: 'fusion-delivery-toolkit', exported: new Date().toISOString() };
    for (const s of STORES) out[s] = await store.all(s);
    return out;
  },
  async importAll(data) {
    for (const s of STORES) for (const o of data[s] || []) await store.put(s, o);
  },
};

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
