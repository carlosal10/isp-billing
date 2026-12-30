#!/usr/bin/env bash
# Separate explicit switch after private gateway readiness. No tenant binding
# is enabled here. The exact original auth container is retained for rollback.
set -euo pipefail
umask 077
base=/opt/swiftbridge-radius-lifecycle;src="$base/source"
[ "$(id -u)" = 0 ] && [ "$#" = 1 ] && [ "$1" = SWITCH-CONTROLLED-AUTH ] || { echo 'Explicit controlled authorization switch required';exit 1; }
[ -f "$base/gateway-staged" ] && [ -f "$base/applied" ] && [ ! -e "$base/auth-switched" ]
# The platform permits activation only within 600 seconds of a readiness
# receipt. Reserve at least two minutes for the listener switch plus review.
probe_age=$(( $(date +%s) - $(stat -c %Y "$base/gateway-staged") ))
[ "$probe_age" -ge 0 ] && [ "$probe_age" -le 480 ] || { echo 'Gateway readiness expired; repeat the disabled-binding probe first';exit 1; }
[ "$(docker inspect -f '{{.State.Health.Status}}' wg-easy)" = healthy ]
[ "$(docker inspect -f '{{.State.Running}}' swiftbridge-production-radius-auth-1)" = true ]
[ -z "$(docker ps -aq --filter label=com.docker.compose.project=swiftbridge-radius-billing)" ]
pid=$(docker inspect -f '{{.State.Pid}}' wg-easy)
nsenter -t "$pid" -n ss -H -lun 'sport = :1812' | grep -Fq '10.8.0.1:1812'
nsenter -t "$pid" -n ss -H -lun 'sport = :1813' | grep -Fq '10.8.0.1:1813'
compose(){ docker compose --env-file "$base/runtime.env" -f "$src/compose.billing-controlled.yml" -f "$base/staged-images.yml" -p swiftbridge-radius-billing "$@"; }
compose config -q
success=0;mutated=0
rollback(){
 rc=$?
 trap - EXIT
 if [ "$success" = 0 ] && [ "$mutated" = 1 ];then
   set +e
   compose down
   docker start swiftbridge-production-radius-auth-1
   echo 'New billing auth stopped and original lab auth restarted; inspect before retry.'
   exit "$rc"
 fi
}
trap rollback EXIT
mutated=1
docker stop swiftbridge-production-radius-auth-1 >/dev/null
[ -z "$(nsenter -t "$pid" -n ss -H -lun 'sport = :1812')" ]
compose up -d --no-build auth agent
cid=$(compose ps -q auth)
for _ in $(seq 1 25);do
 if docker logs "$cid" 2>&1 | grep -q 'Ready to process requests';then break;fi
 sleep 1
done
docker logs "$cid" 2>&1 | grep -q 'Ready to process requests'
[ -z "$(docker port "$cid")" ]
nsenter -t "$pid" -n ss -H -lun 'sport = :1812' | grep -Fq '10.8.0.1:1812'
nsenter -t "$pid" -n ss -H -lun 'sport = :1813' | grep -Fq '10.8.0.1:1813'
for svc in swiftbridge-accounting-receiver-1 swiftbridge-accounting-worker-1;do [ "$(docker inspect -f '{{.State.Running}}' "$svc")" = true ];done
[ "$(docker inspect -f '{{.State.Health.Status}}' wg-easy)" = healthy ]
[ "$(docker inspect -f '{{.State.Running}}' "$(compose ps -q agent)")" = true ]
touch "$base/auth-switched"
success=1
echo 'CONTROLLED BILLING AUTH LISTENER AND AGENT RUNNING'
echo 'Original lab authorization container retained, not deleted. Binding activation is a separate platform decision.'
