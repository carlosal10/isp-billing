#!/usr/bin/env bash
# Pre-activation rollback ONLY. A live binding/customer requires separate
# failover/revocation and cannot blindly be switched back to lab auth.
set -euo pipefail
umask 077
base=/opt/swiftbridge-radius-lifecycle;src="$base/source"
[ "$(id -u)" = 0 ] && [ "$#" = 1 ] && [ "$1" = PRE-ACTIVATION-ROLLBACK ] || { echo 'Explicit pre-activation rollback required';exit 1; }
[ -f "$base/auth-switched" ]
[ -z "$(find "$base/billing-state/policies" -maxdepth 1 -type f -name '*.enc' -print -quit)" ] || { echo 'Billing policy was previously imported; stop for separate live rollback approval';exit 1; }
compose(){ docker compose --env-file "$base/runtime.env" -f "$src/compose.billing-controlled.yml" -f "$base/staged-images.yml" -p swiftbridge-radius-billing "$@"; }
compose down
docker start swiftbridge-production-radius-auth-1 >/dev/null
pid=$(docker inspect -f '{{.State.Pid}}' wg-easy)
for _ in $(seq 1 20);do
 if nsenter -t "$pid" -n ss -H -lun 'sport = :1812' | grep -Fq '10.8.0.1:1812';then break;fi
 sleep 1
done
nsenter -t "$pid" -n ss -H -lun 'sport = :1812' | grep -Fq '10.8.0.1:1812'
nsenter -t "$pid" -n ss -H -lun 'sport = :1813' | grep -Fq '10.8.0.1:1813'
rm -- "$base/auth-switched"
echo 'Pre-activation original lab listener restored; billing state retained privately.'
