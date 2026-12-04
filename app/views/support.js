// Paquete para un caso de soporte de IBM.
import { state } from '../state.js';
import { html, icon, $, $$, download, toast, copyText } from '../ui/dom.js';
import { stepsHtml, bindSteps } from '../ui/steps.js';
import { store } from '../core/store.js';
import { makeRedactor, redactInto, reportText, TarWriter } from '../core/redact.js';
import { SEVERITY, AREAS, defaults, parseNames, environment, envLabels, subject, caseText, collectSteps, findingsMd } from '../modules/support.js';

let o = null;
let lastReport = null;
const key = () => 'support:' + (state.clientId || 'none');
const slug = (s) => String(s || '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '') || 'caso';
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');

export async function render(el) {
  const saved = (await store.get('settings', key()).catch(() => null))?.value;
  o = { ...defaults(state.model), ...(saved || {}) };
  if (!saved?.names && state.model) o.names = defaults(state.model).names;
  lastReport = null;
  el.innerHTML = html`<div class="page-header"><div class="breadcrumb">Analizar${state.model ? ` · ${state.model.manifest.client || 'Cliente'}` : ''}</div>
    <h1 class="h-productive-05">Paquete para soporte IBM</h1>
    <p>Prepara un caso para IBM Support: texto del caso con la severidad y el entorno, hallazgos del health check y de los logs, comandos para recoger must-gather y un paquete .tar.gz con el bundle limpio de tokens, contraseñas y certificados. Todo se procesa en este navegador.</p></div>
    <div id="spBody"></div>`;
  draw();
  bindSteps(el);
}

const src = () => ({ m: state.model, env: environment(state.model, state.settings.deployment), health: state.results.health, preflight: state.results.preflight, logs: state.logs });
const redactor = () => makeRedactor({ ips: o.ips, names: parseNames(o.names) });

function attachments() {
  const a = [];
  if (state.bundle && o.incBundle) a.push(`${slug(o.caseNo)}-fusion-support-<date>.tar.gz (collector bundle, sanitized: tokens, passwords, certificates${o.ips ? ', IPs' : ''}${parseNames(o.names).length ? ', names' : ''})`);
  return a;
}
const fullText = () => redactor().text(subject(o, src().env) + '\n\n' + caseText(o, src(), attachments()), 'case.txt');

function field(k, label, input, help = '') {
  return html`<div class="field"><label for="s_${k}">${label}</label>${input}${help ? html`<div class="helper">${help}</div>` : ''}</div>`;
}
const ta = (k, rows, ph) => html`<textarea class="input" id="s_${k}" data-k="${k}" rows="${rows}" placeholder="${ph}">${o[k] || ''}</textarea>`;
const inp = (k, ph = '', type = 'text') => html`<input class="input" id="s_${k}" data-k="${k}" type="${type}" value="${o[k] || ''}" placeholder="${ph}">`;
const chk = (k, label, disabled = false, help = '') => html`<label class="checkbox" title="${help}"><input type="checkbox" id="s_${k}" data-k="${k}" ${o[k] && !disabled ? 'checked' : ''} ${disabled ? 'disabled' : ''}> ${label}</label>`;

function draw() {
  const s = src(); const env = s.env;
  const box = $('#spBody');
  box.innerHTML = html`
    ${!state.model ? html`<div class="notification info">${icon('info')}<div>Sin bundle cargado: el caso no llevará los datos del entorno. <a href="#/load">Carga un bundle</a> para añadir versiones, servicios, hallazgos y el bundle limpio. «Limpiar otro fichero», al final, funciona sin bundle.</div></div>` : ''}
    <div class="section" style="margin-top:0"><h2>Caso</h2>
      <div class="tile"><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:16px">
        ${field('severity', 'Severidad', html`<select class="input" id="s_severity" data-k="severity">${[1, 2, 3, 4].map((n) => html`<option value="${n}" ${String(n) === String(o.severity) ? 'selected' : ''}>Severidad ${n}</option>`)}</select>`, SEVERITY[o.severity]?.es)}
        ${field('area', 'Área', html`<select class="input" id="s_area" data-k="area">${AREAS.map(([v, es]) => html`<option value="${v}" ${v === o.area ? 'selected' : ''}>${es}</option>`)}</select>`)}
        ${field('lang', 'Idioma del texto', html`<select class="input" id="s_lang" data-k="lang"><option value="en" ${o.lang === 'en' ? 'selected' : ''}>Inglés</option><option value="es" ${o.lang === 'es' ? 'selected' : ''}>Español</option></select>`, 'Los casos los puede atender soporte de cualquier país: el inglés evita esperas.')}
        ${field('caseNo', 'Número de caso (si ya existe)', inp('caseNo', 'TS0…'))}
        ${field('started', 'Inicio del problema', inp('started', '', 'datetime-local'), 'Hora local de este equipo; en el texto va en UTC.')}
      </div>
      <div style="margin-top:16px">${field('title', 'Título', inp('title', 'p. ej. Backup jobs fail with "transaction-manager timeout" since upgrade'))}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(420px,1fr));gap:16px;margin-top:16px">
        ${field('symptom', 'Descripción del problema', ta('symptom', 5, 'Qué pasa, mensajes de error exactos, qué componentes, desde cuándo, si es intermitente…'))}
        ${field('impact', 'Impacto en el negocio', ta('impact', 5, 'Qué no puede hacer el cliente, si es producción, aplicaciones afectadas, plazos…'))}
        ${field('changes', 'Cambios recientes', ta('changes', 3, 'Actualizaciones, cambios de red, certificados, nodos añadidos…'))}
        ${field('tried', 'Acciones ya realizadas', ta('tried', 3, 'Reinicios de pods, comandos ejecutados y su resultado…'))}
        ${field('contact', 'Contacto y disponibilidad', ta('contact', 2, 'Quién atiende a soporte, zona horaria, horario, forma de acceso remoto…'), o.severity === '1' ? 'En severidad 1, IBM espera un contacto disponible 24x7.' : '')}
      </div></div>
    </div>

    ${env ? html`<div class="section"><h2>Entorno <span class="helper">(del bundle)</span></h2><div class="tile"><dl class="kv">${Object.entries(env).map(([k, v]) => html`<dt>${envLabels('es')[k]}</dt><dd>${v}</dd>`)}</dl></div></div>` : ''}

    <div class="section"><h2>Qué incluir</h2>
      <div class="tile"><div style="display:flex;flex-wrap:wrap;gap:8px 32px">
        ${chk('incHealth', `Health check (${(s.health?.results || []).filter((r) => r.status === 'fail' || r.status === 'warn').length} fallos/avisos)`, !s.health)}
        ${chk('incPreflight', 'Preflight', !s.preflight)}
        ${chk('incLogs', s.logs ? `Análisis de logs (${s.logs.findings.length} problemas conocidos)` : 'Análisis de logs (sin analizar)', !s.logs)}
        ${chk('incBundle', 'Bundle limpio en el paquete', !state.bundle)}
        ${chk('ips', 'Anonimizar IPs', false, 'Sustituye cada IP por otra de 198.18.0.0/15 de forma consistente. Soporte puede necesitar las IPs reales para problemas de red.')}
      </div>
      <div style="margin-top:16px">${field('names', 'Nombres a sustituir (uno por línea: texto = sustituto)', ta('names', 3, 'acme.local = example.com\nprod01 = cluster'), 'Se aplica al texto del caso, a los hallazgos y al bundle. Tokens, contraseñas, claves privadas, certificados y credenciales de registry se eliminan siempre.')}</div>
      <div class="btn-set" style="margin-top:16px">
        <button class="btn" id="pkg" ${!state.model ? 'disabled' : ''}>Descargar paquete (.tar.gz) ${icon('download')}</button>
        <button class="btn secondary" id="copyCase">Copiar texto del caso ${icon('copy')}</button>
        <button class="btn ghost" id="scan" ${!state.bundle ? 'disabled' : ''}>Comprobar datos sensibles del bundle ${icon('search')}</button>
      </div>
      <div id="spStatus" style="margin-top:16px"></div></div>
    </div>

    <div class="section"><h2>Texto para el caso</h2>
      <p class="helper" style="margin:-8px 0 8px">Pégalo en el caso de IBM Support (la primera línea es el asunto). Pasa por la misma limpieza que el paquete.</p>
      <div class="cmd"><pre id="caseTxt" style="white-space:pre-wrap;max-height:420px;overflow:auto">${fullText()}</pre><button class="cmd-copy" type="button" title="Copiar" aria-label="Copiar">${icon('copy', 14)}</button></div>
    </div>

    <div class="section"><h2>Recoger más datos (must-gather)</h2>
      <p class="helper" style="margin:-8px 0 8px">Lo que suele pedir soporte además del bundle. Las imágenes de must-gather dependen de la versión: el primer paso las lista desde los operadores instalados.</p>
      ${stepsHtml(collectSteps(state.model, o))}
    </div>

    <div class="section"><h2>Limpiar otro fichero</h2>
      <p class="helper" style="margin:-8px 0 8px">Un must-gather, un inspect o cualquier .tar.gz antes de subirlo al caso: se aplican las mismas reglas y los nombres a sustituir de arriba.</p>
      <div class="btn-set"><button class="btn secondary" id="other">Elegir .tar.gz ${icon('upload')}</button></div>
      <input type="file" id="otherFile" accept=".gz,.tgz,.tar" hidden>
      <div id="otherStatus" style="margin-top:16px"></div>
    </div>`;

  $$('[data-k]', box).forEach((e) => {
    const ev = e.tagName === 'SELECT' || e.type === 'checkbox' ? 'change' : 'input';
    e.addEventListener(ev, () => {
      o[e.dataset.k] = e.type === 'checkbox' ? e.checked : e.value;
      store.put('settings', { id: key(), value: o });
      if (ev === 'change') draw(); else refresh();
    });
  });
  $('#copyCase').onclick = () => copyText(fullText());
  $('#pkg').onclick = buildPackage;
  $('#scan').onclick = scan;
  $('#other').onclick = () => $('#otherFile').click();
  $('#otherFile').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) cleanOther(f); };
  if (lastReport) $('#spStatus').innerHTML = reportHtml(lastReport.rd, lastReport.title);
}

