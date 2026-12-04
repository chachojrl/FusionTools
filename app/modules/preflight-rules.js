// Reglas de PREFLIGHT: validaciones antes de instalar o actualizar IBM Storage Fusion (SDS y HCI).
// Los requisitos salen de data/compat-matrix.json. null en la matriz = "no documentado" → la regla
// lo dice explícitamente en lugar de inventar un valor.
import { ok, fail, warn, info, skip, minor } from '../core/rules.js';
import { spec, mapPlatform, requirement, upgradeCheck, SERVICE_LABELS } from '../core/matrix.js';

const workers = (m) => m.nodes.filter((n) => n.isWorker && !n.isMaster);
const storageNodes = (m) => {
  const labelled = m.nodes.filter((n) => n.storageLabels.length && n.isWorker);
  return labelled.length ? labelled : workers(m);
};
const S = (ctx) => spec(ctx.matrix, ctx.target, ctx.deployment);
const unverified = (ctx) => (ctx.matrix?.verified ? '' : ' (matriz sin verificar)');
const svcName = (k) => SERVICE_LABELS[k] || k;
const isHci = (ctx) => ctx.deployment === 'hci';

export const preflightRules = [
  // ---------------- Versión y soporte ----------------
  {
    id: 'PF-VER-001', category: 'Versión y soporte', title: 'Versión de Fusion objetivo en la matriz',
    run(m, ctx) {
      const sp = S(ctx);
      if (!sp.exists) return fail(`La matriz no tiene datos de Fusion ${ctx.target} para ${ctx.deployment.toUpperCase()}.`, { fix: 'Elige otra versión o completa data/compat-matrix.json.' });
      const d = [];
      if (sp.components?.scale) d.push(`Storage Scale: ${sp.components.scale}`);
      if (sp.components?.odf) d.push(`Data Foundation: ${sp.components.odf}`);
      if (sp.notes) d.push(`Notas: ${sp.notes}`);
      if (sp.doc) d.push(`Documentación: ${sp.doc}`);
      return info(`Fusion ${ctx.target} ${ctx.deployment.toUpperCase()}${unverified(ctx)}.`, { detail: d });
    },
  },
  {
    id: 'PF-OCP-001', category: 'Versión y soporte', title: 'Versión de OpenShift soportada',
    run(m, ctx) {
      if (!m.ocp) return skip();
      const sp = S(ctx);
      if (!sp.exists || !sp.ocp) return skip(`La matriz no documenta las versiones de OCP para Fusion ${ctx.target} ${ctx.deployment.toUpperCase()}.`);
      const v = minor(m.ocp.version);
      if (!sp.ocp.includes(v)) return fail(`OCP ${m.ocp.version} no está soportado por Fusion ${ctx.target} (${sp.ocp.join(', ')})${unverified(ctx)}.`, { fix: 'Actualizar OpenShift a una versión soportada o elegir otra versión de Fusion.' });
      if (sp.ocpStrict && !sp.ocpStrict.includes(v)) return warn(`OCP ${m.ocp.version} aparece en la matriz de soporte pero no en "System requirements" (${sp.ocpStrict.join(', ')}).`, { detail: sp.notes ? [sp.notes] : [], fix: 'Discrepancia en la documentación de IBM: confirmar con soporte o usar una versión de OCP que aparezca en ambas.' });
      return ok(`OCP ${m.ocp.version} soportado por Fusion ${ctx.target} (${sp.ocp.join(', ')})${unverified(ctx)}.`);
    },
  },
  {
    id: 'PF-OCP-002', category: 'Versión y soporte', title: 'ClusterVersion estable (sin upgrade en curso ni errores)',
    run(m) {
      if (!m.ocp) return skip();
      if (m.ocp.failing) return fail('El ClusterVersion reporta Failing=True.', { detail: [m.ocp.progressingMsg], fix: 'Resolver el estado del clúster antes de instalar.' });
      if (m.ocp.progressing) return warn('Hay una actualización de OpenShift en curso.', { detail: [m.ocp.progressingMsg], fix: 'Esperar a que termine el upgrade de OCP antes de instalar Fusion.' });
      return ok(`OCP ${m.ocp.version} disponible y estable (canal ${m.ocp.channel || 'n/d'}).`);
    },
  },
  {
    id: 'PF-UPG-001', category: 'Versión y soporte', title: 'Ruta de actualización desde la versión instalada',
    run(m, ctx) {
      if (!m.collected.operators) return skip();
      if (!m.fusion.installed || !m.fusion.version) return info('Fusion no está instalado: instalación nueva, no aplica ruta de upgrade.');
      const sp = S(ctx);
      const r = upgradeCheck(sp, m.fusion.version, ctx.target);
      if (r.status === 'same') return info(`Fusion ${m.fusion.version} ya está en la versión ${ctx.target}.`);
      if (r.status === 'downgrade') return fail(`La versión instalada (${m.fusion.version}) es posterior a la objetivo (${ctx.target}).`);
      if (r.status === 'unknown') return skip(`La matriz no documenta desde qué versiones se actualiza a ${ctx.target}.`);
      return r.status === 'ok'
        ? ok(`Upgrade directo soportado: ${m.fusion.version} → ${ctx.target} (desde ${r.allowed.join(', ')}).`, { detail: sp.notes ? [sp.notes] : [] })
        : fail(`No hay upgrade directo de ${m.fusion.version} a ${ctx.target} (solo desde ${r.allowed.join(', ')}).`, { detail: sp.notes ? [sp.notes] : [], fix: 'Planificar versiones intermedias según la ruta de upgrade de la documentación.' });
    },
  },
  {
    id: 'PF-PLAT-001', category: 'Versión y soporte', title: 'Plataforma soportada',
    run(m, ctx) {
      if (isHci(ctx)) return info('HCI: la plataforma es el propio appliance.');
      if (!m.infra) return skip();
      const sp = S(ctx);
      const p = mapPlatform(m.infra.platform, m);
      if (!sp.platforms) return skip(`Plataforma ${p}: la matriz no documenta plataformas para Fusion ${ctx.target}.`);
      const note = m.infra.platform === 'None' ? ' (OpenShift con platform "None": se asume bare metal / UPI)' : '';
      return sp.platforms.includes(p) ? ok(`${p} soportada${note}.`) : fail(`${p} no aparece entre las plataformas soportadas: ${sp.platforms.join(', ')}.`);
    },
  },
  {
    id: 'PF-SVC-001', category: 'Versión y soporte', title: 'Servicios seleccionados disponibles en esta versión y plataforma',
    run(m, ctx) {
      const sp = S(ctx);
      if (!sp.exists) return skip();
      if (!ctx.services.length) return info('No hay servicios seleccionados.');
      const problems = [], notes = [];
      for (const s of ctx.services) {
        if (isHci(ctx) && sp.servicesSupported && !sp.servicesSupported.includes(s)) problems.push(`${svcName(s)}: no soportado en HCI ${ctx.target}`);
        if (!isHci(ctx) && sp.minimums?.services && !sp.minimums.services[s]) problems.push(`${svcName(s)}: no existe en Fusion ${ctx.target}`);
        if (!isHci(ctx) && sp.platformServices && m.infra) {
          const p = mapPlatform(m.infra.platform, m);
          const list = sp.platformServices[p];
          if (list && s !== 'dr' && !list.includes(s)) problems.push(`${svcName(s)}: no disponible en ${p}`);
          if (!list) notes.push(`Sin tabla de servicios para la plataforma ${p}`);
        }
      }
      return problems.length ? fail(`${problems.length} servicio(s) no disponibles.`, { detail: [...problems, ...notes] }) : ok(`Servicios disponibles: ${ctx.services.map(svcName).join(', ')}.`, { detail: notes });
    },
  },

  // ---------------- OpenShift ----------------
  {
    id: 'PF-CO-001', category: 'OpenShift', title: 'Todos los ClusterOperators disponibles y sin degradar',
    run(m) {
      if (!m.clusterOperators.length) return skip();
      const bad = m.clusterOperators.filter((c) => !c.available || c.degraded);
      return bad.length
        ? fail(`${bad.length} ClusterOperator(s) con problemas.`, { detail: bad.map((c) => `${c.name}: ${!c.available ? 'NO disponible' : 'Degraded'} — ${c.message}`), fix: 'Corregir los ClusterOperators degradados (oc get co) antes de instalar.' })
        : ok(`${m.clusterOperators.length} ClusterOperators disponibles.`);
    },
  },
  {
    id: 'PF-MCP-001', category: 'OpenShift', title: 'MachineConfigPools actualizados y sin degradar',
    run(m) {
      if (!m.mcps.length) return skip();
      const bad = m.mcps.filter((p) => p.degraded || p.updating);
      return bad.length
        ? fail(`${bad.length} MachineConfigPool(s) degradado(s) o actualizándose.`, { detail: bad.map((p) => `${p.name}: ${p.degraded ? 'Degraded' : 'Updating'} (${p.ready}/${p.machineCount} listos)`), fix: 'Esperar o corregir los MCP; Fusion aplica MachineConfigs y requiere MCPs estables.' })
        : ok(`${m.mcps.length} MCPs estables.`);
    },
  },

  // ---------------- Nodos y capacidad ----------------
  {
    id: 'PF-NODE-001', category: 'Nodos y capacidad', title: 'Número de nodos',
    run(m, ctx) {
      if (!m.collected.nodes) return skip();
      const sp = S(ctx);
      const w = workers(m), cp = m.nodes.filter((n) => n.isMaster);
      if (isHci(ctx)) {
        const min = sp.hardware?.min_nodes;
        if (min == null) return info(`${m.nodes.length} nodos. La matriz no documenta el mínimo para HCI ${ctx.target}.`);
        return m.nodes.length >= min ? ok(`${m.nodes.length} nodos (mínimo HCI ${min}).`) : fail(`${m.nodes.length} nodos; HCI ${ctx.target} requiere al menos ${min}.`);
      }
      const min = sp.minimums?.workers;
      if (min != null) return w.length >= min ? ok(`${w.length} workers (mínimo ${min}).`) : fail(`${w.length} workers; mínimo ${min}.`);
      // La documentación no fija mínimo: referencia 3 control + 3 compute
      if (w.length === 0 && m.nodes.length >= 3) return warn(`Clúster compacto (${m.nodes.length} nodos control+worker).`, { fix: 'La documentación toma como referencia 3 control + 3 compute: confirmar que el sizing cubre los servicios.' });
      return w.length >= 3 && cp.length >= 3
        ? ok(`${cp.length} control + ${w.length} compute (la documentación no fija mínimo; referencia 3 + 3).`)
        : warn(`${cp.length} control + ${w.length} compute, por debajo de la referencia 3 + 3.`, { fix: 'No hay mínimo oficial documentado, pero conviene validar el sizing con el cálculo de capacidad.' });
    },
  },
  {
    id: 'PF-NODE-002', category: 'Nodos y capacidad', title: 'Todos los nodos Ready y planificables',
    run(m) {
      if (!m.collected.nodes) return skip();
      const bad = m.nodes.filter((n) => !n.ready || n.unschedulable);
      return bad.length ? fail(`${bad.length} nodo(s) no Ready o cordoned.`, { detail: bad.map((n) => `${n.name}: ${!n.ready ? 'NotReady' : 'SchedulingDisabled'}`), fix: 'Revisar los nodos (oc describe node) y hacer uncordon si procede.' }) : ok(`${m.nodes.length} nodos Ready.`);
    },
  },
  {
    id: 'PF-NODE-003', category: 'Nodos y capacidad', title: 'Sin presión de memoria, disco o PIDs',
    run(m) {
      if (!m.collected.nodes) return skip();
      const bad = m.nodes.filter((n) => n.pressure.length);
      return bad.length ? fail(`${bad.length} nodo(s) con presión de recursos.`, { detail: bad.map((n) => `${n.name}: ${n.pressure.join(', ')}`) }) : ok('Ningún nodo con presión de recursos.');
    },
  },
  {
    id: 'PF-CAP-001', category: 'Nodos y capacidad', title: 'Capacidad del clúster para Fusion y los servicios seleccionados',
    run(m, ctx) {
      if (!m.collected.nodes) return skip();
      if (isHci(ctx)) return info('HCI: el dimensionamiento lo define el appliance (modelos y número de nodos).');
      const sp = S(ctx);
      if (!sp.minimums) return skip(`La matriz no documenta requisitos de recursos para Fusion ${ctx.target}.`);
      const power = m.nodes.some((n) => /ppc64/.test(n.arch));
      const req = requirement(sp, { services: ctx.services, brRole: ctx.brRole, osdCount: ctx.osdCount, power, nodes: m.nodes });
      const w = workers(m).filter((n) => n.ready);
      const alloc = { cpu: w.reduce((a, n) => a + n.allocCpu, 0), mem: w.reduce((a, n) => a + n.allocMemGi, 0) };
      const hasTop = w.some((n) => n.top);
      const free = {
        cpu: w.reduce((a, n) => a + n.allocCpu * (1 - (n.top?.cpuPct || 0) / 100), 0),
        mem: w.reduce((a, n) => a + n.allocMemGi * (1 - (n.top?.memPct || 0) / 100), 0),
      };
      const rows = req.rows.map((r) => [r.item, r.cpu ?? 'no documentado', r.mem ?? 'no documentado', r.note]);
      rows.push(['TOTAL requerido (requests)', req.cpu, req.mem, req.missing.length ? 'faltan datos de: ' + req.missing.join(', ') : '']);
      rows.push([`Disponible en ${w.length} workers Ready${hasTop ? ' (allocatable − uso actual)' : ' (allocatable)'}`, free.cpu.toFixed(1), free.mem.toFixed(1), `allocatable total ${alloc.cpu.toFixed(1)} vCPU / ${alloc.mem.toFixed(0)} GiB`]);
      const table = { head: ['Componente', 'vCPU', 'Memoria (GiB)', 'Detalle'], rows };
      const detail = req.missing.length ? [`No documentado en la matriz (no incluido en el total): ${req.missing.join(', ')}`] : [];
      const short = [];
      if (req.cpu > free.cpu) short.push(`${(req.cpu - free.cpu).toFixed(1)} vCPU`);
      if (req.mem > free.mem) short.push(`${(req.mem - free.mem).toFixed(0)} GiB`);
      if (short.length) return fail(`Faltan aprox. ${short.join(' y ')} para ${req.cpu} vCPU / ${req.mem} GiB requeridos.`, { table, detail, fix: 'Añadir nodos o capacidad, o reducir servicios. Son requests mínimos: los límites y la carga de las aplicaciones van aparte.' });
      if (req.cpu > free.cpu * 0.8 || req.mem > free.mem * 0.8) return warn(`Requeridos ${req.cpu} vCPU / ${req.mem} GiB: más del 80 % de lo disponible.`, { table, detail, fix: 'Margen escaso: considerar los límites (limits) y el crecimiento.' });
      return ok(`Requeridos ${req.cpu} vCPU / ${req.mem} GiB; disponibles ${free.cpu.toFixed(1)} vCPU / ${free.mem.toFixed(0)} GiB.`, { table, detail });
    },
  },
  {
    id: 'PF-NODE-004', category: 'Nodos y capacidad', title: 'Nodos de almacenamiento (Data Foundation / GDP)',
    run(m, ctx) {
      if (!m.collected.nodes) return skip();
      const sp = S(ctx);
      const svc = ctx.services.filter((s) => ['df', 'gdp'].includes(s));
      if (!svc.length) return info('No se ha seleccionado Data Foundation ni Global Data Platform.');
      const sn = storageNodes(m);
      const res = [];
      let bad = false;
      for (const s of svc) {
        const d = sp.minimums?.services?.[s] || {};
        if (d.min_storage_nodes != null) { const okn = sn.length >= d.min_storage_nodes; bad ||= !okn; res.push(`${svcName(s)}: ${sn.length} nodos de almacenamiento (mínimo ${d.min_storage_nodes}) ${okn ? '✓' : '✕'}`); }
        else res.push(`${svcName(s)}: mínimo de nodos de almacenamiento no documentado`);
        if (d.cpu_per_storage_node != null) {
          const low = sn.filter((n) => n.cpu < d.cpu_per_storage_node || n.memGi < d.mem_gi_per_storage_node * 0.95);
          if (low.length) { bad = true; res.push(`${svcName(s)}: ${low.length} nodos por debajo de ${d.cpu_per_storage_node} vCPU / ${d.mem_gi_per_storage_node} GiB`); }
        }
      }
      const zones = [...new Set(sn.map((n) => n.zone).filter(Boolean))];
      if (svc.includes('df')) res.push(zones.length >= 3 ? `Repartidos en ${zones.length} zonas (${zones.join(', ')})` : `Zonas de los nodos de almacenamiento: ${zones.length ? zones.join(', ') : 'sin etiqueta de zona'}`);
      const table = { head: ['Nodo', 'vCPU', 'Memoria (GiB)', 'Zona', 'Etiquetas'], rows: sn.map((n) => [n.name, n.cpu, n.memGi.toFixed(0), n.zone || '—', n.storageLabels.join(', ') || '—']) };
      return bad ? fail('Los nodos de almacenamiento no cumplen los mínimos.', { detail: res, table }) : ok(`${sn.length} nodos de almacenamiento.`, { detail: res, table });
    },
  },
  {
    id: 'PF-GPU-001', category: 'Nodos y capacidad', title: 'Nodos GPU para Content Aware Storage',
    run(m, ctx) {
      if (!ctx.services.includes('cas')) return info('Content Aware Storage no seleccionado.');
      if (!m.collected.nodes) return skip();
      const sp = S(ctx);
      const note = sp.minimums?.services?.cas?.note;
      const gpuNodes = m.nodes.filter((n) => n.gpus > 0 || n.gpuLabel);
      const nonGpu = workers(m).filter((n) => !(n.gpus > 0 || n.gpuLabel));
      const detail = [...gpuNodes.map((n) => `${n.name}: ${n.gpus || '?'} GPU ${n.gpuLabel}`), ...(note ? [`Requisito: ${note}`] : [])];
      if (!gpuNodes.length) return fail('No se detectan nodos con GPU (nvidia.com/gpu).', { detail, fix: 'Content Aware Storage necesita al menos un worker con GPU y el NVIDIA GPU Operator instalado.' });
      if (nonGpu.length < 2) return warn(`${gpuNodes.length} nodo(s) GPU, pero solo ${nonGpu.length} worker(s) sin GPU.`, { detail });
      return ok(`${gpuNodes.length} nodo(s) con GPU y ${nonGpu.length} workers sin GPU.`, { detail });
    },
  },
  {
    id: 'PF-NODE-007', category: 'Nodos y capacidad', title: 'Arquitectura y kernel homogéneos',
    run(m) {
      if (!m.collected.nodes) return skip();
      const archs = [...new Set(m.nodes.map((n) => n.arch))];
      const kernels = [...new Set(m.nodes.map((n) => n.kernel))];
      if (archs.length > 1) return warn(`Arquitecturas mezcladas: ${archs.join(', ')}`);
      return kernels.length > 1 ? warn(`${kernels.length} versiones de kernel distintas (¿MCP a medio actualizar?).`, { detail: kernels }) : ok(`${archs[0]} · kernel ${kernels[0]}`);
    },
  },
  {
    id: 'PF-DISK-001', category: 'Nodos y capacidad', title: 'Discos locales libres en los nodos de almacenamiento',
    run(m, ctx) {
      if (!ctx.services.some((s) => ['df', 'gdp'].includes(s))) return info('No se ha seleccionado Data Foundation ni Global Data Platform.');
      if (!m.collected.nodeChecks) return skip('Ejecuta el collector con --node-checks para revisar los discos.');
      const sp = S(ctx);
      const sn = storageNodes(m).filter((n) => n.disks);
      const rows = sn.map((n) => { const f = n.disks.filter((d) => d.free); return [n.name, f.length, f.map((d) => `${d.name} (${d.sizeGB} GB${d.rota ? ', HDD' : ''})`).join(', ') || '—']; });
      const table = { head: ['Nodo', 'Discos libres', 'Detalle'], rows };
      const totalFree = rows.reduce((a, r) => a + r[1], 0);
      const needs = ctx.services.some((s) => sp.minimums?.services?.[s]?.needs_free_disks === true);
      const bad = rows.filter((r) => r[1] === 0);
      const osdNote = `${totalFree} discos libres en total (posibles OSD de Data Foundation; el cálculo de capacidad usa OSD = ${ctx.osdCount}).`;
      if (bad.length && needs) return fail(`${bad.length} nodo(s) sin discos libres.`, { table, detail: [osdNote], fix: 'Añadir o limpiar discos (sin particiones ni sistema de ficheros).' });
      if (bad.length) return warn(`${bad.length} nodo(s) sin discos libres. La matriz no documenta si son obligatorios para esta versión; en modo interno de DF y en GDP local suelen serlo.`, { table, detail: [osdNote] });
      return ok(`Todos los nodos de almacenamiento tienen discos libres. ${osdNote}`, { table });
    },
  },

  // ---------------- Red ----------------
  {
    id: 'PF-NTP-001', category: 'Red', title: 'Sincronización horaria (NTP / chrony)',
    run(m, ctx) {
      const sp = S(ctx);
      const hciNote = isHci(ctx) && sp.network?.ntp_servers_note ? [`HCI: ${sp.network.ntp_servers_note}`] : [];
      if (!m.collected.nodeChecks) return hciNote.length ? info('Sin datos de chrony (usa --node-checks).', { detail: hciNote }) : skip('Ejecuta el collector con --node-checks para validar NTP.');
      const doc = sp.general?.max_clock_offset_seconds;
      const max = doc ?? 0.5;
      const ns = m.nodes.filter((n) => n.chrony);
      const bad = ns.filter((n) => !n.chrony.synced || Math.abs(n.chrony.offset) > max);
      const lbl = doc != null ? `${max}s` : `${max}s (valor recomendado, no oficial)`;
      return bad.length
        ? fail(`${bad.length} nodo(s) sin sincronizar o con desfase > ${lbl}.`, { detail: [...bad.map((n) => `${n.name}: ${n.chrony.leap}, offset ${n.chrony.offset}s`), ...hciNote], fix: 'Configurar chrony con los servidores NTP del cliente. El desfase horario rompe certificados, quorum y backups a S3.' })
        : ok(`${ns.length} nodos sincronizados (umbral ${lbl}).`, { detail: hciNote });
    },
  },
  {
    id: 'PF-NET-001', category: 'Red', title: 'Tipo de red y MTU del clúster',
    run(m, ctx) {
      if (!m.network) return skip();
      const doc = S(ctx).general?.recommended_mtu_min;
      const minMtu = doc ?? 1400;
      const s = `${m.network.type}, MTU ${m.network.mtu ?? 'n/d'}, clusterNetwork ${m.network.clusterNetwork.join(', ')}`;
      if (m.network.mtu && m.network.mtu < minMtu) return warn(s, { fix: `MTU por debajo de ${minMtu}${doc == null ? ' (valor recomendado, no oficial)' : ''}: revisar la red física y el overlay.` });
      if (m.network.type && m.network.type !== 'OVNKubernetes') return warn(s, { fix: 'OpenShiftSDN está obsoleto: confirmar soporte o migrar a OVN-Kubernetes.' });
      return ok(s);
    },
  },
  {
    id: 'PF-PROXY-001', category: 'Red', title: 'Proxy del clúster',
    run(m) {
      if (!m.proxy) return skip();
      if (!m.proxy.enabled) return ok('Sin proxy configurado.');
      const np = m.proxy.noProxy;
      const missing = ['.svc', '.cluster.local'].filter((x) => !np.includes(x));
      return missing.length
        ? warn(`Proxy activo. noProxy no incluye: ${missing.join(', ')}`, { detail: [`httpsProxy: ${m.proxy.https}`, `noProxy: ${np}`], fix: 'Asegurar que noProxy incluye las redes internas y los endpoints internos de almacenamiento y S3.' })
        : info('Proxy activo: verificar que permite icr.io, cp.icr.io, registry.redhat.io, quay.io y los endpoints S3 de backup.', { detail: [`httpsProxy: ${m.proxy.https}`, `noProxy: ${np}`] });
    },
  },
  {
    id: 'PF-HCI-NET', category: 'Red', title: 'Requisitos de red HCI (checklist del sitio)',
    run(m, ctx) {
      if (!isHci(ctx)) return info('Solo aplica a HCI.');
      const n = S(ctx).network;
      if (!n) return skip(`La matriz no documenta los requisitos de red de HCI ${ctx.target}. Consulta los de la versión más cercana documentada.`);
      const d = [];
      if (n.vlans_required) d.push(`VLANs necesarias: ${n.vlans_required.join('; ')}`);
      if (n.vlans_reserved) d.push(`VLANs reservadas (no usar): ${n.vlans_reserved.join(', ')}`);
      if (n.storage_mtu != null) d.push(`MTU red de almacenamiento: ${n.storage_mtu}`);
      if (n.dns_records) d.push(`Registros DNS: ${n.dns_records.join(', ')}`);
      if (n.dns_notes) d.push(`DNS: ${n.dns_notes}`);
      if (n.ntp_servers_note) d.push(`NTP: ${n.ntp_servers_note}`);
      if (n.lacp_required) d.push('LACP obligatorio en los uplinks');
      if (n.uplink_min_gbps_recommended_multirack) d.push(`Multi-rack: uplinks ≥ ${n.uplink_min_gbps_recommended_multirack} Gbps; latencia ≤ ${n.multirack_max_latency_rtt_ms ?? 'n/d'} ms RTT`);
      if (n.metro_dr) d.push(`Metro-DR: ${n.metro_dr.gdp_only ? 'solo GDP; ' : ''}latencia ≤ ${n.metro_dr.max_latency_ms} ms, distancia ≤ ${n.metro_dr.max_distance_km} km${n.metro_dr.mtu_if_jumbo ? `, MTU ${n.metro_dr.mtu_if_jumbo} con jumbo frames` : ''}`);
      if (n.ports_firewall) d.push(...n.ports_firewall.map((p) => `Firewall: ${p}`));
      return info('Requisitos de red del appliance a validar con el cliente antes del despliegue.', { detail: d });
    },
  },
  {
    id: 'PF-HCI-HW', category: 'Nodos y capacidad', title: 'Hardware HCI soportado',
    run(m, ctx) {
      if (!isHci(ctx)) return info('Solo aplica a HCI.');
      const h = S(ctx).hardware;
      if (!h) return skip(`La matriz no documenta el hardware de HCI ${ctx.target}.`);
      const d = [];
      if (h.node_models) d.push(`Modelos de nodo: ${h.node_models.join(', ')}`);
      if (h.gpu_models) d.push(`Modelos GPU: ${h.gpu_models.join(', ')}`);
      if (h.max_nodes_per_rack != null) d.push(`Máximo ${h.max_nodes_per_rack} nodos por rack (${h.rack_u ?? '?'}U); ${h.control_nodes_per_rack ?? '?'} nodos de control por rack`);
      if (h.min_racks_ha_multirack != null) d.push(`Multi-rack HA: mínimo ${h.min_racks_ha_multirack} racks y ${h.min_storage_nodes_per_rack_ha_multirack ?? '?'} nodos de almacenamiento por rack`);
      if (h.nvme_per_server) d.push(`NVMe por servidor: ${h.nvme_per_server.join('–')} (${(h.nvme_sizes_tb || []).join(' / ')} TB)`);
      return info(`${m.nodes.length} nodos en el clúster.`, { detail: d });
    },
  },

  // ---------------- Registry / catálogos ----------------
  {
    id: 'PF-REG-001', category: 'Registry', title: 'Pull secret con credenciales de IBM (cp.icr.io)',
    run(m) {
      if (!m.pullSecret) return skip();
      if (!m.pullSecret.readable) return warn('No se pudo leer el pull secret global (permisos).', { fix: 'Ejecutar el collector con un usuario cluster-admin.' });
      if (m.pullSecret.has_cp_icr_io) return ok('El pull secret global contiene cp.icr.io.');
      if (m.mirrors.length) return info('El pull secret no contiene cp.icr.io, pero hay mirrors configurados (entorno air-gapped).');
      return fail('El pull secret global no contiene cp.icr.io.', { fix: 'Añadir la entitlement key de IBM al pull secret global (o configurar un mirror).' });
    },
  },
  {
    id: 'PF-REG-002', category: 'Registry', title: 'Mirrors de imágenes (entornos desconectados)',
    run(m) {
      if (!m.collected.cluster) return skip();
      if (!m.mirrors.length) return info('No hay ImageDigestMirrorSet/ICSP: se asume conexión directa a internet o proxy.');
      const ibm = m.mirrors.flatMap((x) => x.entries).filter((e) => /icr\.io/.test(e.source || ''));
      return ibm.length
        ? ok(`${ibm.length} mirror(s) para registries de IBM.`, { detail: ibm.map((e) => `${e.source} → ${(e.mirrors || []).join(', ')}`) })
        : warn('Hay mirrors pero ninguno para icr.io.', { fix: 'Añadir los registries de IBM (cp.icr.io, icr.io) al mirror (oc-mirror) y al IDMS.' });
    },
  },
  {
    id: 'PF-CAT-001', category: 'Registry', title: 'CatalogSources disponibles',
    run(m) {
      if (!m.catalogSources.length) return skip();
      const bad = m.catalogSources.filter((c) => c.state && c.state !== 'READY');
      const ibm = m.catalogSources.filter((c) => /ibm|isf|fusion/i.test(c.name + c.image + c.display));
      const detail = m.catalogSources.map((c) => `${c.name} [${c.state || 'n/d'}] ${c.image}`);
      if (bad.length) return fail(`${bad.length} CatalogSource(s) no están READY.`, { detail, fix: 'Revisar el acceso al registry o mirror y el pod del catálogo en openshift-marketplace.' });
      return ibm.length ? ok(`${m.catalogSources.length} catálogos READY (incluye catálogo de IBM).`, { detail }) : info(`${m.catalogSources.length} catálogos READY. Aún no hay catálogo de IBM/Fusion (se crea al instalar).`, { detail });
    },
  },

  // ---------------- Almacenamiento ----------------
  {
    id: 'PF-STO-001', category: 'Almacenamiento', title: 'StorageClasses existentes',
    run(m) {
      if (!m.storageClasses.length && !m.has('storage/storageclasses.json')) return skip();
      const def = m.storageClasses.filter((s) => s.isDefault);
      const detail = m.storageClasses.map((s) => `${s.name}${s.isDefault ? ' (default)' : ''} — ${s.provisioner}`);
      if (def.length > 1) return warn(`Hay ${def.length} StorageClasses marcadas como default.`, { detail, fix: 'Dejar solo una StorageClass por defecto.' });
      return info(`${m.storageClasses.length} StorageClass(es)${def.length ? ', default: ' + def[0].name : ', ninguna por defecto'}.`, { detail });
    },
  },
  {
    id: 'PF-FUS-001', category: 'Almacenamiento', title: 'Estado actual de Fusion en el clúster',
    run(m) {
      if (!m.collected.operators) return skip();
      const f = m.fusion;
      if (!f.installed) return info('Fusion no está instalado todavía.');
      const svcs = Object.entries(f.services).filter(([, v]) => v).map(([k]) => k);
      return info(`Fusion ${f.version || ''} ya instalado. Servicios detectados: ${svcs.join(', ') || 'ninguno'}.`);
    },
  },
];
