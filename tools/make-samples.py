#!/usr/bin/env python3
"""
Genera datos de EJEMPLO (ficticios) para probar el toolkit sin clúster:
  samples/fusion-bundle-ejemplo-all.tar.gz  -> bundle del collector (modo all)
  samples/must-gather-ejemplo.tar.gz        -> estructura tipo must-gather

Historia del ejemplo: un MTU mal configurado en la red de almacenamiento provoca
expels y pérdida de quorum en Storage Scale; worker-3 además tiene desfase horario
(NTP), lo que rompe backups a S3 y certificados. Todo es inventado.

Uso: python3 tools/make-samples.py
"""
import io, json, random, tarfile, time, os
from datetime import datetime, timedelta, timezone

random.seed(42)
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "samples")
os.makedirs(OUT, exist_ok=True)

T0 = datetime(2026, 11, 28, 6, 0, 0, tzinfo=timezone.utc)   # inicio de la ventana de logs
INCIDENT = T0 + timedelta(hours=4, minutes=8)                  # 10:08 UTC
T_END = T0 + timedelta(hours=6)

def iso(dt): return dt.strftime("%Y-%m-%dT%H:%M:%SZ")
def ts_nano(dt): return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond:06d}123Z"
def klog_ts(dt, lvl="I"): return f"{lvl}{dt.strftime('%m%d %H:%M:%S.%f')}       1 controller.go:{random.randint(80,400)}]"
def jitter(dt, s): return dt + timedelta(seconds=random.uniform(0, s))

def cond(t, s, msg="", reason=""): return {"type": t, "status": s, "message": msg, "reason": reason, "lastTransitionTime": iso(T0)}
def lst(items): return {"apiVersion": "v1", "kind": "List", "items": items}

# --------------------------------------------------------------------------- nodos
NODES = []
for i in range(3):
    NODES.append(("master-%d" % i, ["master", "control-plane"], 8, 32, f"10.20.0.{10+i}", True))
for i in range(4):
    NODES.append(("worker-%d" % i, ["worker"], 16 if i < 3 else 8, 64 if i < 3 else 32, f"10.20.0.{20+i}", i != 3))

def node(n):
    name, roles, cpu, mem, ip, ready = n
    labels = {f"node-role.kubernetes.io/{r}": "" for r in roles}
    labels["kubernetes.io/hostname"] = name
    labels["topology.kubernetes.io/zone"] = "zona-" + ("a" if name.endswith(("0", "3")) else "b" if name.endswith("1") else "c")
    if name in ("worker-0", "worker-1", "worker-2", "worker-3"):
        labels["scale.spectrum.ibm.com/role"] = "storage"
        labels["cluster.ocs.openshift.io/openshift-storage"] = ""
    conds = [cond("Ready", "True" if ready else "Unknown", "" if ready else "Kubelet stopped posting node status.", "KubeletReady" if ready else "NodeStatusUnknown"),
             cond("MemoryPressure", "False"), cond("DiskPressure", "False"), cond("PIDPressure", "False")]
    return {"kind": "Node", "metadata": {"name": name, "labels": labels},
            "spec": {"taints": [{"key": "node-role.kubernetes.io/master", "effect": "NoSchedule"}] if "master" in roles else ([] if ready else [{"key": "node.kubernetes.io/unreachable", "effect": "NoExecute"}])},
            "status": {"capacity": {"cpu": str(cpu), "memory": f"{mem*1024*1024}Ki"}, "allocatable": {"cpu": f"{cpu*1000-500}m", "memory": f"{(mem-2)*1024*1024}Ki"},
                       "conditions": conds, "addresses": [{"type": "InternalIP", "address": ip}, {"type": "Hostname", "address": name}],
                       "nodeInfo": {"kubeletVersion": "v1.29.10+67d3387", "osImage": "Red Hat Enterprise Linux CoreOS 416.94.202411201433-0", "kernelVersion": "5.14.0-427.44.1.el9_4.x86_64", "architecture": "amd64", "containerRuntimeVersion": "cri-o://1.29.10"}}}

# --------------------------------------------------------------------------- operadores
def csv(name, ns, display, ver, phase="Succeeded", msg=""):
    return {"kind": "ClusterServiceVersion", "metadata": {"name": name, "namespace": ns}, "spec": {"displayName": display, "version": ver},
            "status": {"phase": phase, "reason": "InstallSucceeded" if phase == "Succeeded" else "InstallCheckFailed", "message": msg}}
