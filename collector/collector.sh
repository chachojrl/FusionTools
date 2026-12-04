#!/usr/bin/env bash
# =============================================================================
#  Fusion Delivery Toolkit - Collector
#  ---------------------------------------------------------------------------
#  Recoge información de un clúster OpenShift con IBM Storage Fusion para
#  analizarla después, sin conexión, en la app web del toolkit.
#
#  * SOLO LECTURA: únicamente ejecuta 'oc get', 'oc logs', 'oc adm top' y
#    similares. No crea, modifica ni borra recursos.
#    Excepción opcional: --node-checks usa 'oc debug node' (crea un pod de
#    depuración temporal por nodo) para leer discos y NTP. Desactivado por defecto.
#  * NO recoge Secrets. Del pull secret global solo registra SI contiene el
#    registry de IBM (true/false), nunca su contenido.
#  * Si un comando falla (por permisos, CRD inexistente...), lo anota y sigue.
#
#  Requisitos: bash, oc (con sesión iniciada: 'oc login'), tar, gzip.
#  Uso:
#     ./collector.sh [--mode preflight|full|logs|all] [--client NOMBRE]
#                    [--since 24h] [--node-checks] [--dry-run] [--out DIR]
# =============================================================================
set -uo pipefail

COLLECTOR_VERSION="1.1.0"
MODE="full"
CLIENT="cliente"
SINCE="24h"
NODE_CHECKS=0
DRY_RUN=0
OUTDIR="."
MAX_LOG_LINES=20000          # máx. líneas por contenedor
FUSION_NS_REGEX='ibm-spectrum-fusion|ibm-spectrum-scale|ibm-fusion|isf-|fusion|openshift-storage|openshift-adp|ibm-backup|ibm-dataprotection|ramen|odf|velero'
CRD_GROUP_REGEX='isf\.ibm\.com|spectrum\.ibm\.com|scale\.ibm\.com|fusion|ceph\.rook\.io|ocs\.openshift\.io|odf\.openshift\.io|ramendr\.openshift\.io|velero\.io|oadp\.openshift\.io|replication\.storage\.openshift\.io|csiaddons'

usage() { sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'; exit 0; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode) MODE="$2"; shift 2 ;;
    --client) CLIENT="$2"; shift 2 ;;
    --since) SINCE="$2"; shift 2 ;;
    --node-checks) NODE_CHECKS=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --out) OUTDIR="$2"; shift 2 ;;
    -h|--help) usage ;;
    *) echo "Opción desconocida: $1"; usage ;;
  esac
done

case "$MODE" in preflight|full|logs|all) ;; *) echo "Modo no válido: $MODE"; exit 1 ;; esac
CLIENT_SAFE="$(echo "$CLIENT" | tr -c 'A-Za-z0-9_-' '_' | sed 's/_*$//')"
STAMP="$(date +%Y%m%d-%H%M%S)"
NAME="fusion-bundle-${CLIENT_SAFE}-${MODE}-${STAMP}"
OUT="${OUTDIR%/}/${NAME}"

# ---------------------------------------------------------------------------
log()  { printf '\033[1;34m[fdt]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[fdt]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[fdt]\033[0m %s\n' "$*" >&2; exit 1; }

# run <archivo_relativo> <comando...>   -> stdout al archivo, stderr a .err
run() {
  local rel="$1"; shift
  if [[ $DRY_RUN -eq 1 ]]; then echo "  $*"; return 0; fi
  local file="$OUT/$rel"
  mkdir -p "$(dirname "$file")"
  local t0; t0=$(date +%s)
  "$@" > "$file" 2> "$file.err"
  local rc=$?
  [[ -s "$file.err" ]] || rm -f "$file.err"
  printf '%s\t%s\t%ss\t%s\n' "$rc" "$rel" "$(( $(date +%s) - t0 ))" "$*" >> "$OUT/commands.log"
  return 0
}

want() { [[ "$MODE" == "all" ]] && return 0; for m in "$@"; do [[ "$MODE" == "$m" ]] && return 0; done; return 1; }

# ---------------------------------------------------------------------------
if [[ $DRY_RUN -eq 0 ]]; then
  command -v oc >/dev/null || { echo "ERROR: 'oc' no está en el PATH."; exit 1; }
  oc whoami >/dev/null 2>&1 || { echo "ERROR: no hay sesión de oc. Ejecuta 'oc login' primero."; exit 1; }
  mkdir -p "$OUT"
  : > "$OUT/commands.log"
  log "Cliente: $CLIENT | Modo: $MODE | Salida: $OUT.tar.gz"
  log "Clúster: $(oc whoami --show-server)  (usuario: $(oc whoami))"
else
  log "DRY-RUN: estos son los comandos que se ejecutarían (modo $MODE):"