let tmr = null;
function refresh() {
  clearTimeout(tmr);
  tmr = setTimeout(() => { const p = $('#caseTxt'); if (p) p.textContent = fullText(); }, 250);
}

function reportHtml(rd, title) {
  const r = rd.report; const tot = Object.entries(r.totals);
  return html`<div class="notification ${tot.length ? 'warning' : 'success'}">${icon(tot.length ? 'warn' : 'success')}<div><b>${title}</b>
    ${r.files} ficheros revisados, ${r.changed} con reemplazos.${r.binary.length ? ` ${r.binary.length} binarios sin revisar.` : ''}${r.skipped.length ? ` ${r.skipped.length} omitidos por tamaño.` : ''}</div></div>
    ${tot.length ? html`<div class="table-wrap" style="margin-top:8px"><table class="dt compact"><thead><tr><th>Tipo</th><th class="num">Reemplazos</th></tr></thead><tbody>${tot.map(([k, v]) => html`<tr><td>${rd.labels[k] || k}</td><td class="num">${v}</td></tr>`)}</tbody></table></div>
    <details style="margin-top:8px"><summary class="helper" style="cursor:pointer">Ficheros afectados (${r.perFile.length}) — solo regla y línea, nunca el valor</summary>
      <div class="table-wrap"><table class="dt compact"><thead><tr><th>Fichero</th><th>Regla: líneas</th></tr></thead><tbody>${r.perFile.slice(0, 300).map((f) => html`<tr><td style="word-break:break-all">${f.path}</td><td>${Object.entries(f.hits).map(([k, v]) => `${k} ×${v} (${f.lines[k].join(', ')})`).join(' · ')}</td></tr>`)}</tbody></table></div></details>` : ''}`;
}

