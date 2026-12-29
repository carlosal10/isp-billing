#!/usr/bin/env bash
# Installs the private relay and read-only peer observer on the dedicated hub.
# No SSH configuration changes, peer mutations, or Render changes.
set -euo pipefail
umask 077
base=/opt/swiftbridge-managed-gateway
dest="$base/relay"
source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
unit=swiftbridge-managed-peer-observer.service
unit_path="/etc/systemd/system/$unit"
project=swiftbridge-managed-relay
container=swiftbridge-managed-gateway
[ "$(id -u)" = 0 ] || { echo "Run as root"; exit 1; }
[ -e "$base/config/hub.pub" ] && [ "$(docker inspect --format '{{.State.Health.Status}}' "$container")" = healthy ]
[ "$(docker inspect --format '{{(index .NetworkSettings.Networks "swiftbridge-managed-bridge").IPAddress}}' "$container")" = 10.42.43.42 ]
[ "$(docker exec "$container" wg show sbwg-managed public-key)" = "$(cat "$base/config/hub.pub")" ]
[ -z "$(docker exec "$container" wg show sbwg-managed peers)" ] || { echo "Gateway already has peers; review before initial installation"; exit 1; }
[ ! -e "$dest" ] && [ ! -e "$unit_path" ] || { echo "Managed relay files already exist; stop"; exit 1; }
if systemctl cat "$unit" >/dev/null 2>&1 || [ -n "$(docker ps -aq --filter label=com.docker.compose.project="$project")" ]; then
  echo "Managed relay service already exists; stop"; exit 1
fi
mkdir -m 0700 "$dest"
success=0
compose() { docker compose --env-file "$dest/relay.env" -f "$dest/compose.managed.yml" -p "$project" "$@"; }
cleanup() {
  rc=$?
  trap - EXIT
  if [ "$success" = 0 ]; then
    set +e
    echo "Setup incomplete; removing only the new managed relay and observer"
    [ ! -f "$dest/relay.env" ] || compose down
    if [ -f "$unit_path" ]; then
      systemctl disable --now "$unit"
      rm -f -- "$unit_path"
      systemctl daemon-reload
    fi
    if [ -z "$(docker ps -aq --filter label=com.docker.compose.project="$project")" ]; then rm -rf -- "$dest"; fi
    exit "$rc"
  fi
}
trap cleanup EXIT
install -m 0644 "$source_dir/managed_relay.py" "$source_dir/relay.py" "$source_dir/compose.managed.yml" "$dest/"
install -m 0700 "$source_dir/snapshot_peers.py" "$source_dir/enrollment_agent.py" "$dest/"
mkdir -m 0755 "$dest/snapshot"
mkdir -m 0700 "$dest/secrets"
python3 - "$dest/secrets" <<'PY'
import base64, pathlib, secrets, sys, os
p=pathlib.Path(sys.argv[1])
for name in ("relay-grant", "gateway-token"):
    with (p/name).open("x") as f:
        f.write(base64.b64encode(secrets.token_bytes(32)).decode()+"\n")
os.chown(p/"relay-grant",0,65532)
os.chmod(p/"relay-grant",0o640)
os.chmod(p/"gateway-token",0o600)
PY
cat > "$dest/relay.env" <<'ENV'
WG_MANAGED_WG_CONTAINER=swiftbridge-managed-gateway
WG_RELAY_BIND=10.42.43.42
WG_RELAY_ALLOWED_SOURCE=10.42.43.1
WG_MANAGED_RELAY_PORT=18730
WG_MANAGED_TUNNEL_CIDR=10.77.0.0/24
WG_MANAGED_TUNNEL_HUB_IP=10.77.0.1
WG_MANAGED_SNAPSHOT_DIR=/opt/swiftbridge-managed-gateway/relay/snapshot
WG_MANAGED_RELAY_SECRET_PATH=/opt/swiftbridge-managed-gateway/relay/secrets/relay-grant
ENV
cat > "$unit_path" <<'UNIT'
[Unit]
Description=SwiftBridge dedicated managed WireGuard peer observer
After=docker.service
Requires=docker.service
[Service]
Type=simple
ExecStart=/usr/bin/python3 /opt/swiftbridge-managed-gateway/relay/snapshot_peers.py --container swiftbridge-managed-gateway --interface sbwg-managed --output /opt/swiftbridge-managed-gateway/relay/snapshot/peers.json --watch
Restart=always
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict
ReadWritePaths=/opt/swiftbridge-managed-gateway/relay/snapshot
[Install]
WantedBy=multi-user.target
UNIT
# Capture an initial successful snapshot; the watcher then refreshes it.
python3 "$dest/snapshot_peers.py" --container "$container" --interface sbwg-managed --output "$dest/snapshot/peers.json"
systemctl daemon-reload
systemctl enable --now "$unit"
systemctl is-active --quiet "$unit"
compose config -q
compose up -d
cid=$(compose ps -q managed-router-relay)
[ -n "$cid" ]
for i in $(seq 1 15); do
  if docker exec "$container" ss -H -ltn 'sport = :18730' | grep -Fq '10.42.43.42:18730'; then break; fi
  sleep 2
done
docker exec "$container" ss -H -ltn 'sport = :18730' | grep -F '10.42.43.42:18730'
[ "$(docker inspect --format '{{.State.Running}}' "$cid")" = true ]
[ -z "$(docker port "$cid")" ]
python3 - "$dest/snapshot/peers.json" <<'PY'
import json,socket,sys,time
with open(sys.argv[1]) as f: data=json.load(f)
assert 0<=int(time.time())-data["observedAt"]<=15, "stale snapshot"
assert data["peers"]=={}, "unexpected peer enrollment"
with socket.create_connection(("10.42.43.42",18730),timeout=5) as s:
    s.settimeout(5)
    s.sendall(b"invalid-grant\n")
    try: answer=s.recv(64)
    except ConnectionResetError: answer=b""
    assert answer==b"", "Invalid grant was not rejected"
print("PASS: private relay closes an invalid grant, and peer snapshot is fresh and empty")
PY
[ "$(docker inspect --format '{{.State.Health.Status}}' wg-easy)" = healthy ]
success=1
echo "MANAGED RELAY AND OBSERVER READY"
echo "Two independent secrets generated locally; neither has been printed."
compose ps
systemctl is-active "$unit"
docker ps --format 'table {{.Names}}\t{{.Status}}'
free -m
