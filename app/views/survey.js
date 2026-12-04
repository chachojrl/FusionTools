// Cuestionario de sitio (site survey).
import { state, saveSettings, emit } from '../state.js';
import { html, icon, $, $$, statusEl, download, modal, toast, copyText } from '../ui/dom.js';
import { store, uid } from '../core/store.js';
import { xlsx, readXlsx } from '../core/xlsx.js';
import { versions as mxVersions } from '../core/matrix.js';
import { AREAS, SECTIONS, newSurvey, visible, optionsOf, display, parseAnswer, evaluate, sheets, pendingMail, toNetplan, toSizing } from '../modules/survey.js';
import { newPlan, generateNodes } from '../modules/netplan.js';
import { defaults as sizingDefaults } from '../modules/sizing.js';

let sv = null;
let tab = null;
let saveT = null;
let shown = '';

const vs = () => mxVersions(state.matrix);
const fileBase = () => `site-survey-${(sv.answers.client || sv.name || 'cliente').replace(/[^\w-]+/g, '_')}-${new Date().toISOString().slice(0, 10)}`;
function save() { clearTimeout(saveT); saveT = setTimeout(async () => { sv.updated = Date.now(); await store.put('surveys', sv); await store.put('settings', { id: 'activeSurvey', value: sv.id }); }, 400); }

async function fromClient(s) {
  const c = state.clientId ? await store.get('clients', state.clientId).catch(() => null) : null;
  if (!c) return s;
  s.name = `Site survey — ${c.name}`;
  s.answers.client = c.name;
  const mm = c.api?.match(/api\.([a-z0-9-]+)\.([a-z0-9.-]+?)(:\d+)?(\/|$)/i);
  if (mm) { s.answers.cluster = mm[1].toLowerCase(); s.answers.domain = mm[2].toLowerCase(); }
  if (/hci/i.test(c.fusion || '')) s.answers.deployment = 'hci'; else if (/sds/i.test(c.fusion || '')) s.answers.deployment = 'sds';
  if (c.windows) s.answers.windows = c.windows;
  return s;
}

export async function render(el) {
  const all = (await store.all('surveys').catch(() => [])).sort((a, b) => b.updated - a.updated);
  const active = await store.get('settings', 'activeSurvey').catch(() => null);
  const mine = all.filter((s) => !state.clientId || s.clientId === state.clientId || !s.clientId);
  sv = all.find((s) => s.id === (sv?.id || active?.value)) || mine[0] || null;

  el.innerHTML = html`
    <div class="page-header">
      <div class="breadcrumb">Planificar</div>
      <h1 class="h-productive-05">Cuestionario de sitio</h1>
      <p>Lo que hay que saber del cliente antes de instalar: contactos, centro de datos, red, seguridad, backup y soporte. Envíalo en Excel, importa las respuestas y revisa qué bloquea la instalación. Las respuestas pasan al plan de red, al sizing y al preflight.</p>
      <div class="actions">
        ${all.length ? html`<select class="input" id="pick" style="width:auto;min-width:240px" aria-label="Cuestionario">${all.map((s) => html`<option value="${s.id}" ${s.id === sv?.id ? 'selected' : ''}>${s.name}</option>`)}</select>` : ''}
        <button class="btn ${sv ? 'secondary' : ''}" id="new">Nuevo cuestionario ${icon('add')}</button>
        <button class="btn ghost" id="imp">Importar ${icon('upload')}</button>
        ${sv ? html`<button class="btn ghost" id="del" aria-label="Eliminar cuestionario">${icon('trash')}</button>` : ''}
        <input type="file" id="impFile" accept=".xlsx,.json" hidden>
      </div>
    </div>
    ${sv ? html`<div id="sum"></div><div id="tabs"></div><div id="body"></div>` : html`<div class="empty"><h3>Aún no hay cuestionarios</h3><p>Crea uno para empezar, o importa un Excel o JSON exportado desde aquí. Si hay un cliente activo, se rellenan su nombre y, si consta la URL de la API, el clúster y el dominio.</p></div>`}`;

  $('#new').onclick = async () => { sv = await fromClient(newSurvey(state.clientId, state.settings.target)); tab = null; await store.put('surveys', sv); render(el); };
  $('#imp').onclick = () => $('#impFile').click();
  $('#impFile').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) await importFile(f, el); };
  if (!sv) return;
  $('#pick') && ($('#pick').onchange = (e) => { sv = all.find((s) => s.id === e.target.value); tab = null; save(); render(el); });
  $('#del').onclick = async () => {
    if (!await modal({ title: `Eliminar ${sv.name}`, body: '<p>Se eliminará este cuestionario de este navegador.</p>', primary: 'Eliminar', danger: true })) return;
    await store.del('surveys', sv.id); sv = null; render(el);
  };
  draw();
}