CSVS = [
    csv("isf-operator.v2.10.0", "ibm-spectrum-fusion-ns", "IBM Storage Fusion", "2.10.0"),
    csv("ibm-spectrum-scale-operator.v5.2.2", "ibm-spectrum-scale-operator", "IBM Storage Scale", "5.2.2"),
    csv("odf-operator.v4.16.4-rhodf", "openshift-storage", "OpenShift Data Foundation", "4.16.4-rhodf"),
    csv("ocs-operator.v4.16.4-rhodf", "openshift-storage", "OpenShift Container Storage", "4.16.4-rhodf"),
    csv("oadp-operator.v1.4.2", "ibm-backup-restore", "OADP Operator", "1.4.2"),
    csv("guardian-dm-operator.v2.10.0", "ibm-backup-restore", "IBM Fusion Backup & Restore Data Mover", "2.10.0", "Failed",
        "install strategy failed: deployment guardian-dm-controller-manager not ready before timeout: deployment \"guardian-dm-controller-manager\" exceeded its progress deadline"),
    csv("cert-manager-operator.v1.14.0", "cert-manager-operator", "cert-manager Operator for Red Hat OpenShift", "1.14.0"),
]

# --------------------------------------------------------------------------- pods
PODS = []
def pod(ns, name, node_, phase="Running", restarts=0, ready=True, waiting=None, last=None):
    cs = [{"name": name.rsplit("-", 2)[0][:40], "ready": ready, "restartCount": restarts,
           "state": {"waiting": {"reason": waiting}} if waiting else {"running": {"startedAt": iso(T0)}},
           "lastState": {"terminated": {"reason": last, "exitCode": 137 if last == "OOMKilled" else 1}} if last else {}}]
    PODS.append({"kind": "Pod", "metadata": {"name": name, "namespace": ns, "ownerReferences": [{"kind": "ReplicaSet", "name": name}]},
                 "spec": {"nodeName": node_, "containers": [{"name": cs[0]["name"]}]}, "status": {"phase": phase, "containerStatuses": cs}})
pod("ibm-spectrum-fusion-ns", "isf-operator-controller-manager-6d9f7c8b5d-x2k8p", "worker-0")
pod("ibm-spectrum-fusion-ns", "isf-ui-deployment-7c5b9d6f4-hq7wz", "worker-1")
pod("ibm-spectrum-fusion-ns", "isf-application-operator-5f7d8c9b6-p9m2n", "worker-2", restarts=7, last="OOMKilled")
pod("ibm-spectrum-scale", "compute-0", "worker-0")
pod("ibm-spectrum-scale", "compute-1", "worker-1", restarts=3, last="Error")
pod("ibm-spectrum-scale", "compute-2", "worker-2")
pod("ibm-spectrum-scale", "compute-3", "worker-3", phase="Running", ready=False)
pod("ibm-spectrum-scale", "ibm-spectrum-scale-gui-0", "worker-1")
pod("ibm-spectrum-scale-csi", "ibm-spectrum-scale-csi-node-4h7k2", "worker-0")
pod("ibm-spectrum-scale-csi", "ibm-spectrum-scale-csi-node-9q2xs", "worker-3", ready=False, restarts=12, waiting="CrashLoopBackOff", last="Error")
pod("openshift-storage", "rook-ceph-osd-0-7f9c8d6b5-k2l9m", "worker-0")
pod("openshift-storage", "rook-ceph-osd-1-5c8d7e9f4-m3n8p", "worker-1")
pod("openshift-storage", "rook-ceph-osd-2-6d9e8f7a5-q4r7s", "worker-3", phase="Pending", ready=False)
pod("openshift-storage", "rook-ceph-mon-a-8b7c6d5e4-t5u6v", "worker-0")
pod("openshift-storage", "csi-rbdplugin-provisioner-7d8e9f6a5-w7x8y", "worker-2")
pod("ibm-backup-restore", "guardian-dm-controller-manager-5b6c7d8e9-a1b2c", "worker-3", phase="Pending", ready=False, waiting="ContainerCreating")
pod("ibm-backup-restore", "velero-6f7a8b9c0-d3e4f", "worker-2", restarts=2)
pod("ibm-backup-restore", "transaction-manager-7a8b9c0d1-g5h6i", "worker-1")
pod("openshift-monitoring", "prometheus-k8s-0", "worker-1")
pod("default", "demo-app-7c8d9e0f1-j7k8l", "worker-2", phase="Pending", ready=False, waiting="ImagePullBackOff")

# --------------------------------------------------------------------------- eventos
def ev(ns, kind, name, reason, msg, at, count=1):
    return {"kind": "Event", "metadata": {"namespace": ns, "creationTimestamp": iso(at)}, "involvedObject": {"kind": kind, "name": name, "namespace": ns},
            "reason": reason, "message": msg, "type": "Warning", "count": count, "lastTimestamp": iso(at)}
