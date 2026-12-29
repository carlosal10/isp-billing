#!/usr/bin/env bash
# STAGE ONLY: build separate candidates and take a private spool backup.
# Does not stop/recreate any live service, open a port or change router state.
set -euo pipefail
umask 077
[ "$(id -u)" = 0 ] || { echo 'Run as root on the VPS'; exit 1; }
[ "$#" = 2 ] || { echo 'Supply exact tenant ID and router ID'; exit 1; }
src="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
base=/opt/swiftbridge-radius-lifecycle
[ ! -e "$base" ] || { echo 'A lifecycle staging directory already exists; inspect it before retry'; exit 1; }
available=$(awk '/MemAvailable:/{print int($2/1024)}' /proc/meminfo)
disk=$(df -Pm /opt | awk 'NR==2 {print $4}')
[ "$available" -ge 300 ] && [ "$disk" -ge 3072 ] || { echo 'Insufficient available RAM or free disk; no changes made'; exit 1; }
systemctl is-active --quiet swiftbridge-managed-peer-observer.service
systemctl is-active --quiet swiftbridge-managed-enrollment.service
[ -z "$(docker exec swiftbridge-managed-gateway wg show sbwg-managed peers)" ] || { echo 'Managed router peers exist; this legacy-only pilot needs separate review'; exit 1; }
pid=$(docker inspect -f '{{.State.Pid}}' wg-easy)
nsenter -t "$pid" -n ss -H -lun 'sport = :1812' | grep -Fq '10.8.0.1:1812'
nsenter -t "$pid" -n ss -H -lun 'sport = :1813' | grep -Fq '10.8.0.1:1813'
manifest=$(PYTHONDONTWRITEBYTECODE=1 python3 "$src/lifecycle_preflight.py" "$1" "$2")
docker exec -i swiftbridge-production-radius-auth-1 python3 - <<'PY_LAB'
import sys,time
sys.path.insert(0,"/app")
from production_auth import unseal,limited,STATE
policy=unseal(limited(STATE/"policy.enc"),limited(STATE/"key"))
assert policy["mode"]=="lab-only"
assert policy["expiresAt"]<=int(time.time()) or all(not row["enabled"] for row in policy["accounts"])
print("PASS: existing lab credential denied or expired")
PY_LAB
install -d -m 0700 "$base" "$base/rollback" "$base/source"
printf '%s\n' "$manifest" > "$base/rollback/manifest.json"
# Freeze original resolved Compose topology in private files. Resolved files
# may contain credentials; they must never be printed or uploaded.
python3 - "$base/rollback" <<'PY_CONFIG'
import json,pathlib,subprocess,sys
p=pathlib.Path(sys.argv[1]);m=json.loads((p/"manifest.json").read_text())
for section,stem in [("accountingCompose","accounting"),("managedCompose","relay")]:
    cfg=m[section];wd=pathlib.Path(cfg["workingDir"])
    args=["docker","compose","--project-directory",str(wd),"-p",cfg["project"]]
    if stem=="relay":
        assert (wd/"relay.env").is_file()
        args+=["--env-file",str(wd/"relay.env")]
    for f in cfg["configFiles"]:
        assert pathlib.Path(f).is_file()
        args+=["-f",f]
    resolved=json.loads(subprocess.check_output(args+["config","--format","json"],cwd=wd))
    expected={"receiver","worker"} if stem=="accounting" else {"managed-router-relay"}
    assert set(resolved["services"])==expected
    (p/(stem+"-original.json")).write_text(json.dumps(resolved))
    names={"receiver":"swiftbridge-accounting-receiver-1","worker":"swiftbridge-accounting-worker-1"} if stem=="accounting" else {"managed-router-relay":"swiftbridge-managed-relay-managed-router-relay-1"}
    if stem=="relay":
        src=wd/"managed_relay.py"
        assert src.is_file() and not src.is_symlink()
        (p/"managed_relay.py.original").write_bytes(src.read_bytes())
        (p/"relay-image.json").write_text(json.dumps({"services":{"managed-router-relay":{
            "image":"swiftbridge-rollback/swiftbridge-managed-relay-managed-router-relay-1:lifecycle","pull_policy":"never"}}}))
    else:
        # Preserve exact existing resource limits and named volume.
        assert resolved["volumes"]["accounting-spool"]["name"]==m["spoolVolume"]
        for mode in ("staged","rollback"):
            services={}
            for service,name in names.items():
                item={"image":"swiftbridge-radius-accounting:lifecycle-staged" if mode=="staged" else "swiftbridge-rollback/"+name+":lifecycle","pull_policy":"never"}
                limit=m["memoryLimits"][name]
                if limit:item["mem_limit"]=str(limit)
                services[service]=item
            (p/("accounting-"+mode+".json")).write_text(json.dumps({"services":services}))