// ------------------------------------------------------------------ importación
async function importFile(f, el) {
  try {
    if (/\.json$/i.test(f.name)) {
      const d = JSON.parse(await f.text());
      if (!d.answers) throw new Error('El JSON no es un cuestionario exportado desde esta herramienta.');
      sv = { ...newSurvey(state.clientId), ...d, id: uid(), clientId: state.clientId ?? d.clientId ?? null, updated: Date.now() };
      await store.put('surveys', sv); toast('Cuestionario importado'); tab = null; return render(el);
    }
    const books = await readXlsx(f);
    const sh = books.find((b) => /cuestionario/i.test(b.name)) || books[0];
    const head = (sh?.rows[0] || []).map((x) => String(x).trim().toLowerCase());
    const ci = head.indexOf('id'), cr = head.indexOf('respuesta');
    if (ci < 0 || cr < 0) throw new Error('No encuentro las columnas "ID" y "Respuesta" en la primera hoja.');
    const incoming = new Map(sh.rows.slice(1).filter((r) => r[ci]).map((r) => [String(r[ci]).trim(), r[cr]]));
    if (!sv) { sv = await fromClient(newSurvey(state.clientId, state.settings.target)); sv.name = `Site survey — ${f.name.replace(/\.xlsx$/i, '')}`; }
    const all = SECTIONS.flatMap((s) => s.qs);
    const byId = new Map(all.map((q) => [q.id, q]));
    let n = 0; const bad = [];
    for (const [id, text] of incoming) {
      const q = byId.get(id); if (!q) continue;
      const v = parseAnswer(q, text, vs());
      if (v === null) { bad.push(`${q.q}: "${text}"`); continue; }
      if (v === '') continue;
      if (sv.answers[id] !== v) { sv.answers[id] = v; n++; }
    }
    sv.updated = Date.now(); await store.put('surveys', sv);
    if (bad.length) await modal({ title: `${n} respuesta(s) importadas`, body: html`<p>Estas respuestas no encajan con las opciones válidas y no se han importado; revísalas a mano:</p><ul class="detail">${bad.map((b) => html`<li>${b}</li>`)}</ul>`.s, primary: 'Entendido', secondary: '' });
    else toast(`${n} respuesta(s) importadas`);
    render(el);
  } catch (err) { toast(err.message || String(err), 'error'); }
}

// ------------------------------------------------------------------ dibujo
const field = (q, a, flags) => {
  const v = a[q.id] ?? '';
  const id = `q_${q.id}`;
  const o = optionsOf(q, vs());
  let input;
  if (q.type === 'multi') input = html`<div style="display:flex;gap:16px;flex-wrap:wrap;min-height:40px;align-items:center">${o.map(([k, l]) => html`<label class="checkbox"><input type="checkbox" data-multi="${q.id}" value="${k}" ${String(v).split(',').includes(k) ? 'checked' : ''}> ${l.split(' (')[0]}</label>`)}</div>`;
  else if (o) input = html`<select class="input" id="${id}" data-q="${q.id}"><option value="">—</option>${o.map(([k, l]) => html`<option value="${k}" ${String(v) === k ? 'selected' : ''}>${l}</option>`)}</select>`;
  else if (q.type === 'textarea') input = html`<textarea class="input" id="${id}" data-q="${q.id}" rows="3" placeholder="${q.ph || ''}">${v}</textarea>`;
  else input = html`<input class="input" id="${id}" data-q="${q.id}" value="${v}" placeholder="${q.ph || ''}" type="${q.type === 'date' ? 'date' : q.type === 'number' ? 'number' : 'text'}" ${q.type === 'number' ? 'min="0" step="any"' : ''} spellcheck="false" autocomplete="off">`;
  const wide = q.type === 'textarea' || q.type === 'multi' || q.q.length > 70;
  return html`<div class="field" style="margin:0;${wide ? 'grid-column:1/-1' : ''}">
    <label for="${id}">${q.q}${q.req ? html` <span style="color:var(--support-error)" title="Obligatoria">*</span>` : ''} <span class="helper" style="display:inline">· ${AREAS[q.area] || ''}</span></label>
    ${input}${q.why ? html`<div class="helper">${q.why}</div>` : ''}
    <div data-flag="${q.id}">${flagNotes(flags, q.id)}</div></div>`;
};
const flagNotes = (flags, id) => html`${flags.filter((f) => f.q === id && f.status !== 'info').map((f) => html`<div class="helper" style="display:flex;gap:6px;align-items:flex-start;margin-top:4px;color:var(--text-primary)">${statusEl(f.status)} <span><b style="font-weight:600">${f.title}.</b> ${f.detail}</span></div>`)}`;

