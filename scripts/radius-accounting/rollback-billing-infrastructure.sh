#!/usr/bin/env bash
# Restore exact prior images and relay source. Never restore the older SQLite
# snapshot automatically: the current spool can contain newer accounting.
set -euo pipefail
umask 077
base=/opt/swiftbridge-radius-lifecycle
backup="$base/rollback"
[ "$(id -u)" = 0 ] && [ -f "$backup/manifest.json" ]
[ ! -e "$base/auth-switched" ] || { echo 'Billing auth switch already performed; use separate pre-activation or live rollback workflow';exit 1; }
[ -f "$backup/accounting-original.json" ] && [ -f "$backup/accounting-rollback.json" ]
[ -f "$backup/relay-original.json" ] && [ -f "$backup/managed_relay.py.original" ]
[ -z "$(docker exec swiftbridge-managed-gateway wg show sbwg-managed peers)" ] || { echo 'Managed peers exist; stop for operator review'; exit 1; }
[ "$(docker inspect -f '{{.State.Health.Status}}' wg-easy)" = healthy ]
accounting_dir=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["accountingCompose"]["workingDir"])' "$backup/manifest.json")
relay_dir=/opt/swiftbridge-managed-gateway/relay
docker compose --project-directory "$accounting_dir" -p swiftbridge-accounting -f "$backup/accounting-original.json" -f "$backup/accounting-rollback.json" config -q
docker compose --project-directory "$relay_dir" -p swiftbridge-managed-relay -f "$backup/relay-original.json" -f "$backup/relay-image.json" config -q
# Existing accounting volume is preserved. Never run down -v or delete a peer.
docker compose --project-directory "$accounting_dir" -p swiftbridge-accounting -f "$backup/accounting-original.json" -f "$backup/accounting-rollback.json" up -d --no-build --force-recreate receiver worker
install -m 0644 "$backup/managed_relay.py.original" "$relay_dir/managed_relay.py"
docker compose --project-directory "$relay_dir" -p swiftbridge-managed-relay -f "$backup/relay-original.json" -f "$backup/relay-image.json" up -d --no-build --force-recreate managed-router-relay
pid=$(docker inspect -f '{{.State.Pid}}' wg-easy)
for _ in $(seq 1 20); do
  if nsenter -t "$pid" -n ss -H -lun 'sport = :1813' | grep -Fq '10.8.0.1:1813';then break;fi
  sleep 1
done
nsenter -t "$pid" -n ss -H -lun 'sport = :1812' | grep -Fq '10.8.0.1:1812'
nsenter -t "$pid" -n ss -H -lun 'sport = :1813' | grep -Fq '10.8.0.1:1813'
for svc in swiftbridge-accounting-receiver-1 swiftbridge-accounting-worker-1 swiftbridge-production-radius-auth-1 swiftbridge-managed-relay-managed-router-relay-1;do
 [ "$(docker inspect -f '{{.State.Running}}' "$svc")" = true ]
done
docker exec swiftbridge-accounting-worker-1 python3 /app/spool.py status
docker exec swiftbridge-managed-gateway ss -H -ltn 'sport = :18730' | grep -Fq '10.42.43.42:18730'
echo 'Original accounting and managed relay restored; current spool preserved.'
