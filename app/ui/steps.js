// Render de pasos de remediación con botón de copiar.
import { html, icon, copyText } from './dom.js';

export function stepsHtml(steps) {
  if (!steps?.length) return '';
  return html`<div class="rem">
    <div class="rem-head"><b>Cómo arreglarlo</b><button class="btn ghost sm rem-copy-all" type="button">Copiar todos ${icon('copy', 14)}</button></div>
    ${steps.map((s) => html`<div class="rem-step ${s.kind}">
      <div class="rem-title">${s.kind === 'fix'
        ? html`<span class="tag sm red">${icon('warn', 12)} Corrección · modifica el clúster</span>`
        : s.kind === 'write'
          ? html`<span class="tag sm purple">${icon('download', 12)} Recogida · pod temporal y disco local</span>`
          : html`<span class="tag sm blue">${icon('search', 12)} Diagnóstico · solo lectura</span>`} ${s.title}</div>
      ${s.note ? html`<div class="rem-note">${s.note}</div>` : ''}
      ${s.cmds.map((c) => html`<div class="cmd"><pre>${c}</pre><button class="cmd-copy" type="button" title="Copiar" aria-label="Copiar comando">${icon('copy', 14)}</button></div>`)}
    </div>`)}
  </div>`;
}

/** Delegación de eventos para los botones de copiar dentro de root. */
export function bindSteps(root) {
  if (root.__stepsBound) return;
  root.__stepsBound = true;
  root.addEventListener('click', (e) => {
    const one = e.target.closest('.cmd-copy');
    if (one) { copyText(one.parentElement.querySelector('pre').textContent); return; }
    const all = e.target.closest('.rem-copy-all');
    if (all) {
      const box = all.closest('.rem');
      const txt = [...box.querySelectorAll('.rem-step')].map((st) => {
        const fixStep = st.classList.contains('fix');
        const title = st.querySelector('.rem-title').textContent.trim().replace(/\s+/g, ' ');
        const cmds = [...st.querySelectorAll('pre')].map((p) => p.textContent);
        return `# ${title}\n` + (fixStep ? cmds.map((c) => c.split('\n').map((l) => '# ' + l).join('\n')) : cmds).join('\n');
      }).join('\n\n');
      copyText(txt + '\n');
    }
  });
}
