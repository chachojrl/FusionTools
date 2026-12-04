import { state } from '../state.js';
import { html, icon, fmtTime } from '../ui/dom.js';
import { scoreRing } from '../ui/charts.js';
import { store } from '../core/store.js';

const MODULES = [
  { path: '/survey', icon: 'report', title: 'Cuestionario de sitio', text: 'Contactos, centro de datos, red, seguridad y backup. Excel para el cliente, importación de respuestas y alertas de lo que bloquea la instalación.' },
  { path: '/sizing', icon: 'inventory', title: 'Sizing', text: 'Nodos, discos, vCPU y memoria para una capacidad y unos servicios, con los requisitos de la matriz. Sin bundle; exporta a Excel.' },
  { path: '/netplan', icon: 'network', title: 'Red HCI', text: 'Plan de IPs, DNS directo e inverso, checklist para el equipo de red y script de verificación previo a la instalación. Exporta a Excel.' },
  { path: '/runbook', icon: 'play', title: 'Runbook y air-gapped', text: 'Pasos de instalación con comandos, YAML del operador de Fusion e ImageSetConfiguration de oc-mirror v2 para entornos sin internet.' },
  { path: '/collector', icon: 'terminal', title: 'Collector', text: 'Script de solo lectura (bash + oc) que se ejecuta en el entorno del cliente, con cualquier VPN, bastión o VDI.' },
  { path: '/preflight', icon: 'checklist', title: 'Preflight', text: 'Valida versiones, nodos, CPU/RAM, discos, NTP, red, proxy, registry y catálogos antes de instalar.' },
  { path: '/health', icon: 'heart', title: 'Health check', text: 'Estado de operadores, pods, PVCs, CRs de Fusion, Ceph/Scale, capacidad, backups y eventos.' },
  { path: '/logs', icon: 'logs', title: 'Analizador de logs', text: 'Firmas de problemas conocidos, agrupación de errores, línea de tiempo, picos y correlación. Acepta must-gather.' },
  { path: '/inventory', icon: 'inventory', title: 'Inventario', text: 'Resumen as-built del clúster: topología, nodos, operadores, almacenamiento y servicios de Fusion.' },
  { path: '/asbuilt', icon: 'doc', title: 'Documento as-built', text: 'Documento de entrega en HTML (imprimible a PDF) con inventario, red, servicios de Fusion, estado en la entrega y contactos. Sin bundle, documento de diseño.' },
  { path: '/compare', icon: 'compare', title: 'Comparar bundles', text: 'Diferencias entre dos bundles (antes y después de un cambio): versiones, nodos, operadores, almacenamiento y hallazgos del health check que aparecen o se resuelven.' },
  { path: '/upgrade', icon: 'upgrade', title: 'Preparar actualización', text: 'Ruta y compatibilidad con OpenShift según la matriz, bloqueos del clúster y pasos de la actualización de Fusion con sus comandos.' },
  { path: '/support', icon: 'support', title: 'Paquete para soporte IBM', text: 'Texto del caso con severidad y entorno, hallazgos, comandos de must-gather y bundle limpio de tokens, contraseñas y certificados en un .tar.gz.' },
  { path: '/clients', icon: 'users', title: 'Clientes', text: 'Ficha por cliente (VPN, bastión, contactos) e historial de análisis para comparar en el tiempo.' },
];