EVENTS = [
    ev("default", "Node", "worker-3", "NodeNotReady", "Node worker-3 status is now: NodeNotReady", INCIDENT + timedelta(minutes=4)),
    ev("ibm-spectrum-scale-csi", "Pod", "ibm-spectrum-scale-csi-node-9q2xs", "BackOff", "Back-off restarting failed container ibm-spectrum-scale-csi in pod ibm-spectrum-scale-csi-node-9q2xs", INCIDENT + timedelta(minutes=9), 48),
    ev("ibm-backup-restore", "Pod", "guardian-dm-controller-manager-5b6c7d8e9-a1b2c", "FailedMount", "MountVolume.SetUp failed for volume \"pvc-3f2a1b0c-9d8e-4f7a-b6c5-d4e3f2a1b0c9\" : rpc error: code = Internal desc = filesystem fs1 not mounted on node worker-3", INCIDENT + timedelta(minutes=11), 23),
    ev("openshift-storage", "Pod", "rook-ceph-osd-2-6d9e8f7a5-q4r7s", "FailedScheduling", "0/7 nodes are available: 1 node(s) had untolerated taint {node.kubernetes.io/unreachable: }, 3 node(s) had untolerated taint {node-role.kubernetes.io/master: }, 3 node(s) didn't match Pod's node affinity/selector.", INCIDENT + timedelta(minutes=12), 15),
    ev("ibm-spectrum-fusion-ns", "Pod", "isf-application-operator-5f7d8c9b6-p9m2n", "OOMKilling", "Memory cgroup out of memory: Killed process 4121 (manager)", INCIDENT - timedelta(minutes=50), 7),
    ev("default", "Pod", "demo-app-7c8d9e0f1-j7k8l", "Failed", "Failed to pull image \"registry.acme.example/demo/app:1.2\": rpc error: code = Unknown desc = manifest unknown", INCIDENT - timedelta(hours=2), 30),
    ev("ibm-backup-restore", "Backup", "daily-apps-20261128", "PartiallyFailed", "Backup completed with errors: 3 volumes failed", INCIDENT + timedelta(minutes=30)),
    ev("openshift-storage", "CephCluster", "ocs-storagecluster-cephcluster", "ReconcileFailed", "HEALTH_WARN: 1 osds down; Degraded data redundancy: 128/1536 objects degraded", INCIDENT + timedelta(minutes=14)),
]

# --------------------------------------------------------------------------- CRs
CRS = {
    "spectrumfusions.prereq.isf.ibm.com": [{"kind": "SpectrumFusion", "metadata": {"name": "spectrumfusion"}, "spec": {"license": {"accept": True}}, "status": {"status": "Completed", "conditions": [cond("Ready", "True")]}}],
    "fusionserviceinstances.service.isf.ibm.com": [
        {"kind": "FusionServiceInstance", "metadata": {"name": "ibm-spectrum-scale-service", "namespace": "ibm-spectrum-fusion-ns"}, "status": {"phase": "Healthy", "conditions": [cond("Ready", "True")]}},
        {"kind": "FusionServiceInstance", "metadata": {"name": "ibm-backup-restore-service", "namespace": "ibm-spectrum-fusion-ns"}, "status": {"phase": "Degraded", "conditions": [cond("Ready", "False", "Data mover deployment not available")]}},
        {"kind": "FusionServiceInstance", "metadata": {"name": "odfmanager", "namespace": "ibm-spectrum-fusion-ns"}, "status": {"phase": "Healthy", "conditions": [cond("Ready", "True")]}},
    ],
    "clusters.scale.spectrum.ibm.com": [{"kind": "Cluster", "metadata": {"name": "ibm-spectrum-scale", "namespace": "ibm-spectrum-scale"}, "status": {"conditions": [cond("Success", "True"), cond("Degraded", "True", "Daemon pod compute-3 is not ready; quorum node unreachable")]}}],
    "filesystems.scale.spectrum.ibm.com": [{"kind": "Filesystem", "metadata": {"name": "fs1", "namespace": "ibm-spectrum-scale"}, "status": {"capacity": {"total": "20TiB", "used": "13.4TiB"}, "conditions": [cond("Healthy", "False", "Filesystem fs1 is not mounted on 1 node(s): worker-3")]}}],
    "cephclusters.ceph.rook.io": [{"kind": "CephCluster", "metadata": {"name": "ocs-storagecluster-cephcluster", "namespace": "openshift-storage"},
        "status": {"phase": "Ready", "ceph": {"health": "HEALTH_WARN", "details": {"OSD_DOWN": {}, "PG_DEGRADED": {}}, "capacity": {"bytesTotal": 12 * 10**12, "bytesUsed": int(9.4 * 10**12)}}, "conditions": [cond("Ready", "True")]}}],
    "backups.velero.io": [
        {"kind": "Backup", "metadata": {"name": "daily-apps-20261127", "namespace": "ibm-backup-restore"}, "status": {"phase": "Completed"}},
        {"kind": "Backup", "metadata": {"name": "daily-apps-20261128", "namespace": "ibm-backup-restore"}, "status": {"phase": "PartiallyFailed"}},
        {"kind": "Backup", "metadata": {"name": "daily-db-20261128", "namespace": "ibm-backup-restore"}, "status": {"phase": "Completed"}},
    ],
}

