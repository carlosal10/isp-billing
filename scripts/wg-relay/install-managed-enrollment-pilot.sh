#!/usr/bin/env bash
# Install the permanent peer agent service, start one bounded acceptance run.
# No automatic boot startup until an always-on hosting budget is approved.
set -euo pipefail
umask 077
base=/opt/swiftbridge-managed-gateway
dest="$base/relay"
state="$dest/peer-state"
unit=swiftbridge-managed-enrollment.service
unit_path="/etc/systemd/system/$unit"
src="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
[ "$(id -u)" = 0 ] || { echo "Run as root"; exit 1; }
[ "$(docker inspect --format '{{.State.Health.Status}}' swiftbridge-managed-gateway)" = healthy ]
systemctl is-active --quiet swiftbridge-managed-peer-observer.service
[ -e "$dest/secrets/gateway-token" ] && [ ! -e "$unit_path" ] && [ ! -e "$state" ]
if systemctl cat "$unit" >/dev/null 2>&1; then echo "Peer lifecycle service already exists; inspect before retrying"; exit 1; fi
hub="$(cat "$base/config/hub.pub")"
[ "$hub" = "$(docker exec swiftbridge-managed-gateway wg show sbwg-managed public-key)" ]
[ -z "$(docker exec swiftbridge-managed-gateway wg show sbwg-managed peers)" ]
python3 -B -m unittest discover -s "$src" -p 'test_enrollment_agent.py' -v
mkdir -m 0700 "$state"
install -m 0700 "$src/enrollment_agent.py" "$dest/enrollment_agent.py"
args=(--api https://isp-billing-server.onrender.com --token-file "$dest/secrets/gateway-token" --container swiftbridge-managed-gateway --interface sbwg-managed --hub-key "$hub" --subnet 10.77.0.0/24 --hub-address 10.77.0.1 --state "$state/owned-peers.json")
plan=$(python3 "$dest/enrollment_agent.py" "${args[@]}")
printf '%s\n' "$plan"
[ "$plan" = 'Managed peer plan: 0 add, 0 remove' ] || { echo "Expected zero approved peers for initial startup; stop"; exit 1; }
cat > "$unit_path" <<UNIT
[Unit]
Description=SwiftBridge platform-managed WireGuard approved peer reconciliation (bounded pilot)
After=docker.service swiftbridge-managed-peer-observer.service
Requires=docker.service swiftbridge-managed-peer-observer.service
[Service]
Type=simple
ExecStart=/usr/bin/python3 $dest/enrollment_agent.py --api https://isp-billing-server.onrender.com --token-file $dest/secrets/gateway-token --container swiftbridge-managed-gateway --interface sbwg-managed --hub-key $hub --subnet 10.77.0.0/24 --hub-address 10.77.0.1 --state $state/owned-peers.json --apply --watch
Restart=no
RuntimeMaxSec=1h
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict
ReadWritePaths=$state
[Install]
WantedBy=multi-user.target
UNIT
chmod 0644 "$unit_path"
systemd-analyze verify "$unit_path"
systemctl daemon-reload
# Deliberately start, not enable: this is a one-hour bounded production-path pilot.
systemctl start "$unit"
for n in $(seq 1 15); do
  if journalctl -u "$unit" --since '1 minute ago' --no-pager -o cat | grep -Fq 'Managed peer plan: 0 add, 0 remove'; then break; fi
  sleep 2
done
if ! systemctl is-active --quiet "$unit" || ! journalctl -u "$unit" --since '1 minute ago' --no-pager -o cat | grep -Fq 'Managed peer plan: 0 add, 0 remove'; then
  systemctl stop "$unit"
  journalctl -u "$unit" --since '1 minute ago' --no-pager -n 10
  echo "Agent verification failed; agent stopped. State retained for inspection."; exit 1
fi
echo "APPROVED PEER PROVISIONING PILOT ACTIVE"
systemctl show "$unit" --property=ActiveState,SubState,UnitFileState,RuntimeMaxUSec
journalctl -u "$unit" --since '1 minute ago' --no-pager -n 8
echo "No boot activation. Agent auto-stops after one hour; existing gateway untouched."
