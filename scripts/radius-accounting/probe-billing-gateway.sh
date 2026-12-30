#!/usr/bin/env bash
# Repeat the readiness proof without re-entering or disclosing credentials.
set -euo pipefail
umask 077
base=/opt/swiftbridge-radius-lifecycle;src="$base/source"
[ "$(id -u)" = 0 ] && [ -f "$base/runtime.env" ] && [ -f "$base/staged-images.yml" ] && [ -f "$base/applied" ]
compose(){ docker compose --env-file "$base/runtime.env" -f "$src/compose.billing-controlled.yml" -f "$base/staged-images.yml" -p swiftbridge-radius-billing "$@"; }
old_running=$(docker inspect -f '{{.State.Running}}' swiftbridge-production-radius-auth-1)
if [ -f "$base/auth-switched" ];then
 # The original readiness proof can expire between the approved switch
 # and activation. Re-prove readiness only while the cache is still empty,
 # the old listener is stopped, and the controlled services are running.
 [ -f "$base/gateway-staged" ] && [ "$old_running" = false ]
 [ -d "$base/billing-state/policies" ] && [ ! -L "$base/billing-state/policies" ]
 imported=$(find "$base/billing-state/policies" -maxdepth 1 -type f -name '*.enc' -print -quit)
 [ -z "$imported" ] || { echo 'Billing policy already imported; readiness refresh is not pre-activation recovery';exit 1; }
 for svc in auth agent;do
   cid=$(compose ps -q "$svc")
   [ -n "$cid" ] && [ "$(docker inspect -f '{{.State.Running}}' "$cid")" = true ] || { echo 'Controlled service not running; stop and inspect';exit 1; }
 done
else
 [ "$old_running" = true ] || { echo 'Expected original lab listener to be running';exit 1; }
fi
compose config -q
compose run --rm --no-deps agent /private/gateway.json /config/auth-state /config/receiver.json /var/lib/swiftbridge-accounting/queue.sqlite3 /wake --probe-only
touch "$base/gateway-staged"
echo 'PRIVATE BILLING GATEWAY STAGED; AUTHORIZATION STILL DISABLED'
