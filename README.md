# IBM Fusion Delivery Toolkit

Herramientas para delivery consultants de **IBM Storage Fusion**: recoge datos del clúster del cliente con un script de solo lectura y analízalos en una web estática. Incluye preflight, health check, analizador de logs, inventario y workspace de clientes.

- **Funciona con cualquier VPN o acceso:** el collector solo necesita `bash` + `oc` donde ya tengas `oc login`.
- **Privado por diseño:** los bundles y logs se procesan **en el navegador**. La página no envía datos a ningún servidor.
- **Sin compilación:** HTML + JavaScript nativo (ES modules). No necesita GitHub Actions ni npm.
- **Funciona sin conexión** tras la primera visita (service worker).
- **Estilo IBM Carbon** con tipografía IBM Plex (incluida en `vendor/fonts`).

---

## Módulos

| Módulo | Qué hace |
|---|---|
| **Collector** (`collector/collector.sh`) | Script de solo lectura. Modos `preflight`, `full`, `logs`, `all`. `--dry-run` muestra los comandos sin ejecutarlos. Elimina tokens, passwords y certificados de la salida. |
| **Preflight** | Versión de OCP contra la matriz de compatibilidad, ClusterOperators, MCPs, número y tamaño de nodos, capacidad para los servicios elegidos, discos libres, NTP, MTU, proxy, pull secret (`cp.icr.io`), mirrors y CatalogSources. |
| **Health check** | Fusion y CSVs, InstallPlans pendientes, nodos, uso de CPU y memoria, pods de Fusion y almacenamiento, reinicios, PVC y PV, condiciones de los CRs de Fusion, Scale, DF, Backup y DR, salud y capacidad de Ceph, backups fallidos, VolumeSnapshotClasses y eventos. |
| **Analizador de logs** | Normaliza formatos (klog, JSON, Scale, Ceph, syslog), aplica la **biblioteca de firmas**, agrupa errores en plantillas (algoritmo Drain), dibuja la línea de tiempo, detecta picos y **correlaciona** qué empezó antes de cada problema. Acepta bundles, **must-gather**, `.gz`, `.log` y carpetas. Incluye búsqueda por expresión regular y la opción de crear firmas a partir de errores desconocidos. |
| **Inventario** | Resumen as-built: clúster, red, versiones, nodos, discos, operadores, subscripciones, StorageClasses, capacidad y CRs. |
| **Clientes** | Ficha por cliente (VPN, bastión, contactos, ventanas) e historial con la evolución de las puntuaciones. |
| **Firmas** | Ver, probar, activar o desactivar firmas. Crear firmas propias, importarlas y exportarlas. |
| **Informes** | Exportación a HTML autocontenido y a PDF (imprimir) para preflight, health, logs e inventario. |

---

## Publicar en GitHub Enterprise Pages (github.ibm.com), sin Actions

1. Crea el repositorio (privado o interno) en github.ibm.com y sube **todo el contenido de esta carpeta** a la rama `main`.
2. En el repositorio: **Settings → Pages → Build and deployment → Source: "Deploy from a branch"**. Elige la rama `main` y la carpeta `/ (root)`. Guarda.
3. El fichero `.nojekyll` (ya incluido) hace que se sirva todo tal cual, sin procesar con Jekyll.
4. Pasados unos minutos, la URL aparece en la misma pantalla de Settings → Pages.

Para actualizar, basta con hacer `git push`. Todas las rutas son relativas, así que funciona aunque Pages lo sirva desde una subruta.

```bash
git init
git add .
git commit -m "Fusion Delivery Toolkit"
git branch -M main
git remote add origin git@github.ibm.com:<usuario-u-org>/fusion-toolkit.git
git push -u origin main
```

## Probarlo en local

Los módulos JavaScript no funcionan abriendo `index.html` con doble clic (`file://`). Sírvelo con cualquier servidor:

```bash
python3 -m http.server 8000
```

Después abre http://localhost:8000 y usa **Cargar bundle → Cargar bundle de ejemplo**.

---

## Uso del collector

```bash
chmod +x collector.sh
./collector.sh --mode all --client ACME --since 24h
```

| Opción | Descripción |
|---|---|
| `--mode preflight\|full\|logs\|all` | Qué recoger (por defecto `full`) |
| `--client NOMBRE` | Nombre del cliente (va en el manifiesto y en el nombre del fichero) |
| `--since 24h` | Ventana de logs |
| `--node-checks` | Discos (`lsblk`) y NTP (`chronyc`) por nodo con `oc debug node`. **Crea un pod temporal por nodo**, por eso va desactivado por defecto |
| `--dry-run` | Muestra los comandos sin ejecutar nada |
| `--out DIR` | Carpeta de salida |

