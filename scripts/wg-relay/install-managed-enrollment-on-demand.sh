#!/usr/bin/env bash
# Upgrade the empty, already accepted managed hub; do not modify wg-easy or SSH.
set -euo pipefail
umask 077
base=/opt/swiftbridge-managed-gateway
dest="$base/relay"
state="$dest/peer-state"
wake="$dest/enrollment-wake"
unit=swiftbridge-managed-enrollment.service
unit_path="/etc/systemd/system/$unit"
src="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
container=swiftbridge-managed-gateway
project=swiftbridge-managed-relay
[ "$(id -u)" = 0 ]
[ "$(docker inspect --format '{{.State.Health.Status}}' "$container")" = healthy ]
[ "$(docker inspect --format '{{.State.Health.Status}}' wg-easy)" = healthy ]
systemctl is-active --quiet swiftbridge-managed-peer-observer.service
[ "$(systemctl show "$unit" -p ActiveState --value)" = inactive ]
[ "$(systemctl show "$unit" -p UnitFileState --value)" = disabled ]
[ "$(systemctl show "$unit" -p RuntimeMaxUSec --value)" = 1h ]
[ -z "$(docker exec "$container" wg show sbwg-managed peers)" ]
[ -f "$unit_path" ] && [ -d "$state" ] && [ ! -e "$wake" ] && [ ! -e "$dest/compose.managed.wake.yml" ]
hub="$(cat "$base/config/hub.pub")"
[ "$hub" = "$(docker exec "$container" wg show sbwg-managed public-key)" ]
python3 - "$state/owned-peers.json" "$hub" <<'PY'
import json,sys,pathlib
p=pathlib.Path(sys.argv[1])
if p.exists():
    d=json.loads(p.read_text())
    assert d.get('hub')==sys.argv[2] and d.get('interface')=='sbwg-managed' and d.get('owned')=={}, 'Unexpected existing ownership; stop'