const progress = (where, label) => (p) => { const e = $(where); if (e) e.innerHTML = html`<div class="notification info">${icon('info')}<div>${label} ${Math.round(p * 100)} %</div></div>`; };

async function scan() {
  const rd = redactor();
  try {
    await redactInto(new TarWriter(), rd, state.bundle.sources, '', progress('#spStatus', 'Revisando el bundle…'));
    lastReport = { rd, title: Object.keys(rd.report.totals).length ? 'El bundle contiene datos que se limpiarán al empaquetar' : 'No se han encontrado datos sensibles con las reglas actuales' };
    $('#spStatus').innerHTML = reportHtml(rd, lastReport.title);
  } catch (e) { $('#spStatus').innerHTML = ''; toast(e.message || String(e), 'error'); }
}

async function buildPackage() {
  const s = src(); const rd = redactor();
  const root = `${slug(o.caseNo)}-fusion-support-${stamp()}/`;
  const tw = new TarWriter();
  try {
    if (state.bundle && o.incBundle) await redactInto(tw, rd, state.bundle.sources, root + 'bundle/', progress('#spStatus', 'Limpiando el bundle…'));
    const txt = rd.text(subject(o, s.env) + '\n\n' + caseText(o, s, attachments()), '00-case.txt');
    tw.add(root + '00-case.txt', txt);
    if (s.env) tw.add(root + '01-environment.json', rd.text(JSON.stringify({ ...s.env, generatedBy: 'Fusion Delivery Toolkit', generatedAt: new Date().toISOString() }, null, 2), '01-environment.json'));
    tw.add(root + '02-findings.md', rd.text(findingsMd(s, o), '02-findings.md'));
    tw.add(root + '03-redaction-report.txt', reportText(rd));
    const blob = await tw.gzip();
    download(root.slice(0, -1) + '.tar.gz', blob);
    lastReport = { rd, title: `Paquete generado: ${tw.count} ficheros, ${blob.size < 1048576 ? Math.ceil(blob.size / 1024) + " KB" : (blob.size / 1048576).toFixed(1) + " MB"}` };
    $('#spStatus').innerHTML = reportHtml(rd, lastReport.title);
  } catch (e) { $('#spStatus').innerHTML = ''; toast(e.message || String(e), 'error'); }
}

async function cleanOther(f) {
  const rd = redactor(); const tw = new TarWriter();
  const base = f.name.replace(/\.(tar\.gz|tgz|tar|gz)$/i, '');
  try {
    await redactInto(tw, rd, [f], base + '-redacted/', progress('#otherStatus', `Limpiando ${f.name}…`));
    tw.add(base + '-redacted/REDACTION-REPORT.txt', reportText(rd));
    const blob = await tw.gzip();
    download(base + '-redacted.tar.gz', blob);
    $('#otherStatus').innerHTML = reportHtml(rd, `${base}-redacted.tar.gz: ${tw.count} ficheros, ${blob.size < 1048576 ? Math.ceil(blob.size / 1024) + " KB" : (blob.size / 1048576).toFixed(1) + " MB"}`);
  } catch (e) { $('#otherStatus').innerHTML = ''; toast(e.message || String(e), 'error'); }
}