fi

# --- 1. Clúster (todos los modos menos 'logs') ------------------------------
if want preflight full; then
  log "1/6 Información del clúster"
  run cluster/clusterversion.json      oc get clusterversion version -o json
  run cluster/infrastructure.json      oc get infrastructure cluster -o json
  run cluster/network.json             oc get network.config cluster -o json
  run cluster/proxy.json               oc get proxy cluster -o json
  run cluster/clusteroperators.json    oc get clusteroperators -o json
  run cluster/machineconfigpools.json  oc get machineconfigpools -o json
  run cluster/catalogsources.json      oc get catalogsources -n openshift-marketplace -o json
  run cluster/imagedigestmirrorsets.json oc get imagedigestmirrorsets -o json
  run cluster/imagecontentsourcepolicies.json oc get imagecontentsourcepolicies -o json
  run cluster/namespaces.json          oc get namespaces -o json
  run cluster/apiservers.json          oc get apiserver cluster -o json

  # Pull secret: solo se registra si contiene registries de IBM (nunca el contenido)
  if [[ $DRY_RUN -eq 0 ]]; then
    ps_json="$(oc get secret pull-secret -n openshift-config -o jsonpath='{.data.\.dockerconfigjson}' 2>/dev/null | { base64 -d 2>/dev/null || base64 -D 2>/dev/null; } || true)"
    has_cp=false; has_icr=false
    grep -q '"cp.icr.io"' <<<"$ps_json" && has_cp=true
    grep -q 'icr.io' <<<"$ps_json" && has_icr=true
    printf '{"readable":%s,"has_cp_icr_io":%s,"has_any_icr_io":%s}\n' \
      "$([[ -n "$ps_json" ]] && echo true || echo false)" "$has_cp" "$has_icr" > "$OUT/cluster/pullsecret-check.json"
    unset ps_json
  else
    echo "  oc get secret pull-secret -n openshift-config  (solo se comprueba si contiene cp.icr.io; no se guarda)"
  fi

  log "2/6 Nodos"
  run nodes/nodes.json   oc get nodes -o json
  run nodes/top.txt      oc adm top nodes --no-headers

  if [[ $NODE_CHECKS -eq 1 ]]; then
    log "    --node-checks: discos y NTP por nodo (oc debug)"
    if [[ $DRY_RUN -eq 0 ]]; then
      for n in $(oc get nodes -o jsonpath='{.items[*].metadata.name}'); do
        run "nodes/debug/${n}/lsblk.json"  oc debug "node/$n" --quiet -- chroot /host lsblk -J -b -o NAME,SIZE,TYPE,MOUNTPOINT,FSTYPE,ROTA,MODEL
        run "nodes/debug/${n}/chrony.txt"  oc debug "node/$n" --quiet -- chroot /host chronyc tracking
      done
    else
      echo "  oc debug node/<nodo> -- chroot /host lsblk -J ...   (por cada nodo)"
      echo "  oc debug node/<nodo> -- chroot /host chronyc tracking (por cada nodo)"
    fi
  fi
fi

# --- 2. Operadores, workloads y almacenamiento -------------------------------
if want full preflight; then
  log "3/6 Operadores y almacenamiento"
  run operators/csv.json           oc get csv -A -o json -l '!olm.copiedFrom'
  run operators/subscriptions.json oc get subscriptions -A -o json
  run operators/installplans.json  oc get installplans -A -o json
  run storage/storageclasses.json  oc get storageclass -o json
  run storage/volumesnapshotclasses.json oc get volumesnapshotclass -o json
fi

if want full; then
  run storage/pvc.json             oc get pvc -A -o json
  run storage/pv.json              oc get pv -o json
  log "4/6 Salud: pods y eventos"
  run health/pods.json             oc get pods -A -o json
  run health/events.json           oc get events -A --field-selector type=Warning -o json
  run health/top-pods.txt          oc adm top pods -A --no-headers

  log "5/6 Recursos de Fusion / Scale / Data Foundation / Backup / DR"
  if [[ $DRY_RUN -eq 0 ]]; then
    oc get crd -o jsonpath='{range .items[*]}{.metadata.name}{"\n"}{end}' 2>/dev/null \
      | grep -E "$CRD_GROUP_REGEX" > "$OUT/fusion-crds.txt" || true
    while read -r crd; do
      [[ -z "$crd" ]] && continue
      run "fusion/crs/${crd}.json" oc get "$crd" -A -o json
    done < "$OUT/fusion-crds.txt"
  else
    echo "  oc get crd | grep -E '$CRD_GROUP_REGEX'   -> 'oc get <crd> -A -o json' por cada uno"
  fi
fi