# --------------------------------------------------------------------------- logs
def gen_logs():
    """Devuelve {ruta_relativa: texto}. Formato: 'oc logs --timestamps'."""
    L = {}
    def add(path, lines): L[path] = "\n".join(l for _, l in sorted(lines, key=lambda x: x[0])) + "\n"

    # --- Fusion operator (klog) con ruido normal
    lines = []
    t = T0
    while t < T_END:
        t += timedelta(seconds=random.randint(20, 90))
        lines.append((t, f"{ts_nano(t)} {klog_ts(t)} Reconciling FusionServiceInstance ibm-spectrum-fusion-ns/odfmanager"))
        if random.random() < .05:
            lines.append((t, f"{ts_nano(t)} {klog_ts(t,'W')} Retrying request to https://172.30.0.1:443/apis/service.isf.ibm.com/v1: context deadline exceeded"))
    for k in range(40):
        t = jitter(INCIDENT + timedelta(minutes=6), 1800)
        lines.append((t, f"{ts_nano(t)} {klog_ts(t,'E')} Reconciler error: FusionServiceInstance ibm-backup-restore-service is Degraded: Data mover deployment not available"))
    add("logs/ibm-spectrum-fusion-ns/isf-operator-controller-manager-6d9f7c8b5d-x2k8p/manager.log", lines)

    # --- Fusion application operator (JSON) con OOM
    lines = []
    t = T0
    while t < T_END:
        t += timedelta(seconds=random.randint(30, 120))
        lines.append((t, ts_nano(t) + " " + json.dumps({"level": "info", "ts": iso(t), "logger": "controllers.Application", "msg": "Reconciled application", "app": f"app-{random.randint(1,40)}"})))
    for k in range(7):
        t = INCIDENT - timedelta(minutes=50 - k * 6)
        lines.append((t, ts_nano(t) + " " + json.dumps({"level": "error", "ts": iso(t), "logger": "cache", "msg": f"failed to list *v1.Secret: runtime: out of memory, heap {random.randint(900,1100)}MiB", "error": "OOMKilled"})))
    add("logs/ibm-spectrum-fusion-ns/isf-application-operator-5f7d8c9b6-p9m2n/manager.log", lines)
    add("logs/ibm-spectrum-fusion-ns/isf-application-operator-5f7d8c9b6-p9m2n/manager.previous.log",
        [(INCIDENT - timedelta(minutes=44), ts_nano(INCIDENT - timedelta(minutes=44)) + " fatal error: runtime: out of memory"),
         (INCIDENT - timedelta(minutes=44, seconds=-1), ts_nano(INCIDENT - timedelta(minutes=44, seconds=-1)) + " goroutine 1 [running]:")])

    # --- Storage Scale core (mmfs style) — MTU -> expel -> quorum
    for n in range(4):
        lines = []
        t = T0
        while t < T_END:
            t += timedelta(seconds=random.randint(60, 300))
            lines.append((t, f"{ts_nano(t)} {t.strftime('%Y-%m-%d_%H:%M:%S.%f')[:-3]}+0000: [I] Command: successful mmlsfs fs1"))
        if n in (1, 3):
            for k in range(25):
                t = jitter(INCIDENT - timedelta(minutes=6), 360)
                lines.append((t, f"{ts_nano(t)} {t.strftime('%Y-%m-%d_%H:%M:%S.%f')[:-3]}+0000: [W] TCP send to 10.20.1.{23 if n==1 else 21} failed: Message too long (MTU 9000 vs 1500 on path?)"))
        t = INCIDENT + timedelta(minutes=2, seconds=n * 3)
        if n != 3:
            lines.append((t, f"{ts_nano(t)} {t.strftime('%Y-%m-%d_%H:%M:%S.%f')[:-3]}+0000: [E] Request sent to 10.20.1.10 (compute-0) to expel 10.20.1.23 (compute-3) from cluster ibm-spectrum-scale.local"))
            for k in range(30):
                tt = jitter(INCIDENT + timedelta(minutes=3), 900)
                lines.append((tt, f"{ts_nano(tt)} {tt.strftime('%Y-%m-%d_%H:%M:%S.%f')[:-3]}+0000: [W] {random.randint(3,40)} long waiters, waiting {random.uniform(10,180):.4f} sec for I/O completion on fs1"))
        else:
            for k in range(3):
                tt = INCIDENT + timedelta(minutes=3, seconds=k * 20)
                lines.append((tt, f"{ts_nano(tt)} {tt.strftime('%Y-%m-%d_%H:%M:%S.%f')[:-3]}+0000: [E] Node 10.20.1.23 (compute-3) lost quorum. Quorum loss: 1 of 3 quorum nodes reachable"))
            tt = INCIDENT + timedelta(minutes=4)
            lines.append((tt, f"{ts_nano(tt)} {tt.strftime('%Y-%m-%d_%H:%M:%S.%f')[:-3]}+0000: [E] File system fs1 unmounted by the system with return code 217 reason 0 (forced unmount)"))
            lines.append((tt, f"{ts_nano(tt)} {tt.strftime('%Y-%m-%d_%H:%M:%S.%f')[:-3]}+0000: [N] mmfsd is not running, restarting daemon"))
        add(f"logs/ibm-spectrum-scale/compute-{n}/gpfs.log", lines)

    # --- CSI node worker-3: falla montaje y crash
    lines = []
    for k in range(120):
        t = jitter(INCIDENT + timedelta(minutes=5), 6000)
        pv = f"pvc-{random.randint(1000,9999)}a1b-{random.randint(1000,9999)}-4f7a-b6c5-d4e3f2a1b0c9"
        lines.append((t, f"{ts_nano(t)} {klog_ts(t,'E')} GRPC error: rpc error: code = Internal desc = NodePublishVolume: filesystem fs1 is not mounted on node worker-3 for volume {pv}"))
    for k in range(48):
        t = jitter(INCIDENT + timedelta(minutes=9), 6000)
        lines.append((t, f"{ts_nano(t)} {klog_ts(t,'F')} spectrumscale.csi.ibm.com driver failed health check: GPFS daemon down on this node"))
    add("logs/ibm-spectrum-scale-csi/ibm-spectrum-scale-csi-node-9q2xs/ibm-spectrum-scale-csi.log", lines)

    # --- Ceph OSD / mon
    lines = []
    t = T0
    while t < T_END:
        t += timedelta(seconds=random.randint(120, 400))
        lines.append((t, f"{ts_nano(t)} debug {t.strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3]}+0000 7f3a mon.a@0(leader).osd e1234 HEALTH_OK" if t < INCIDENT + timedelta(minutes=5) else f"{ts_nano(t)} debug {t.strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3]}+0000 7f3a mon.a@0(leader) log [WRN] : Health check update: HEALTH_WARN 1 osds down; Degraded data redundancy: 128/1536 objects degraded (8.333%), 41 pgs degraded"))
    t = INCIDENT + timedelta(minutes=5)
    lines.append((t, f"{ts_nano(t)} debug {t.strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3]}+0000 7f3a mon.a@0(leader) log [INF] : osd.2 marked down after no beacon for 900.123 seconds"))
    for k in range(15):
        tt = jitter(INCIDENT + timedelta(minutes=6), 1200)
        lines.append((tt, f"{ts_nano(tt)} debug {tt.strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3]}+0000 7f3a mon.a@0(leader) log [WRN] : Health check update: {random.randint(2,9)} slow ops, oldest one blocked for {random.randint(32,300)} sec, osd.1 has slow ops (SLOW_OPS)"))
    tt = INCIDENT + timedelta(minutes=45)
    lines.append((tt, f"{ts_nano(tt)} debug {tt.strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3]}+0000 7f3a mon.a@0(leader) log [WRN] : Health check failed: 1 nearfull osd(s) (OSD_NEARFULL)"))
    add("logs/openshift-storage/rook-ceph-mon-a-8b7c6d5e4-t5u6v/mon.log", lines)

    # --- Backup / velero: S3 skew + snapshots
    lines = []
    t = T0
    while t < T_END:
        t += timedelta(seconds=random.randint(60, 240))
        lines.append((t, f'{ts_nano(t)} time="{iso(t)}" level=info msg="Checking for existing backup locations ready to be verified" controller=backup-storage-location'))
    for k in range(18):
        tt = jitter(INCIDENT + timedelta(minutes=20), 2400)
        lines.append((tt, f'{ts_nano(tt)} time="{iso(tt)}" level=error msg="Error uploading log file" backup=daily-apps-20261128 error="rpc error: code = Unknown desc = operation error S3: PutObject, https response error StatusCode: 403, RequestTimeTooSkewed: The difference between the request time and the current time is too large." logSource="pkg/controller/backup_controller.go:742"'))
    for k in range(6):
        tt = jitter(INCIDENT + timedelta(minutes=25), 1800)
        lines.append((tt, f'{ts_nano(tt)} time="{iso(tt)}" level=error msg="failed to create snapshot: VolumeSnapshot ibm-backup-restore/velero-data-pvc-{random.randint(100,999)} is not ready: ReadyToUse=false, error: timed out waiting for snapshot" backup=daily-apps-20261128'))
    tt = INCIDENT + timedelta(minutes=30)
    lines.append((tt, f'{ts_nano(tt)} time="{iso(tt)}" level=warning msg="Backup daily-apps-20261128 completed with phase PartiallyFailed" controller=backup'))
    add("logs/ibm-backup-restore/velero-6f7a8b9c0-d3e4f/velero.log", lines)

    # --- Transaction manager: TLS not yet valid (reloj) + error desconocido repetido
    lines = []
    for k in range(25):
        tt = jitter(INCIDENT + timedelta(minutes=15), 3000)
        lines.append((tt, f"{ts_nano(tt)} [ERROR] [tm-worker-{random.randint(1,8)}] call to https://isf-backup-hub.apps.acme.example:443/api/v1/jobs failed: x509: certificate has expired or is not yet valid: current time 2026-11-28T{random.randint(7,9)}:{random.randint(10,59)}:00Z is before 2026-11-28T10:00:00Z"))
    for k in range(60):
        tt = jitter(INCIDENT - timedelta(hours=3), 20000)
        lines.append((tt, f"{ts_nano(tt)} [ERROR] [tm-worker-{random.randint(1,8)}] job {random.randint(10000,99999)} stuck in state QUEUED for {random.randint(300,4000)}s, requeueing (attempt {random.randint(1,9)})"))
    for k in range(200):
        tt = jitter(T0, 21000)
        lines.append((tt, f"{ts_nano(tt)} [INFO] [tm-worker-{random.randint(1,8)}] heartbeat ok, queue depth {random.randint(0,30)}"))
    add("logs/ibm-backup-restore/transaction-manager-7a8b9c0d1-g5h6i/transaction-manager.log", lines)
    return L

