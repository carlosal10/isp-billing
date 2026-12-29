#!/usr/bin/env bash
# Apply ONLY the staged accounting and RADIUS-wake relay upgrade. This does
# not switch the existing lab auth listener, enable a billing binding, open
# public ports, change WireGuard peers, or migrate any customer.
set -euo pipefail
umask 077
base=/opt/swiftbridge-radius-lifecycle
backup="$base/rollback";src="$base/source"
[ "$(id -u)" = 0 ] && [ "$#" = 1 ] && [ "$1" = 'APPLY-STAGED-INFRASTRUCTURE' ] || { echo 'Explicit apply acknowledgement required'; exit 1; }
[ -f "$backup/manifest.json" ] && [ -f "$backup/images.json" ] && [ -f "$backup/queue-before.sqlite3" ]
[ ! -e "$base/applied" ] || { echo 'Already applied; inspect before retry'; exit 1; }
tenant=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["tenantId"])' "$backup/manifest.json")
router=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["routerId"])' "$backup/manifest.json")
current=$(PYTHONDONTWRITEBYTECODE=1 python3 "$src/lifecycle_preflight.py" "$tenant" "$router")
python3 - "$backup/manifest.json" "$current" "$backup/images.json" <<'PY'
import json,pathlib,sqlite3,subprocess,sys
old=json.loads(pathlib.Path(sys.argv[1]).read_text());now=json.loads(sys.argv[2])
assert old==now,"Live services changed since staging; stop"
images=json.loads(pathlib.Path(sys.argv[3]).read_text())
for tag,expected in images.items():
    assert subprocess.check_output(["docker","image","inspect","-f","{{.Id}}",tag],text=True).strip()==expected
PY
[ -z "$(docker exec swiftbridge-managed-gateway wg show sbwg-managed peers)" ]
systemctl is-active --quiet swiftbridge-managed-enrollment.service
systemctl is-active --quiet swiftbridge-managed-peer-observer.service
[ "$(awk '/MemAvailable:/{print int($2/1024)}' /proc/meminfo)" -ge 250 ]
accounting_dir=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["accountingCompose"]["workingDir"])' "$backup/manifest.json")
relay_dir=/opt/swiftbridge-managed-gateway/relay
wake="$relay_dir/radius-wake"
[ ! -e "$wake" ]
[ "$(sha256sum "$backup/managed_relay.py.original" | cut -d' ' -f1)" = "$(sha256sum "$relay_dir/managed_relay.py" | cut -d' ' -f1)" ]
accounting(){ docker compose --project-directory "$accounting_dir" -p swiftbridge-accounting -f "$backup/accounting-original.json" -f "$backup/accounting-staged.json" "$@"; }
relay(){ docker compose --project-directory "$relay_dir" -p swiftbridge-managed-relay -f "$backup/relay-original.json" -f "$backup/relay-image.json" -f "$src/compose.managed.radius-wake.yml" "$@"; }
accounting config -q
relay config -q
success=0;mutation=0
finish(){
 rc=$?
 trap - EXIT
 if [ "$success" = 0 ] && [ "$mutation" = 1 ];then
   set +e
   echo 'Upgrade unconfirmed; restoring original accounting/relay while retaining live spool.'
   bash "$src/rollback-billing-infrastructure.sh"
   exit "$rc"
 fi
}
trap finish EXIT
mutation=1
# Existing named spool and credential mounts are inherited from the frozen
# Compose configuration. The new receiver index is additive.
accounting up -d --no-build --force-recreate receiver worker
pid=$(docker inspect -f '{{.State.Pid}}' wg-easy)
for _ in $(seq 1 20);do
 if nsenter -t "$pid" -n ss -H -lun 'sport = :1813' | grep -Fq '10.8.0.1:1813';then break;fi
 sleep 1
done
nsenter -t "$pid" -n ss -H -lun 'sport = :1813' | grep -Fq '10.8.0.1:1813'
docker exec swiftbridge-accounting-worker-1 python3 /app/spool.py status
install -d -m 0770 -o root -g 65532 "$wake"
install -m 0644 "$src/managed_relay.py" "$relay_dir/managed_relay.py"
relay up -d --no-build --force-recreate managed-router-relay
for _ in $(seq 1 15);do
 if docker exec swiftbridge-managed-gateway ss -H -ltn 'sport = :18730' | grep -Fq '10.42.43.42:18730';then break;fi
 sleep 1
done
docker exec swiftbridge-managed-gateway ss -H -ltn 'sport = :18730' | grep -Fq '10.42.43.42:18730'
python3 - "$relay_dir/secrets/relay-grant" "$wake" <<'PY'
import base64,hmac,json,pathlib,secrets,socket,sys,time
secret=base64.b64decode(pathlib.Path(sys.argv[1]).read_text().strip(),validate=True)
wake=pathlib.Path(sys.argv[2]);binding=secrets.token_hex(12)
def send(raw):
    with socket.create_connection(("10.42.43.42",18730),timeout=5) as sock:
        sock.settimeout(5);sock.sendall(raw)
        try:return sock.recv(16)
        except ConnectionResetError:return b""
assert send(b"RADIUSWAKE1 invalid.invalid\n")==b""
b64=lambda raw:base64.urlsafe_b64encode(raw).rstrip(b"=")
body=b64(json.dumps({"v":1,"bindingId":binding,"nonce":secrets.token_hex(16),"exp":int(time.time())+20},separators=(",",":")).encode())
ticket=b"RADIUSWAKE1 "+body+b"."+b64(hmac.digest(secret,b"swiftbridge-radius-wake-v1:"+body,"sha256"))+b"\n"
assert send(ticket)==b"OK\n" and (wake/binding).is_file()
assert send(ticket)==b""
(wake/binding).unlink()
print("PASS: separate signed RADIUS wake accepted; forged/replayed wakes rejected")
PY
[ "$(docker inspect -f '{{.State.Health.Status}}' wg-easy)" = healthy ]
[ "$(docker inspect -f '{{.State.Health.Status}}' swiftbridge-managed-gateway)" = healthy ]
systemctl is-active --quiet swiftbridge-managed-enrollment.service
systemctl is-active --quiet swiftbridge-managed-peer-observer.service
nsenter -t "$pid" -n ss -H -lun 'sport = :1812' | grep -Fq '10.8.0.1:1812'
nsenter -t "$pid" -n ss -H -lun 'sport = :1813' | grep -Fq '10.8.0.1:1813'
touch "$base/applied"
success=1
echo 'CONTROLLED BILLING INFRASTRUCTURE READY; existing lab auth unchanged.'
echo 'No real subscriber or router settings changed. No billing authorization activated.'