print("PASS: exact Compose topology and original relay code preserved privately")
PY_CONFIG
# Failures leave only private staging artifacts and built tags, never touch services.
python3 - "$base/rollback/manifest.json" "$base/rollback/queue-before.sqlite3" <<'PY'
import json,pathlib,sqlite3,sys
manifest=json.loads(pathlib.Path(sys.argv[1]).read_text())
source=pathlib.Path(manifest["spoolSource"])/"queue.sqlite3"
assert source.is_file() and not source.is_symlink()
with sqlite3.connect(source.resolve().as_uri()+"?mode=ro",uri=True,timeout=10) as current,sqlite3.connect(sys.argv[2]) as snapshot:
    current.backup(snapshot)
    assert snapshot.execute("PRAGMA integrity_check").fetchone()==("ok",)
print("PASS: online SQLite backup verified; private copy remains on VPS")
PY
# Build under separate tags, never overwrite live image tags or run containers.
docker build --quiet -t swiftbridge-radius-accounting:lifecycle-staged -f "$src/Dockerfile" "$src" >/dev/null
docker build --quiet -t swiftbridge-radius-auth:lifecycle-staged -f "$src/Dockerfile.production-auth" "$src" >/dev/null
docker build --quiet -t swiftbridge-radius-billing-agent:lifecycle-staged -f "$src/Dockerfile.billing-agent" "$src" >/dev/null
install -m 0644 "$src"/{lifecycle_preflight.py,billing_agent.py,billing_cache.py,billing_disconnect_reconcile.py,billing_sync.py,radius_disconnect.py,spool.py,production_auth.py,compose.billing-controlled.yml,Dockerfile,Dockerfile.production-auth,Dockerfile.billing-agent,apply-billing-infrastructure.sh,rollback-billing-infrastructure.sh,init-billing-gateway-state.sh,probe-billing-gateway.sh,switch-controlled-billing-auth.sh,rollback-controlled-auth.sh} "$base/source/"
install -m 0644 "$src/../wg-relay/managed_relay.py" "$base/source/managed_relay.py"
install -m 0644 "$src/../wg-relay/compose.managed.radius-wake.yml" "$base/source/compose.managed.radius-wake.yml"
python3 - "$base/rollback/manifest.json" "$base/rollback/images.json" <<'PY'
import json,pathlib,subprocess,sys
m=json.loads(pathlib.Path(sys.argv[1]).read_text())
for name,img in m["images"].items():
    subprocess.run(["docker","image","inspect",img],check=True,stdout=subprocess.DEVNULL)
    subprocess.run(["docker","tag",img,"swiftbridge-rollback/"+name+":lifecycle"],check=True)
tags=["swiftbridge-radius-accounting:lifecycle-staged","swiftbridge-radius-auth:lifecycle-staged","swiftbridge-radius-billing-agent:lifecycle-staged"]
images={tag:subprocess.check_output(["docker","image","inspect","-f","{{.Id}}",tag],text=True).strip() for tag in tags}
pathlib.Path(sys.argv[2]).write_text(json.dumps(images))
print("PASS: staged images built and previous image IDs preserved")
PY
for svc in wg-easy swiftbridge-managed-gateway; do [ "$(docker inspect -f '{{.State.Health.Status}}' "$svc")" = healthy ]; done
for svc in swiftbridge-accounting-receiver-1 swiftbridge-accounting-worker-1 swiftbridge-production-radius-auth-1 swiftbridge-managed-relay-managed-router-relay-1; do [ "$(docker inspect -f '{{.State.Running}}' "$svc")" = true ]; done
nsenter -t "$pid" -n ss -H -lun 'sport = :1812' | grep -Fq '10.8.0.1:1812'
nsenter -t "$pid" -n ss -H -lun 'sport = :1813' | grep -Fq '10.8.0.1:1813'
echo 'BILLING LIFECYCLE STAGED ONLY'
echo 'No container was restarted, configured or enabled. No live credentials were printed.'