# --------------------------------------------------------------------------- empaquetado
def add_file(tar, path, content):
    data = content.encode() if isinstance(content, str) else content
    ti = tarfile.TarInfo(path); ti.size = len(data); ti.mtime = int(time.time()); ti.mode = 0o644
    tar.addfile(ti, io.BytesIO(data))

def j(x): return json.dumps(x, indent=1)

def make_bundle():
    top = "fusion-bundle-ACME-all-20261128-121500/"
    files = {
        "manifest.json": j({"tool": "fusion-delivery-toolkit", "collector_version": "1.0.0", "client": "ACME (ejemplo)", "mode": "all", "since": "24h", "node_checks": True,
                            "collected_at": iso(T_END + timedelta(minutes=15)), "collected_by": "kube:admin", "api_server": "https://api.ocp.acme.example:6443", "oc_client": "Client Version: 4.16.21"}),
        "cluster/clusterversion.json": j({"kind": "ClusterVersion", "spec": {"channel": "stable-4.16", "clusterID": "5f8c2d1e-0000-4000-8000-acme00000001"},
            "status": {"desired": {"version": "4.16.21"}, "history": [{"version": "4.16.21", "state": "Completed", "completionTime": "2026-10-02T09:12:00Z"}, {"version": "4.15.38", "state": "Completed", "completionTime": "2026-06-11T08:40:00Z"}],
                       "conditions": [cond("Available", "True"), cond("Progressing", "False", "Cluster version is 4.16.21"), cond("Failing", "False")]}}),
        "cluster/infrastructure.json": j({"kind": "Infrastructure", "status": {"platformStatus": {"type": "BareMetal"}, "infrastructureName": "acme-ocp-x7k2p", "apiServerURL": "https://api.ocp.acme.example:6443", "infrastructureTopology": "HighlyAvailable", "controlPlaneTopology": "HighlyAvailable"}}),
        "cluster/network.json": j({"kind": "Network", "spec": {"clusterNetwork": [{"cidr": "10.128.0.0/14", "hostPrefix": 23}], "serviceNetwork": ["172.30.0.0/16"], "networkType": "OVNKubernetes"}, "status": {"networkType": "OVNKubernetes", "clusterNetworkMTU": 1400}}),
        "cluster/proxy.json": j({"kind": "Proxy", "spec": {"httpsProxy": "http://proxy.acme.example:3128", "httpProxy": "http://proxy.acme.example:3128", "noProxy": "acme.example,10.20.0.0/16"}, "status": {"httpsProxy": "http://proxy.acme.example:3128", "httpProxy": "http://proxy.acme.example:3128", "noProxy": ".cluster.local,.svc,10.128.0.0/14,127.0.0.1,172.30.0.0/16,acme.example,api-int.ocp.acme.example,localhost,10.20.0.0/16"}}),
        "cluster/clusteroperators.json": j(lst([{"kind": "ClusterOperator", "metadata": {"name": n}, "status": {"versions": [{"name": "operator", "version": "4.16.21"}], "conditions": [cond("Available", "True"), cond("Degraded", "True" if n == "machine-config" else "False", "Failed to resync 4.16.21 because: error during syncRequiredMachineConfigPools: pool worker has not progressed to latest configuration: 1 node(s) unavailable" if n == "machine-config" else ""), cond("Progressing", "False")]}}
            for n in ["authentication", "console", "dns", "etcd", "image-registry", "ingress", "kube-apiserver", "machine-config", "monitoring", "network", "node-tuning", "operator-lifecycle-manager", "storage"]])),
        "cluster/machineconfigpools.json": j(lst([
            {"kind": "MachineConfigPool", "metadata": {"name": "master"}, "status": {"machineCount": 3, "readyMachineCount": 3, "conditions": [cond("Degraded", "False"), cond("Updating", "False")]}},
            {"kind": "MachineConfigPool", "metadata": {"name": "worker"}, "status": {"machineCount": 4, "readyMachineCount": 3, "conditions": [cond("Degraded", "True", "Node worker-3 is reporting: unexpected on-disk state"), cond("Updating", "False")]}}])),
        "cluster/catalogsources.json": j(lst([
            {"kind": "CatalogSource", "metadata": {"name": "redhat-operators"}, "spec": {"image": "registry.redhat.io/redhat/redhat-operator-index:v4.16", "displayName": "Red Hat Operators"}, "status": {"connectionState": {"lastObservedState": "READY"}}},
            {"kind": "CatalogSource", "metadata": {"name": "isf-catalog"}, "spec": {"image": "icr.io/cpopen/isf-operator-software-catalog:2.10.0", "displayName": "IBM Storage Fusion"}, "status": {"connectionState": {"lastObservedState": "READY"}}},
            {"kind": "CatalogSource", "metadata": {"name": "ibm-operator-catalog"}, "spec": {"image": "icr.io/cpopen/ibm-operator-catalog:latest", "displayName": "IBM Operator Catalog"}, "status": {"connectionState": {"lastObservedState": "READY"}}}])),
        "cluster/imagedigestmirrorsets.json": j(lst([])),
        "cluster/imagecontentsourcepolicies.json": j(lst([])),
        "cluster/namespaces.json": j(lst([{"metadata": {"name": n}} for n in ["default", "openshift-storage", "ibm-spectrum-fusion-ns", "ibm-spectrum-scale", "ibm-spectrum-scale-csi", "ibm-spectrum-scale-operator", "ibm-backup-restore", "openshift-monitoring", "cert-manager-operator"]])),
        "cluster/pullsecret-check.json": j({"readable": True, "has_cp_icr_io": True, "has_any_icr_io": True}),
        "nodes/nodes.json": j(lst([node(n) for n in NODES])),
        "nodes/top.txt": "\n".join(f"{n[0]}   {random.randint(400,2500)}m   {random.randint(8,40)}%   {random.randint(8000,30000)}Mi   {random.randint(30,60) if n[0] != 'worker-1' else 88}%" for n in NODES if n[5]) + "\n",
        "operators/csv.json": j(lst(CSVS)),
        "operators/subscriptions.json": j(lst([
            {"kind": "Subscription", "metadata": {"name": "isf-operator", "namespace": "ibm-spectrum-fusion-ns"}, "spec": {"channel": "v2.0", "source": "isf-catalog", "installPlanApproval": "Manual"}, "status": {"installedCSV": "isf-operator.v2.10.0", "currentCSV": "isf-operator.v2.10.1", "state": "UpgradePending"}},
            {"kind": "Subscription", "metadata": {"name": "odf-operator", "namespace": "openshift-storage"}, "spec": {"channel": "stable-4.16", "source": "redhat-operators", "installPlanApproval": "Automatic"}, "status": {"installedCSV": "odf-operator.v4.16.4-rhodf", "state": "AtLatestKnown"}}])),
        "operators/installplans.json": j(lst([{"kind": "InstallPlan", "metadata": {"name": "install-7k2xp", "namespace": "ibm-spectrum-fusion-ns"}, "spec": {"approved": False, "clusterServiceVersionNames": ["isf-operator.v2.10.1"]}, "status": {"phase": "RequiresApproval"}}])),
        "storage/storageclasses.json": j(lst([
            {"kind": "StorageClass", "metadata": {"name": "ibm-spectrum-scale-csi-fileset", "annotations": {"storageclass.kubernetes.io/is-default-class": "true"}}, "provisioner": "spectrumscale.csi.ibm.com", "reclaimPolicy": "Delete", "volumeBindingMode": "Immediate", "allowVolumeExpansion": True},
            {"kind": "StorageClass", "metadata": {"name": "ocs-storagecluster-ceph-rbd"}, "provisioner": "openshift-storage.rbd.csi.ceph.com", "reclaimPolicy": "Delete", "volumeBindingMode": "Immediate", "allowVolumeExpansion": True},
            {"kind": "StorageClass", "metadata": {"name": "ocs-storagecluster-cephfs"}, "provisioner": "openshift-storage.cephfs.csi.ceph.com", "reclaimPolicy": "Delete", "volumeBindingMode": "Immediate", "allowVolumeExpansion": True}])),
        "storage/volumesnapshotclasses.json": j(lst([
            {"kind": "VolumeSnapshotClass", "metadata": {"name": "ocs-storagecluster-rbdplugin-snapclass"}, "driver": "openshift-storage.rbd.csi.ceph.com", "deletionPolicy": "Delete"},
            {"kind": "VolumeSnapshotClass", "metadata": {"name": "ocs-storagecluster-cephfsplugin-snapclass"}, "driver": "openshift-storage.cephfs.csi.ceph.com", "deletionPolicy": "Delete"}])),
        "storage/pvc.json": j(lst([{"kind": "PersistentVolumeClaim", "metadata": {"name": f"data-{i}", "namespace": random.choice(["app-a", "app-b", "ibm-backup-restore", "openshift-monitoring"])},
                                    "spec": {"storageClassName": random.choice(["ibm-spectrum-scale-csi-fileset", "ocs-storagecluster-ceph-rbd"]), "resources": {"requests": {"storage": f"{random.choice([10,20,50,100,500])}Gi"}}},
                                    "status": {"phase": "Pending" if i in (3, 17) else "Bound", "capacity": {} if i in (3, 17) else {"storage": f"{random.choice([10,20,50,100,500])}Gi"}}} for i in range(24)])),
        "storage/pv.json": j(lst([{"kind": "PersistentVolume", "metadata": {"name": f"pvc-{i:04d}"}, "spec": {"storageClassName": "ocs-storagecluster-ceph-rbd", "capacity": {"storage": "100Gi"}}, "status": {"phase": "Released" if i < 2 else "Bound"}} for i in range(22)])),
        "health/pods.json": j(lst(PODS)),
        "health/events.json": j(lst(EVENTS)),
        "health/top-pods.txt": "",
        "fusion-crds.txt": "\n".join(CRS.keys()) + "\n",
        "commands.log": "0\tcluster/clusterversion.json\t1s\toc get clusterversion version -o json\n",
    }
    for crd, items in CRS.items():
        files[f"fusion/crs/{crd}.json"] = j(lst(items))
    for name, roles, *_ in NODES:
        disks = [{"name": "sda", "size": 480 * 10**9, "type": "disk", "mountpoint": None, "fstype": None, "rota": False, "model": "SSD 480G", "children": [{"name": "sda4", "type": "part", "mountpoint": "/sysroot"}]}]
        if name.startswith("worker") and name != "worker-2":
            disks += [{"name": "nvme0n1", "size": 3840 * 10**9, "type": "disk", "mountpoint": None, "fstype": None, "rota": False, "model": "NVMe 3.84T"},
                      {"name": "nvme1n1", "size": 3840 * 10**9, "type": "disk", "mountpoint": None, "fstype": None, "rota": False, "model": "NVMe 3.84T"}]
        if name == "worker-2":
            disks += [{"name": "nvme0n1", "size": 3840 * 10**9, "type": "disk", "mountpoint": None, "fstype": "xfs", "rota": False, "model": "NVMe 3.84T"}]
        files[f"nodes/debug/{name}/lsblk.json"] = j({"blockdevices": disks})
        skew = name == "worker-3"
        files[f"nodes/debug/{name}/chrony.txt"] = (f"Reference ID    : 0A140001 (ntp1.acme.example)\nStratum         : 3\nSystem time     : {'2.314159' if skew else '0.000%03d' % random.randint(10,900)} seconds {'slow' if skew else 'fast'} of NTP time\n"
                                                   f"Leap status     : {'Not synchronised' if skew else 'Normal'}\n")
    files.update(gen_logs())
    path = os.path.join(OUT, "fusion-bundle-ejemplo-all.tar.gz")
    with tarfile.open(path, "w:gz") as tar:
        for p, c in files.items(): add_file(tar, top + p, c)
    return path