function draw() {
  const ev = evaluate(sv, state.matrix);
  if (!tab || (tab !== 'alerts' && tab !== 'mail' && !ev.secs.some((s) => s.id === tab))) tab = ev.secs[0].id;
  drawSummary(ev); drawTabs(ev); drawBody(ev);
}

function drawSummary(ev) {
  const nf = ev.flags.filter((f) => f.status === 'fail').length, nw = ev.flags.filter((f) => f.status === 'warn').length;
  const hci = sv.answers.deployment === 'hci';
  $('#sum').innerHTML = html`
    <div class="grid cols-3" style="margin-bottom:16px">
      <div class="tile"><div class="label-01">Respondido</div><div class="h-productive-05" style="margin:8px 0">${ev.score} %</div>
        <div class="helper">${ev.answered.length} de ${ev.all.length} preguntas</div></div>
      <div class="tile"><div class="label-01">Obligatorias sin responder</div><div class="h-productive-05" style="margin:8px 0">${ev.pendingReq.length}</div>
        <div class="helper">${ev.ready ? html`<span class="tag green">${icon('check', 12)} Listo para instalar</span>` : 'Hacen falta antes de la instalación'}</div></div>
      <div class="tile"><div class="label-01">Alertas</div><div class="h-productive-05" style="margin:8px 0">${nf ? html`<span style="color:var(--support-error)">${nf}</span>` : 0} <span class="h-productive-03" style="color:var(--text-secondary)">/ ${nw} avisos</span></div>
        <div class="helper">Bloqueantes / avisos según las respuestas y la matriz</div></div>
    </div>
    <div class="btn-set" style="margin-bottom:16px;flex-wrap:wrap">
      <button class="btn sm" id="xls">Excel para el cliente ${icon('download')}</button>
      <button class="btn secondary sm" id="json">JSON ${icon('download')}</button>
      ${hci ? html`<button class="btn secondary sm" id="np">Crear plan de red HCI ${icon('network')}</button>` : ''}
      <button class="btn secondary sm" id="sz">Abrir en sizing ${icon('inventory')}</button>
      <button class="btn secondary sm" id="pf">Usar en el preflight ${icon('checklist')}</button>
    </div>`;
  $('#xls').onclick = () => download(fileBase() + '.xlsx', xlsx(sheets(sv, evaluate(sv, state.matrix), vs())));
  $('#json').onclick = () => download(fileBase() + '.json', JSON.stringify({ tool: 'fusion-delivery-toolkit', kind: 'site-survey', ...sv }, null, 2), 'application/json');
  $('#np') && ($('#np').onclick = async () => {
    const p = newPlan(state.clientId, `Red HCI — ${sv.answers.client || sv.name}`);
    const d = toNetplan(sv.answers);
    Object.assign(p.machine, d.machine || {}); Object.assign(p.uplink, d.uplink || {});
    for (const k of ['cluster', 'domain', 'version', 'dns', 'ntp', 'proxy', 'registry']) if (d[k]) p[k] = d[k];
    p.nodes = generateNodes(p);
    await store.put('plans', p);
    sessionStorage.setItem('fdt-open-plan', p.id);
    location.hash = '#/netplan';
  });
  $('#sz').onclick = async () => {
    const s = toSizing(sv.answers);
    if (!vs().includes(s.version)) s.version = state.settings.target || vs()[0];
    const key = 'sizing:' + (state.clientId || 'none');
    const prev = (await store.get('settings', key).catch(() => null))?.value || {};
    await store.put('settings', { id: key, value: { ...sizingDefaults(state.matrix, s.version, s.deployment), ...prev, ...s } });
    location.hash = '#/sizing';
  };
  $('#pf').onclick = async () => {
    const s = toSizing(sv.answers);
    Object.assign(state.settings, { deployment: s.deployment, services: s.services, brRole: s.brRole });
    if (vs().includes(s.version)) state.settings.target = s.version;
    state.results.preflight = null;
    await saveSettings(); emit();
    toast('Ajustes aplicados al preflight');
  };
}

