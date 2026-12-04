import { html, icon, $, $$, copyText, download, esc } from '../ui/dom.js';

const MODES = [
  ['preflight', 'Antes de instalar', 'Clúster, nodos, red, proxy, registry, catálogos, operadores y StorageClasses.', '~1 min'],
  ['full', 'Health check / as-built', 'Todo lo de preflight + pods, PVC/PV, eventos y CRs de Fusion, Scale, Data Foundation, Backup y DR.', '2-5 min'],
  ['logs', 'Diagnóstico', 'Logs de los pods de Fusion y almacenamiento (incluye contenedores anteriores si hubo reinicios) + eventos.', '2-10 min'],
  ['all', 'Completo', 'Todo lo anterior en un solo bundle.', '5-15 min'],
];

export async function render(el) {
  el.innerHTML = html`
    <div class="page-header">
      <div class="breadcrumb">Recoger datos</div>
      <h1 class="h-productive-05">Collector</h1>
      <p>Script de bash que solo usa <code>oc</code>. Se ejecuta donde ya funcione <code>oc login</code>: tu equipo con la VPN del cliente, el bastión, un Citrix/VDI, o lo ejecuta el propio cliente y te envía el .tar.gz.</p>
      <div class="actions">
        <a class="btn" href="collector/collector.sh" download="collector.sh">Descargar collector.sh ${icon('download')}</a>
        <button class="btn secondary" id="copyScript">Copiar el script completo ${icon('copy')}</button>
      </div>
    </div>

    <div class="notification info">${icon('lock')}<div><b>Solo lectura.</b>Únicamente ejecuta <code>oc get</code>, <code>oc logs</code> y <code>oc adm top</code>. No recoge Secrets y elimina tokens, passwords y certificados de la salida. Con <code>--dry-run</code> muestra los comandos sin ejecutar nada (útil para que seguridad del cliente lo apruebe). La opción <code>--node-checks</code> usa <code>oc debug node</code> (crea un pod temporal por nodo) y por eso va desactivada por defecto.</div></div>

    <div class="section">
      <h2>Generar el comando</h2>
      <div class="tile">
        <div class="form-row">
          <div class="field"><label for="cClient">Cliente</label><input class="input" id="cClient" placeholder="ACME" value="cliente"></div>
          <div class="field"><label for="cMode">Modo</label><select class="input" id="cMode">${MODES.map((m) => html`<option value="${m[0]}" ${m[0] === 'all' ? 'selected' : ''}>${m[0]} — ${m[1]}</option>`)}</select></div>
          <div class="field" style="flex:0 1 140px"><label for="cSince">Logs desde</label><select class="input" id="cSince"><option>6h</option><option selected>24h</option><option>48h</option><option>72h</option><option>168h</option></select></div>
        </div>
        <div style="display:flex;gap:24px;margin-top:16px;flex-wrap:wrap">
          <label class="checkbox"><input type="checkbox" id="cNode"> Incluir comprobaciones de nodo (discos, NTP)</label>
          <label class="checkbox"><input type="checkbox" id="cDry"> Dry-run (solo mostrar comandos)</label>
        </div>
        <div class="code-wrap" style="margin-top:16px"><pre class="code" id="cCmd"></pre><button class="btn ghost sm copy" id="cCopy" aria-label="Copiar comando">${icon('copy')}</button></div>
      </div>
    </div>

    <div class="section">
      <h2>Modos</h2>
      <div class="table-wrap"><table class="dt">
        <thead><tr><th>Modo</th><th>Para qué</th><th>Qué recoge</th><th>Duración aprox.</th></tr></thead>
        <tbody>${MODES.map((m) => html`<tr><td class="mono">${m[0]}</td><td>${m[1]}</td><td>${m[2]}</td><td>${m[3]}</td></tr>`)}</tbody>
      </table></div>
    </div>

    <div class="section">
      <h2>Instrucciones para enviar al cliente</h2>
      <p class="muted" style="margin:-8px 0 16px">Cuando el cliente no te da acceso directo: copia este texto en un correo junto con el script.</p>
      <div class="tile"><div class="code-wrap"><pre class="code" id="cMail" style="white-space:pre-wrap"></pre><button class="btn ghost sm copy" id="cMailCopy" aria-label="Copiar instrucciones">${icon('copy')}</button></div></div>
    </div>

    <div class="section">
      <h2>Requisitos</h2>
      <div class="grid cols-3">
        <div class="tile"><div class="tile-title">${icon('terminal', 20)} Herramientas</div><div class="tile-body">bash, <code>oc</code>, tar y gzip. Nada más: funciona en bastiones y VDI donde no se puede instalar software.</div></div>
        <div class="tile"><div class="tile-title">${icon('users', 20)} Permisos</div><div class="tile-body">Recomendado <code>cluster-admin</code> o <code>cluster-reader</code>. Si falta algún permiso, el comando se registra como fallido y el resto continúa.</div></div>
        <div class="tile"><div class="tile-title">${icon('folder', 20)} Resultado</div><div class="tile-body"><code>fusion-bundle-&lt;cliente&gt;-&lt;modo&gt;-&lt;fecha&gt;.tar.gz</code> con un <code>manifest.json</code> (quién, cuándo, contra qué clúster) y <code>commands.log</code>.</div></div>
      </div>
    </div>
  `;

  const upd = () => {
    const client = ($('#cClient').value || 'cliente').replace(/[^\w-]/g, '_');
    const mode = $('#cMode').value;
    let cmd = `chmod +x collector.sh\n./collector.sh --mode ${mode} --client ${client}`;
    if (mode === 'logs' || mode === 'all') cmd += ` --since ${$('#cSince').value}`;
    if ($('#cNode').checked) cmd += ' --node-checks';
    if ($('#cDry').checked) cmd += ' --dry-run';
    $('#cCmd').textContent = cmd;
    $('#cMail').textContent =
`Hola,

Para revisar el estado del clúster de IBM Storage Fusion necesitamos que ejecutéis el script adjunto (collector.sh). Es de solo lectura: solo consulta información con 'oc get', 'oc logs' y 'oc adm top', no modifica nada y no recoge Secrets ni contraseñas.

1. Desde una máquina con 'oc' y sesión iniciada en el clúster (oc login), con un usuario cluster-admin o cluster-reader.
2. Si queréis revisar antes qué comandos ejecuta:
   ./collector.sh --mode ${mode} --dry-run
3. Ejecutadlo:
   ${cmd.split('\n').join('\n   ')}
4. Al terminar generará un fichero fusion-bundle-${client}-${mode}-<fecha>.tar.gz. Enviádnoslo por el canal habitual de intercambio de ficheros.

Gracias.`;
  };
  $$('#cClient,#cMode,#cSince,#cNode,#cDry').forEach((i) => i.addEventListener('input', upd));
  upd();
  $('#cCopy').onclick = () => copyText($('#cCmd').textContent);
  $('#cMailCopy').onclick = () => copyText($('#cMail').textContent);
  $('#copyScript').onclick = async () => copyText(await fetch('collector/collector.sh').then((r) => r.text()));
}