def make_mustgather():
    """Estructura tipo must-gather: namespaces/<ns>/pods/<pod>/<c>/<c>/logs/current.log"""
    logs = gen_logs()
    top = "must-gather.local.5512837410/quay-io-example-must-gather-sha256-0000/"
    path = os.path.join(OUT, "must-gather-ejemplo.tar.gz")
    with tarfile.open(path, "w:gz") as tar:
        for p, c in logs.items():
            _, ns, pod_, f = p.split("/")
            cont = f.replace(".previous.log", "").replace(".log", "")
            kind = "previous" if ".previous." in f else "current"
            add_file(tar, f"{top}namespaces/{ns}/pods/{pod_}/{cont}/{cont}/logs/{kind}.log", c)
        add_file(tar, top + "timestamp", iso(T_END) + "\n")
        add_file(tar, top + "nodes/worker-3/journal", "\n".join([
            f"Nov 28 10:12:{s:02d} worker-3 kubenswrapper[2211]: E1128 10:12:{s:02d}.123456    2211 kubelet_node_status.go:544] \"Error updating node status, will retry\" err=\"error getting node \\\"worker-3\\\": context deadline exceeded\"" for s in range(0, 60, 7)] +
            ["Nov 28 10:09:41 worker-3 kernel: ens3f1: Detected Tx Unit Hang; message too long, frag needed and DF set (mtu 1500)",
             "Nov 28 09:58:03 worker-3 chronyd[1021]: Can't synchronise: no selectable sources"]) + "\n")
    return path

if __name__ == "__main__":
    for p in (make_bundle(), make_mustgather()):
        print(f"{p}  ({os.path.getsize(p)//1024} KB)")