function drawTabs(ev) {
  const nf = ev.flags.filter((f) => f.status === 'fail').length, nw = ev.flags.filter((f) => f.status === 'warn').length;
  const badge = (s) => s.fails ? html`<span class="tag sm red">${s.fails}</span>` : s.done === s.total ? html`<span class="tag sm green">${icon('check', 12)}</span>` : html`<span class="tag sm gray">${s.done}/${s.total}</span>`;
  $('#tabs').innerHTML = html`<div class="tabs" role="tablist">
    ${ev.bySection.map((s) => html`<button role="tab" data-t="${s.id}" class="${tab === s.id ? 'active' : ''}" aria-selected="${tab === s.id}">${s.title} ${badge(s)}</button>`)}
    <button role="tab" data-t="alerts" class="${tab === 'alerts' ? 'active' : ''}">Alertas ${nf ? html`<span class="tag sm red">${nf}</span>` : nw ? html`<span class="tag sm yellow">${nw}</span>` : html`<span class="tag sm green">OK</span>`}</button>
    <button role="tab" data-t="mail" class="${tab === 'mail' ? 'active' : ''}">Pendientes ${html`<span class="tag sm gray">${ev.all.length - ev.answered.length}</span>`}</button></div>`;
  $$('#tabs [data-t]').forEach((b) => b.onclick = () => { tab = b.dataset.t; draw(); });
}

function drawBody(ev) {
  const a = sv.answers;
  const body = $('#body');
  if (tab === 'alerts') {
    const order = { fail: 0, warn: 1, info: 2 };
    body.innerHTML = html`${ev.flags.length ? html`<div class="table-wrap"><table class="dt"><thead><tr><th style="width:120px">Estado</th><th>Sección</th><th>Tema</th><th>Detalle</th></tr></thead>
      <tbody>${[...ev.flags].sort((x, y) => order[x.status] - order[y.status]).map((f) => html`<tr><td>${statusEl(f.status)}</td><td>${f.section}</td><td>${f.title}</td><td>${f.detail}</td></tr>`)}</tbody></table></div>` : html`<p>Sin alertas con las respuestas actuales.</p>`}
      ${ev.pendingReq.length ? html`<div class="h-productive-02" style="margin:24px 0 8px">Obligatorias sin responder (${ev.pendingReq.length})</div>
        <div class="table-wrap"><table class="dt compact"><thead><tr><th>Sección</th><th>Pregunta</th><th>Responde</th></tr></thead><tbody>${ev.pendingReq.map((q) => html`<tr><td>${q.section}</td><td>${q.q}</td><td>${AREAS[q.area] || ''}</td></tr>`)}</tbody></table></div>` : ''}
      <p class="helper" style="margin-top:12px">Las reglas avisan de lo que suele bloquear o retrasar una instalación. Lo específico de la versión (VLANs reservadas, NTP de HCI, servicios soportados) sale de la matriz de compatibilidad.</p>`;
    return;
  }
  if (tab === 'mail') {
    const txt = pendingMail(sv, ev);
    body.innerHTML = html`<p class="helper" style="margin-bottom:12px;max-width:90ch">Preguntas sin responder agrupadas por área, listas para enviar por correo. Si prefieres que el cliente responda en el propio fichero, envía el Excel y luego impórtalo con el botón Importar.</p>
      <div class="btn-set" style="margin-bottom:8px"><button class="btn sm" id="cp">Copiar ${icon('copy')}</button></div>
      <div class="cmd"><pre style="max-height:560px;overflow:auto;white-space:pre-wrap">${txt}</pre></div>`;
    $('#cp').onclick = () => copyText(txt);
    return;
  }
  const s = ev.secs.find((x) => x.id === tab);
  shown = ev.secs.map((x) => x.qs.map((q) => q.id).join()).join('|');
  body.innerHTML = html`<div class="tile">
    ${s.id === 'proj' ? html`<div class="form-row"><div class="field" style="flex:1 1 100%"><label for="svName">Nombre del cuestionario</label><input class="input" id="svName" value="${sv.name}"></div></div>` : ''}
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:20px 24px;align-items:start">${s.qs.map((q) => field(q, a, ev.flags))}</div></div>`;

  const sync = (redrawIfNeeded) => {
    save();
    const ev2 = evaluate(sv, state.matrix);
    const sig = ev2.secs.map((x) => x.qs.map((q) => q.id).join()).join('|');
    drawSummary(ev2); drawTabs(ev2);
    if (redrawIfNeeded && sig !== shown) return drawBody(ev2);
    $$('#body [data-flag]').forEach((d) => { d.innerHTML = flagNotes(ev2.flags, d.dataset.flag); });
  };
  body.oninput = (e) => {
    const t = e.target;
    if (t.id === 'svName') { sv.name = t.value; const o = $('#pick option:checked'); if (o) o.textContent = t.value; return save(); }
    if (t.dataset.multi) { sv.answers[t.dataset.multi] = $$(`[data-multi="${t.dataset.multi}"]`).filter((c) => c.checked).map((c) => c.value).join(','); return sync(true); }
    if (!t.dataset.q) return;
    sv.answers[t.dataset.q] = t.value;
    sync(t.tagName === 'SELECT');
  };
  body.onchange = (e) => { if (e.target.dataset.q && e.target.tagName !== 'SELECT') sync(true); };
}