# --- 3. Logs -----------------------------------------------------------------
if want logs; then
  log "6/6 Logs de pods (últimas $SINCE, máx. $MAX_LOG_LINES líneas por contenedor)"
  if [[ $DRY_RUN -eq 0 ]]; then
    [[ -f "$OUT/health/events.json" ]] || run health/events.json oc get events -A --field-selector type=Warning -o json
    oc get pods -A --no-headers -o custom-columns='NS:.metadata.namespace,POD:.metadata.name,C:.spec.containers[*].name,R:.status.containerStatuses[*].restartCount' 2>/dev/null \
      | grep -E "^($FUSION_NS_REGEX)" | while read -r ns pod containers restarts; do
        IFS=',' read -ra cs <<<"$containers"
        for c in "${cs[@]}"; do
          run "logs/${ns}/${pod}/${c}.log" oc logs -n "$ns" "$pod" -c "$c" --since="$SINCE" --timestamps --tail="$MAX_LOG_LINES"
          # Logs del contenedor anterior si ha habido reinicios
          if [[ "$restarts" =~ [1-9] ]]; then
            run "logs/${ns}/${pod}/${c}.previous.log" oc logs -n "$ns" "$pod" -c "$c" --previous --timestamps --tail="$MAX_LOG_LINES"
          fi
        done
      done
  else
    echo "  oc logs -n <ns> <pod> -c <contenedor> --since=$SINCE --timestamps   (namespaces: $FUSION_NS_REGEX)"
    echo "  oc logs ... --previous   (si el contenedor se ha reiniciado)"
  fi
fi

[[ $DRY_RUN -eq 1 ]] && { log "Fin del dry-run. No se ha ejecutado nada."; exit 0; }

# --- Limpieza de datos sensibles ---------------------------------------------
log "Eliminando posibles datos sensibles (tokens, passwords, claves)..."
# perl (y no sed -i) para que funcione igual en Linux (GNU) y macOS (BSD).
command -v perl >/dev/null 2>&1 || die "Se necesita perl para limpiar datos sensibles; no se genera el bundle."
REDACT_ALL='s/("(?:token|password|passwd|secret|secretKey|accessKey|access_key|secret_key|apiKey|api_key|bearerToken)"\s*:\s*")[^"]*"/$1<REDACTED>"/gi;
s/((?:password|passwd|token|secret|apikey|api_key)\s*[=:]\s*(?:\\")?)[^\s",\\]+/$1<REDACTED>/gi;
s/(Bearer\s+)[A-Za-z0-9._~+\/-]+=*/$1<REDACTED>/g;
s/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/<REDACTED-JWT>/g;'
# Certificados/claves embebidos (p. ej. en CRs con caBundle)
REDACT_JSON='s/"(caBundle|ca\.crt|tls\.crt|tls\.key|ca-bundle\.crt)"\s*:\s*"[^"]*"/"$1":"<REDACTED>"/g;'
find "$OUT" -type f \( -name '*.json' -o -name '*.log' -o -name '*.txt' -o -name '*.err' \) \
  -exec perl -pi -e "$REDACT_ALL" {} + || die "Falló la limpieza de datos sensibles; no se genera el bundle."
find "$OUT" -type f -name '*.json' \
  -exec perl -pi -e "$REDACT_JSON" {} + || die "Falló la limpieza de certificados; no se genera el bundle."
LEFT="$(grep -rlE 'eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+' "$OUT" 2>/dev/null | wc -l | tr -d ' ')"
[[ "$LEFT" == "0" ]] || die "Quedan $LEFT ficheros con tokens sin redactar; no se genera el bundle."

# --- Manifiesto --------------------------------------------------------------
API="$(oc whoami --show-server 2>/dev/null)"
cat > "$OUT/manifest.json" <<EOF
{
  "tool": "fusion-delivery-toolkit",
  "collector_version": "$COLLECTOR_VERSION",
  "client": "$CLIENT",
  "mode": "$MODE",
  "since": "$SINCE",
  "node_checks": $([[ $NODE_CHECKS -eq 1 ]] && echo true || echo false),
  "collected_at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "collected_by": "$(oc whoami 2>/dev/null)",
  "api_server": "$API",
  "oc_client": "$(oc version --client 2>/dev/null | head -1 | sed 's/"/\\"/g')"
}
EOF

COPYFILE_DISABLE=1 tar -czf "${OUT}.tar.gz" -C "$(dirname "$OUT")" "$NAME" && rm -rf "$OUT"
SIZE="$(du -h "${OUT}.tar.gz" | cut -f1)"
log "Listo: ${OUT}.tar.gz ($SIZE)"
log "Ábrelo en la app del toolkit (pestaña 'Cargar bundle'). Los datos se analizan en tu navegador y no se suben a ningún sitio."
