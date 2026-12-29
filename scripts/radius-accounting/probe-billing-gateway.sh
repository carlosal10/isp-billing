#!/usr/bin/env bash
# Repeat the readiness proof without re-entering or disclosing credentials.
set -euo pipefail
umask 077
base=/opt/swiftbridge-radius-lifecycle;src="$base/source"
[ "$(id -u)" = 0 ] && [ -f "$base/runtime.env" ] && [ -f "$base/staged-images.yml" ] && [ -f "$base/applied" ]
[ "$(docker inspect -f '{{.State.Running}}' swiftbridge-production-radius-auth-1)" = true ]
compose(){ docker compose --env-file "$base/runtime.env" -f "$src/compose.billing-controlled.yml" -f "$base/staged-images.yml" -p swiftbridge-radius-billing "$@"; }
compose config -q
compose run --rm --no-deps agent /private/gateway.json /config/auth-state /config/receiver.json /var/lib/swiftbridge-accounting/queue.sqlite3 /wake --probe-only
touch "$base/gateway-staged"
echo 'PRIVATE BILLING GATEWAY STAGED; AUTHORIZATION STILL DISABLED'
