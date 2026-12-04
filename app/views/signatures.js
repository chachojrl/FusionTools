// Biblioteca de firmas: las del repo + propias (IndexedDB). Probar, activar/desactivar, importar/exportar.
import { state, allSignatures } from '../state.js';
import { html, icon, $, $$, sevTag, toast, download, modal, esc, SEVERITY } from '../ui/dom.js';
import { store } from '../core/store.js';

let q = '';

export async function render(el) {
  const lib = state.library;
  const total = lib.reduce((a, l) => a + l.signatures.length, 0);
  el.innerHTML = html`
    <div class="page-header">
      <div class="breadcrumb">Gestionar</div>
      <h1 class="h-productive-05">Firmas de logs</h1>
      <p>Cada firma describe un problema conocido: un patrón (expresión regular), su severidad, las causas probables y qué hacer. Las del repositorio las comparte todo el equipo; las propias viven en tu navegador hasta que las exportes y las añadas al repo.</p>
      <div class="actions">
        <button class="btn" id="new">Nueva firma ${icon('add')}</button>
        <button class="btn secondary" id="exp">Exportar propias (JSON) ${icon('download')}</button>
        <button class="btn ghost" id="imp">${icon('upload')} Importar JSON</button>
        <input type="file" id="impIn" accept=".json" hidden>
      </div>
    </div>

    <div class="grid cols-3">
      <div class="stat"><div class="label-01">Firmas del repositorio</div><div class="value">${total}</div><div class="sub">${lib.length} ficheros en signatures/</div></div>
      <div class="stat"><div class="label-01">Firmas propias</div><div class="value">${state.custom.length}</div><div class="sub">guardadas en este navegador</div></div>
      <div class="stat"><div class="label-01">Activas</div><div class="value">${allSignatures().length}</div><div class="sub">${state.disabledSignatures.size} desactivadas</div></div>
    </div>

    <div class="section">
      <h2>Probar un patrón</h2>
      <div class="tile">
        <div class="form-row">
          <div class="field" style="flex:1 1 300px"><label for="tPat">Expresión regular</label><input class="input mono" id="tPat" placeholder="lost quorum|expel"></div>
          <div class="field" style="flex:2 1 400px"><label for="tTxt">Línea de log de prueba</label><input class="input mono" id="tTxt" placeholder="Pega aquí una línea de log"></div>
        </div>
        <div class="helper" id="tRes" style="margin-top:8px">Pega una línea para ver qué firmas coinciden.</div>
      </div>
    </div>

    <div class="section">
      <div class="table-toolbar" style="margin-bottom:1px">
        <div class="title"><h3>Biblioteca</h3><p>Desactiva una firma si genera falsos positivos en tus clientes.</p></div>
        <div style="display:flex;align-items:center;padding:0 16px;flex:0 1 360px"><div class="search">${icon('search')}<input id="fq" placeholder="Filtrar por id, título o componente" value="${q}" aria-label="Filtrar firmas"></div></div>
      </div>
      <div id="tbl"></div>
    </div>`;

  const draw = () => {
    const rows = [
      ...state.custom.map((s) => ({ ...s, library: 'Propias', custom: true })),
      ...lib.flatMap((l) => l.signatures.map((s) => ({ ...s, library: l.name }))),
    ].filter((s) => !q || `${s.id} ${s.title} ${s.component} ${s.library}`.toLowerCase().includes(q.toLowerCase()));
    $('#tbl').innerHTML = html`<div class="table-wrap"><table class="dt compact">
      <thead><tr><th>Activa</th><th>ID</th><th>Severidad</th><th>Problema</th><th>Componente</th><th>Origen</th><th></th></tr></thead>
      <tbody>${rows.map((s) => html`<tr>
        <td><label class="checkbox"><input type="checkbox" data-toggle="${s.id}" ${state.disabledSignatures.has(s.id) ? '' : 'checked'} aria-label="Activar ${s.id}"></label></td>
        <td class="mono">${s.id}</td><td>${sevTag(s.severity)}</td>
        <td>${s.title}${s.scope === 'validate' ? html` <span class="tag sm">por validar</span>` : ''}<div class="helper mono" style="word-break:break-all">${s.pattern}</div></td>
        <td>${s.component}</td><td>${s.custom ? html`<span class="tag sm purple">Propia</span>` : s.library}</td>
        <td style="white-space:nowrap">${s.custom ? html`<button class="btn ghost sm" data-edit="${s.id}" aria-label="Editar">${icon('edit')}</button><button class="btn ghost sm" data-del="${s.id}" aria-label="Eliminar">${icon('trash')}</button>` : html`<button class="btn ghost sm" data-copy="${s.id}" title="Crear una copia propia para modificarla">${icon('copy')}</button>`}</td>
      </tr>`)}</tbody></table></div>`;
    $$('[data-toggle]').forEach((c) => c.onchange = async () => {
      if (c.checked) state.disabledSignatures.delete(c.dataset.toggle); else state.disabledSignatures.add(c.dataset.toggle);
      await store.put('settings', { id: 'disabledSignatures', value: [...state.disabledSignatures] });
    });
    $$('[data-edit]').forEach((b) => b.onclick = () => editSig(state.custom.find((s) => s.id === b.dataset.edit), el));
    $$('[data-copy]').forEach((b) => b.onclick = () => { const s = lib.flatMap((l) => l.signatures).find((x) => x.id === b.dataset.copy); editSig({ ...s, _copy: true }, el); });
    $$('[data-del]').forEach((b) => b.onclick = async () => {
      if (!await modal({ title: 'Eliminar firma', body: `<p>¿Eliminar la firma ${esc(b.dataset.del)}?</p>`, primary: 'Eliminar', danger: true })) return;
      await store.del('signatures', b.dataset.del); state.custom = await store.all('signatures'); render(el);
    });
  };
  draw();
  $('#fq').oninput = (e) => { q = e.target.value; draw(); };

  const test = () => {
    const txt = $('#tTxt').value, pat = $('#tPat').value;
    if (!txt) { $('#tRes').textContent = 'Pega una línea para ver qué firmas coinciden.'; return; }
    let out = '';
    if (pat) { try { out += new RegExp(pat, 'i').test(txt) ? '✓ Tu patrón coincide. ' : '✕ Tu patrón no coincide. '; } catch (e) { out += 'Patrón no válido: ' + e.message + '. '; } }
    const hits = allSignatures().filter((s) => { try { return new RegExp(s.pattern, s.flags || 'i').test(txt); } catch { return false; } });
    $('#tRes').innerHTML = esc(out) + (hits.length ? `Firmas que coinciden: ${hits.map((h) => `<b>${esc(h.id)}</b> (${esc(h.title)})`).join(', ')}` : 'Ninguna firma de la biblioteca coincide.');
  };
  $('#tPat').oninput = test; $('#tTxt').oninput = test;

  $('#new').onclick = () => editSig(null, el);
  $('#exp').onclick = () => {
    if (!state.custom.length) { toast('No hay firmas propias para exportar', 'info'); return; }
    const out = { name: 'Firmas propias', description: 'Exportadas desde Fusion Delivery Toolkit', signatures: state.custom.map(({ created, ...s }) => s) };
    download(`firmas-propias-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(out, null, 2), 'application/json');
  };
  $('#imp').onclick = () => $('#impIn').click();
  $('#impIn').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      const sigs = Array.isArray(j) ? j : j.signatures;
      let n = 0;
      for (const s of sigs || []) { if (!s.id || !s.pattern) continue; new RegExp(s.pattern, 'i'); await store.put('signatures', { ...s, created: Date.now() }); n++; }
      state.custom = await store.all('signatures');
      toast(`${n} firmas importadas`); render(el);
    } catch (err) { toast('JSON no válido: ' + err.message, 'error'); }
  };
}

async function editSig(s, el) {
  const isNew = !s || s._copy;
  const dlg = await modal({
    title: s && !s._copy ? `Editar ${s.id}` : 'Nueva firma',
    body: `
      <div class="form-row">
        <div class="field"><label for="eId">ID</label><input class="input" id="eId" value="${esc(s ? (s._copy ? s.id + '-MOD' : s.id) : 'CUSTOM-' + String(Date.now()).slice(-6))}" ${s && !s._copy ? 'readonly' : ''}></div>
        <div class="field"><label for="eSev">Severidad</label><select class="input" id="eSev">${Object.entries(SEVERITY).map(([k, v]) => `<option value="${k}" ${k === (s?.severity || 'medium') ? 'selected' : ''}>${v.label}</option>`).join('')}</select></div>
        <div class="field"><label for="eComp">Componente</label><input class="input" id="eComp" value="${esc(s?.component || '')}"></div>
      </div>
      <div class="field"><label for="eTitle">Título</label><input class="input" id="eTitle" value="${esc(s?.title || '')}"></div>
      <div class="field"><label for="ePat">Patrón (expresión regular). Grupos con nombre (?&lt;nombre&gt;...) se extraen en el informe.</label><textarea class="input mono" id="ePat" rows="3">${esc(s?.pattern || '')}</textarea></div>
      <label class="checkbox"><input type="checkbox" id="eAny" ${s?.any_level ? 'checked' : ''}> Evaluar en todas las líneas (no solo avisos y errores)</label>
      <div class="field"><label for="eCause">Causas probables (una por línea)</label><textarea class="input" id="eCause" rows="3">${esc((s?.cause || []).join('\n'))}</textarea></div>
      <div class="field"><label for="eFix">Qué hacer</label><textarea class="input" id="eFix" rows="3">${esc(s?.fix || '')}</textarea></div>
      <div class="field"><label for="eRefs">Referencias (technotes, documentación; una por línea)</label><textarea class="input" id="eRefs" rows="2">${esc((s?.refs || []).join('\n'))}</textarea></div>`,
  });
  if (!dlg) return;
  const v = (id) => dlg.querySelector(id).value.trim();
  try { new RegExp(v('#ePat'), 'i'); } catch (e) { toast('Patrón no válido: ' + e.message, 'error'); return; }
  if (!v('#eId') || !v('#ePat')) { toast('ID y patrón son obligatorios', 'error'); return; }
  const lines = (x) => x.split('\n').map((y) => y.trim()).filter(Boolean);
  const obj = { id: v('#eId'), severity: v('#eSev'), component: v('#eComp') || 'general', title: v('#eTitle') || v('#eId'), pattern: v('#ePat'), any_level: dlg.querySelector('#eAny').checked, cause: lines(v('#eCause')), fix: v('#eFix'), refs: lines(v('#eRefs')), created: s?.created || Date.now() };
  if (!obj.any_level) delete obj.any_level;
  await store.put('signatures', obj);
  state.custom = await store.all('signatures');
  toast(isNew ? 'Firma creada' : 'Firma actualizada');
  render(el);
}
