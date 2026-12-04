// Estado global de la sesión (en memoria) + carga de datos estáticos del repo.
import { store } from './core/store.js';

export const state = {
  bundle: null,          // Bundle cargado
  bundleName: '',
  model: null,           // modelo del clúster
  clientId: null,        // cliente activo (workspace)
  results: { preflight: null, health: null },
  logs: null,            // resultado del analizador de logs
  logFiles: [],          // ficheros analizados
  matrix: null,          // matriz de compatibilidad
  library: [],           // firmas del repo [{file, name, description, signatures}]
  custom: [],            // firmas propias (IndexedDB)
  settings: { target: null, deployment: 'sds', services: ['gdp', 'br'], brRole: 'hub', osdCount: 3, theme: 'light' },
};

const listeners = new Set();
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const emit = () => listeners.forEach((fn) => fn(state));

export async function loadStatic() {
  const [matrix, idx] = await Promise.all([
    fetch('data/compat-matrix.json').then((r) => r.json()),
    fetch('signatures/index.json').then((r) => r.json()),
  ]);
  state.matrix = matrix;
  state.library = await Promise.all(idx.files.map(async (f) => ({ file: f, ...(await fetch('signatures/' + f).then((r) => r.json())) })));

  const custMatrix = await store.get('settings', 'matrix').catch(() => null);
  if (custMatrix) { state.matrix = custMatrix.value; state.matrix._custom = true; }
  const saved = await store.get('settings', 'main').catch(() => null);
  if (saved) Object.assign(state.settings, saved.value);
  // Versión objetivo por defecto: la más reciente de la matriz
  const vs = Object.keys(state.matrix.fusion_versions || {}).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  if (!state.settings.target || !state.matrix.fusion_versions?.[state.settings.target]) state.settings.target = vs[0] || null;
  const disabled = await store.get('settings', 'disabledSignatures').catch(() => null);
  state.disabledSignatures = new Set(disabled?.value || []);
  state.custom = await store.all('signatures').catch(() => []);
  state.muted = (await store.get('settings', 'mutedTemplates').catch(() => null))?.value || [];
  const active = await store.get('settings', 'activeClient').catch(() => null);
  state.clientId = active?.value || null;
}

export async function saveSettings() {
  await store.put('settings', { id: 'main', value: state.settings });
}

export function allSignatures() {
  const lib = state.library.flatMap((l) => l.signatures.map((s) => ({ ...s, library: l.name })));
  const cust = state.custom.map((s) => ({ ...s, custom: true, library: 'Propias' }));
  // Una firma propia con el mismo id sustituye a la del repo
  const ids = new Set(cust.map((s) => s.id));
  return [...lib.filter((s) => !ids.has(s.id)), ...cust].filter((s) => !state.disabledSignatures?.has(s.id));
}