El resultado es `fusion-bundle-<cliente>-<modo>-<fecha>.tar.gz`, que contiene `manifest.json` y `commands.log`.

---

## Estructura

```
index.html               App (una sola página)
sw.js                    Service worker (uso sin conexión)
assets/styles.css        Estilos tipo Carbon (temas g10 / g100)
app/
  main.js                Shell, navegación y router
  state.js, actions.js   Estado y acciones compartidas
  core/                  Lector tar.gz en streaming, bundle, modelo del clúster, motor de reglas, IndexedDB
  modules/               Reglas de preflight y health check
  logs/                  Normalización, Drain y motor del analizador
  workers/               Web Worker de logs (no bloquea la interfaz)
  ui/                    Utilidades, gráficos SVG e informes
  views/                 Pantallas
collector/collector.sh   Script de recogida
data/compat-matrix.json  Matriz de compatibilidad y mínimos  ← VERIFICAR
signatures/*.json        Biblioteca de firmas de logs
samples/                 Datos de ejemplo ficticios
tools/make-samples.py    Regenera los ejemplos
vendor/fonts/            IBM Plex (SIL OFL)
```

---

## Tareas pendientes importantes

### 1. Verificar la matriz de compatibilidad
`data/compat-matrix.json` contiene **valores de ejemplo**: versiones de OCP por versión de Fusion y mínimos de CPU y RAM por servicio. Revísalos contra la documentación oficial de cada versión y cambia `"verified": true`. Mientras no lo hagas, la app muestra un aviso.

### 2. Validar y ampliar las firmas
Las firmas de `signatures/` son **genéricas**. Las marcadas como `"scope": "validate"` (Storage Scale, Backup y DR) deben contrastarse con logs reales de tus clientes. El flujo recomendado:

1. Analiza logs reales y abre **Errores agrupados → Errores sin firma conocida**.
2. Pulsa **+ Firma** sobre un error, ajusta el patrón y añade causa y solución.
3. En **Firmas de logs → Exportar propias**, descarga el JSON y añade sus entradas a un fichero de `signatures/` (o crea uno nuevo y añádelo a `signatures/index.json`).
4. Haz push: a partir de ahí todo el equipo la usa.

Formato de una firma:

```json
{
  "id": "SCALE-QUORUM-001",
  "component": "storage-scale",
  "severity": "critical",
  "pattern": "lost quorum|quorum loss",
  "any_level": true,
  "title": "Pérdida de quorum en Storage Scale",
  "cause": ["Problema de red entre nodos quorum"],
  "fix": "Verificar conectividad entre nodos quorum...",
  "refs": ["https://www.ibm.com/support/pages/..."],
  "related": ["NET-MTU-001"]
}
```

- `severity`: `critical`, `high`, `medium`, `low` o `info`.
- `any_level: true` evalúa la firma en todas las líneas. Por defecto solo se evalúa en avisos y errores, que es más rápido.
- Los grupos con nombre `(?<pv>...)` se extraen y se resumen en el informe.

### 3. Reglas nuevas
Las reglas de preflight y health check están en `app/modules/*-rules.js`. Cada regla es un objeto `{ id, category, title, run(model, ctx) }` que devuelve `ok()`, `warn()`, `fail()`, `info()` o `skip()`. El modelo del clúster se construye en `app/core/model.js`.

---

## Datos de ejemplo

`samples/` contiene un bundle y un must-gather **ficticios** que reproducen un incidente: un MTU incorrecto provoca expels y pérdida de quorum en Scale, y además un nodo tiene desfase horario que rompe los backups a S3. Para regenerarlos:

```bash
python3 tools/make-samples.py
```

## Privacidad

- El collector no recoge Secrets. Del pull secret solo registra si contiene `cp.icr.io` (true/false).
- La salida pasa por un filtro que elimina tokens, passwords, cabeceras Bearer, JWT y certificados (`caBundle`, `tls.crt`/`tls.key`). Revisa el bundle antes de compartirlo si el cliente es especialmente sensible.
- La web guarda clientes, historial y firmas propias en **IndexedDB del navegador**. Usa Ajustes → Exportar datos para hacer copias.