export async function render(el) {
  const hist = (await store.all('history').catch(() => [])).sort((a, b) => b.at - a.at).slice(0, 5);
  const clients = Object.fromEntries((await store.all('clients').catch(() => [])).map((c) => [c.id, c]));
  const pf = state.results.preflight, hc = state.results.health;

  el.innerHTML = html`
    <div class="page-header">
      <div class="breadcrumb">IBM Storage Fusion · Delivery</div>
      <h1 class="h-productive-05">Fusion Delivery Toolkit</h1>
      <p>Recoge datos del clúster del cliente con un script de solo lectura y analízalos aquí: preflight, health check, logs e inventario. Todo se procesa en tu navegador; ningún dato del cliente sale de tu equipo.</p>
      <div class="actions">
        <a class="btn" href="#/load">Cargar bundle ${icon('upload')}</a>
        <a class="btn secondary" href="#/collector">Descargar collector ${icon('download')}</a>
        <a class="btn ghost" href="#/logs">Analizar logs o must-gather ${icon('logs')}</a>
      </div>
    </div>

    ${state.model ? html`
      <div class="section">
        <h2>Bundle cargado</h2>
        <div class="grid cols-3">
          <div class="tile"><div class="label-01">Clúster</div>
            <div class="h-productive-03" style="margin-top:8px">${state.model.manifest.client || 'Cliente'}</div>
            <div class="helper" style="margin-top:4px">OCP ${state.model.ocp?.version || 'n/d'} · ${state.model.nodes.length} nodos · Fusion ${state.model.fusion.version || (state.model.fusion.installed ? 'instalado' : 'no instalado')}</div>
            <div class="helper">Recogido: ${fmtTime(Date.parse(state.model.manifest.collected_at))}</div>
          </div>
          ${[['preflight', 'Preflight', pf], ['health', 'Health check', hc]].map(([k, t, r]) => html`
            <a class="tile clickable" href="#/${k}" style="display:flex;gap:16px;align-items:center">
              ${{ __raw: true, s: scoreRing(r?.score) }}
              <div><div class="tile-title">${t}</div>
                <div class="helper">${r ? `${r.counts.fail} fallos · ${r.counts.warn} avisos · ${r.counts.ok} OK` : 'Sin ejecutar'}</div></div>
            </a>`)}
        </div>
      </div>` : ''}

    <div class="section">
      <h2>Cómo se usa</h2>
      <div class="tile">
        <div class="steps">
          <div class="step"><div class="n">Paso 1</div><h4>Conecta como siempre</h4><p>Con la VPN, bastión o Citrix del cliente. El toolkit no depende de cómo llegas.</p></div>
          <div class="step"><div class="n">Paso 2</div><h4>Ejecuta el collector</h4><p><code>./collector.sh --mode all --client ACME</code> (solo lectura).</p></div>
          <div class="step"><div class="n">Paso 3</div><h4>Saca el .tar.gz</h4><p>Por el medio habitual. O pídeselo al cliente si solo comparte pantalla.</p></div>
          <div class="step"><div class="n">Paso 4</div><h4>Analiza aquí</h4><p>Arrastra el bundle: preflight, health, logs e inventario al instante.</p></div>
        </div>
      </div>
    </div>

    <div class="section">
      <h2>Módulos</h2>
      <div class="grid cols-3">
        ${MODULES.map((m) => html`<a class="tile clickable" href="#${m.path}">
          <div class="tile-title">${icon(m.icon, 20)} ${m.title}</div>
          <div class="tile-body">${m.text}</div>
          <div class="tile-foot">${icon('chev', 20)}</div></a>`)}
      </div>
    </div>

    ${hist.length ? html`
      <div class="section">
        <h2>Actividad reciente</h2>
        <div class="table-wrap"><table class="dt">
          <thead><tr><th>Fecha</th><th>Cliente</th><th>Bundle</th><th>OCP</th><th>Fusion</th><th class="num">Preflight</th><th class="num">Health</th><th class="num">Hallazgos logs</th></tr></thead>
          <tbody>${hist.map((h) => html`<tr><td>${fmtTime(h.at)}</td><td>${clients[h.clientId]?.name || '—'}</td><td class="mono">${h.bundle}</td><td>${h.ocp || '—'}</td><td>${h.fusion || '—'}</td>
            <td class="num">${h.preflight?.score ?? '—'}</td><td class="num">${h.health?.score ?? '—'}</td><td class="num">${h.logs?.findings ?? '—'}</td></tr>`)}</tbody>
        </table></div>
      </div>` : ''}
  `;
}
