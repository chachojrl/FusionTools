// Acciones compartidas entre vistas.
import { state, emit, allSignatures } from './state.js';
import { loadBundle } from './core/bundle.js';
import { buildModel } from './core/model.js';
import { runRules, score, counts } from './core/rules.js';
import { preflightRules } from './modules/preflight-rules.js';
import { healthRules } from './modules/health-rules.js';
import { preflightSteps, healthSteps } from './modules/remediation.js';
import { store, uid } from './core/store.js';
import { applyMuted } from './logs/noise.js';

export const RULESETS = { preflight: preflightRules, health: healthRules };
export const STEPS = { preflight: preflightSteps, health: healthSteps };

export async function openBundle(files, onProgress) {
  const b = await loadBundle(files, onProgress);
  if (!b.has('manifest.json') && !b.has('cluster/clusterversion.json') && !b.logIndex.size) {
    throw new Error('No parece un bundle del collector (no hay manifest.json ni cluster/). Si son logs o un must-gather, usa el Analizador de logs.');
  }
  state.bundle = b;
  state.bundleName = files.length === 1 ? files[0].name : (files[0].webkitRelativePath || '').split('/')[0] || 'carpeta';
  state.model = buildModel(b);
  state.logs = null;
  state.historyId = null;
  runChecks('preflight');
  runChecks('health');
  await recordHistory();
  emit();
  return b;
}

export function runChecks(kind) {
  if (!state.model) return null;
  const st = state.settings;
  const ctx = { matrix: state.matrix, target: st.target, deployment: st.deployment || 'sds', services: st.services, brRole: st.brRole || 'hub', osdCount: +st.osdCount || 3 };
  const results = runRules(RULESETS[kind], state.model, ctx, STEPS[kind]);
  const enough = state.model.collected?.cluster || state.model.collected?.nodes;
  state.results[kind] = { results, score: enough ? score(results) : null, counts: counts(results), at: Date.now(), ctx: { target: ctx.target, deployment: ctx.deployment, services: [...ctx.services], brRole: ctx.brRole, osdCount: ctx.osdCount } };
  return state.results[kind];
}

export async function recordHistory(extra = {}) {
  if (!state.clientId || !state.model) return;
  const m = state.model;
  const id = state.historyId || uid();
  state.historyId = id;
  const entry = {
    id, clientId: state.clientId, at: Date.now(), bundle: state.bundleName,
    manifest: m.manifest, ocp: m.ocp?.version, fusion: m.fusion?.version, nodes: m.nodes.length,
    preflight: state.results.preflight && { score: state.results.preflight.score, counts: state.results.preflight.counts },
    health: state.results.health && { score: state.results.health.score, counts: state.results.health.counts },
    logs: state.logs && { findings: state.logs.findings.length, critical: state.logs.findings.filter((f) => f.severity === 'critical').length, lines: state.logs.stats.lines },
    ...extra,
  };
  await store.put('history', entry);
}

// ---------------- Analizador de logs (Web Worker) ----------------
let worker = null;
let searchSeq = 0;
const pending = new Map();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./workers/logs.worker.js', import.meta.url), { type: 'module' });
  worker.addEventListener('message', (ev) => {
    const m = ev.data;
    if (m.type === 'search' && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
  });
  return worker;
}

export function analyzeLogs(files, onProgress) {
  const w = getWorker();
  return new Promise((resolve, reject) => {
    const h = (ev) => {
      const m = ev.data;
      if (m.type === 'progress') onProgress && onProgress(m);
      else if (m.type === 'result') { w.removeEventListener('message', h); state.logs = m.result; applyMuted(state.logs, state.muted); state.logFiles = files.map((f) => f.webkitRelativePath || f.name); recordHistory().finally(emit); resolve(m.result); }
      else if (m.type === 'error') { w.removeEventListener('message', h); reject(new Error(m.error)); }
    };
    w.addEventListener('message', h);
    const refYear = state.model?.manifest?.collected_at ? new Date(state.model.manifest.collected_at).getUTCFullYear() : new Date().getUTCFullYear();
    w.postMessage({ type: 'analyze', files, signatures: allSignatures(), refYear });
  });
}
/** Silencia (o deja de silenciar) una plantilla de error como ruido conocido. */
export async function toggleMuted(entry) {
  const i = (state.muted || []).findIndex((m) => m.re === entry.re);
  state.muted = i >= 0 ? state.muted.filter((_, k) => k !== i) : [...(state.muted || []), { ...entry, at: Date.now() }];
  await store.put('settings', { id: 'mutedTemplates', value: state.muted });
  applyMuted(state.logs, state.muted);
  emit();
}

export function cancelLogs() { worker && worker.postMessage({ type: 'cancel' }); }

export function searchLogs(query) {
  const w = getWorker();
  const id = ++searchSeq;
  return new Promise((resolve) => { pending.set(id, resolve); w.postMessage({ type: 'search', id, query }); });
}

export async function fetchSample(name) {
  const r = await fetch('samples/' + name);
  if (!r.ok) throw new Error('No se encontró el ejemplo ' + name);
  const blob = await r.blob();
  return new File([blob], name);
}