PY
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s "$src" -p 'test_*.py'
args=(--api https://isp-billing-server.onrender.com --token-file "$dest/secrets/gateway-token" --container "$container" --interface sbwg-managed --hub-key "$hub" --subnet 10.77.0.0/24 --hub-address 10.77.0.1 --state "$state/owned-peers.json")
plan=$(python3 "$src/enrollment_agent.py" "${args[@]}")
[ "$plan" = 'Managed peer plan: 0 add, 0 remove' ] || { echo 'Desired peers not empty; stop'; exit 1; }
backup=$(mktemp -d "$dest/on-demand-rollback.XXXXXX")
cp -p "$dest/managed_relay.py" "$dest/enrollment_agent.py" "$unit_path" "$backup/"
old_compose(){ docker compose --env-file "$dest/relay.env" -f "$dest/compose.managed.yml" -p "$project" "$@"; }
new_compose(){ docker compose --env-file "$dest/relay.env" -f "$dest/compose.managed.yml" -f "$dest/compose.managed.wake.yml" -p "$project" "$@"; }
success=0
rollback(){
 rc=$?
 trap - EXIT
 if [ "$success" = 0 ]; then
   set +e
   echo 'Upgrade incomplete; stopping enrollment and restoring the previous managed relay.'
   systemctl disable --now "$unit"
   if [ -n "$(docker exec "$container" wg show sbwg-managed peers)" ]; then
     echo 'Unexpected peer appeared; preserve infrastructure and state for review.'; exit 1
   fi
   cp -p "$backup/managed_relay.py" "$backup/enrollment_agent.py" "$dest/"
   cp -p "$backup/$unit" "$unit_path"
   systemctl daemon-reload
   old_compose up -d --force-recreate managed-router-relay
   rm -f "$dest/compose.managed.wake.yml"
   # Preserve any unconsumed wake marker for inspection, not automatic mutation.
   echo "Rollback files preserved at $backup; inspect gateway before retry."
   exit "$rc"
 fi
}
trap rollback EXIT
install -d -m 0770 -o root -g 65532 "$wake"
install -m 0644 "$src/managed_relay.py" "$src/compose.managed.wake.yml" "$dest/"
install -m 0700 "$src/enrollment_agent.py" "$dest/"
new_compose config -q
new_compose up -d --force-recreate managed-router-relay
for _ in $(seq 1 12); do
  if docker exec "$container" ss -H -ltn 'sport = :18730' | grep -Fq '10.42.43.42:18730'; then break; fi
  sleep 1
done
[ -z "$(docker port "$(new_compose ps -q managed-router-relay)")" ]
python3 - "$dest/secrets/relay-grant" "$wake/pending" <<'PY'
import base64, hashlib, hmac, json, pathlib, secrets, socket, sys, time
secret=base64.b64decode(pathlib.Path(sys.argv[1]).read_text().strip(),validate=True)
marker=pathlib.Path(sys.argv[2])
def send(message):
    with socket.create_connection(("10.42.43.42",18730),timeout=5) as s:
        s.settimeout(5);s.sendall(message)
        try: return s.recv(64)
        except ConnectionResetError: return b""
assert not marker.exists()
assert send(b"WAKE1 invalid.invalid\n")==b""
assert not marker.exists(), "Unauthorized wake created a marker"
p={"v":1,"exp":int(time.time())+20,"nonce":secrets.token_hex(16)}
b64=lambda b:base64.urlsafe_b64encode(b).rstrip(b"=")
body=b64(json.dumps(p,separators=(",",":")).encode())
sig=b64(hmac.new(secret,b"swiftbridge-managed-wake-v1:"+body,hashlib.sha256).digest())
ticket=b"WAKE1 "+body+b"."+sig+b"\n"
assert send(ticket)==b"OK\n" and marker.exists(), "Valid wake failed"
assert send(ticket)==b"", "Replay accepted"
print("PASS: signed local wake queued; forged and replayed wakes denied")
PY
cat > "$unit_path" <<UNIT
[Unit]
Description=SwiftBridge event-driven approved WireGuard peer reconciliation
After=docker.service swiftbridge-managed-peer-observer.service
Requires=docker.service swiftbridge-managed-peer-observer.service
StartLimitIntervalSec=600
StartLimitBurst=3
[Service]
Type=simple
ExecStart=/usr/bin/python3 $dest/enrollment_agent.py --api https://isp-billing-server.onrender.com --token-file $dest/secrets/gateway-token --container $container --interface sbwg-managed --hub-key $hub --subnet 10.77.0.0/24 --hub-address 10.77.0.1 --state $state/owned-peers.json --apply --event-driven --wake-dir $wake --snapshot-file $dest/snapshot/peers.json --fallback-seconds 43200
Restart=on-failure
RestartSec=30
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict
ReadWritePaths=$state $wake
[Install]
WantedBy=multi-user.target
UNIT
chmod 0644 "$unit_path"
systemd-analyze verify "$unit_path"
systemctl daemon-reload
systemctl enable --now "$unit"
invocation="$(systemctl show "$unit" -p InvocationID --value)"
[ -n "$invocation" ]
for _ in $(seq 1 25); do
  if journalctl "_SYSTEMD_INVOCATION_ID=$invocation" --no-pager -o cat | grep -Fq 'Managed peer plan: 0 add, 0 remove' && [ ! -e "$wake/pending" ]; then break; fi
  sleep 1
done
systemctl is-active --quiet "$unit"
systemctl is-enabled --quiet "$unit"
journalctl "_SYSTEMD_INVOCATION_ID=$invocation" --no-pager -o cat | grep -Fq 'Managed enrollment event-driven; no idle cloud polling'
journalctl "_SYSTEMD_INVOCATION_ID=$invocation" --no-pager -o cat | grep -Fq 'Managed peer plan: 0 add, 0 remove'
[ ! -e "$wake/pending" ]
[ -z "$(docker exec "$container" wg show sbwg-managed peers)" ]
[ "$(docker inspect --format '{{.State.Health.Status}}' wg-easy)" = healthy ]
success=1
echo 'PERMANENT EVENT-DRIVEN ENROLLMENT READY'
echo "Rollback snapshot: $backup"
systemctl show "$unit" -p ActiveState -p UnitFileState -p RuntimeMaxUSec
echo 'No credentials, new public ports, router additions or legacy services changed.'
