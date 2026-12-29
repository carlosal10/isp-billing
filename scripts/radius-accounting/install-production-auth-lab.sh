#!/usr/bin/env bash
# Explicitly Tenda-only. Does not alter live PPP secrets or accounting services.
set -euo pipefail
umask 077
[ "$(id -u)" = 0 ] || { echo 'Run as root'; exit 1; }
[ "$#" -eq 2 ] || { echo 'Supply exact tenant ID and router ID'; exit 1; }
tenant="$1"; router="$2"
[[ "$tenant" =~ ^[a-f0-9]{24}$ && "$router" =~ ^[a-f0-9]{24}$ ]]
dest=/opt/swiftbridge-production-radius
src="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
project=swiftbridge-production-radius
[ ! -e "$dest" ] || { echo 'Existing authorization installation; inspect before retry'; exit 1; }
[ "$(docker inspect -f '{{.State.Health.Status}}' wg-easy)" = healthy ]
for service in swiftbridge-accounting-receiver-1 swiftbridge-accounting-worker-1; do
  [ "$(docker inspect -f '{{.State.Running}}' "$service")" = true ]
done
[ -z "$(docker ps -aq --filter label=com.docker.compose.project="$project")" ]
available=$(awk '/MemAvailable:/{print int($2/1024)}' /proc/meminfo)
[ "$available" -ge 250 ] || { echo 'Insufficient available RAM; stop'; exit 1; }
pid=$(docker inspect -f '{{.State.Pid}}' wg-easy)
nsenter -t "$pid" -n ss -H -lun 'sport = :1812' | grep -q . && { echo 'UDP 1812 already occupied; stop'; exit 1; }
nsenter -t "$pid" -n ss -H -lun 'sport = :1813' | grep -Fq '10.8.0.1:1813'
receiver=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/config/receiver.json"}}{{.Source}}{{end}}{{end}}' swiftbridge-accounting-receiver-1)
[ -f "$receiver" ] && [ ! -L "$receiver" ] && [ "$(stat -c %u "$receiver")" = 0 ]
python3 - "$receiver" "$router" <<'PY'
import json,sys
r=json.load(open(sys.argv[1]))
assert r["bindHost"]=="10.8.0.1"
assert sum(x["routerId"]==sys.argv[2] for x in r["routers"])==1
print("PASS: exact NAS already registered with existing accounting service")
PY
install -d -m 0700 "$dest" "$dest/state"
install -m 0644 "$src"/{spool.py,production_auth.py,billing_cache.py,Dockerfile.production-auth,compose.production-auth.yml} "$dest/"
printf 'SWIFTBRIDGE_RECEIVER_CONFIG=%s\nSWIFTBRIDGE_AUTH_STATE=%s\n' "$receiver" "$dest/state" > "$dest/runtime.env"
compose(){ docker compose --env-file "$dest/runtime.env" -f "$dest/compose.production-auth.yml" -p "$project" "$@"; }
success=0
finish(){
 rc=$?
 trap - EXIT
 if [ "$success" = 0 ]; then
   set +e
   compose down
   echo 'Authorization setup stopped. Only the new auth container was removed; private state retained for review.'
   exit "$rc"
 fi
}
trap finish EXIT
compose config -q
compose build auth
image=swiftbridge-production-radius-auth:controlled
docker image inspect "$image" >/dev/null
docker run --rm --network none \
  -v "$receiver:/config/receiver.json:ro" -v "$dest/state:/config/auth-state" \
  "$image" init-lab /config/receiver.json /config/auth-state "$tenant" "$router" billing-lab-tenda-profile
compose up -d auth
cid=$(compose ps -q auth)
[ -n "$cid" ]
for _ in $(seq 1 20); do
  if docker logs "$cid" 2>&1 | grep -q 'Ready to process requests'; then break; fi
  sleep 1
done
docker logs "$cid" 2>&1 | grep -q 'Ready to process requests'
nsenter -t "$pid" -n ss -H -lun 'sport = :1812' | grep -Fq '10.8.0.1:1812'
nsenter -t "$pid" -n ss -H -lun 'sport = :1813' | grep -Fq '10.8.0.1:1813'
[ -z "$(docker port "$cid")" ]
for service in swiftbridge-accounting-receiver-1 swiftbridge-accounting-worker-1; do
  [ "$(docker inspect -f '{{.State.Running}}' "$service")" = true ]
done
[ "$(docker inspect -f '{{.State.Health.Status}}' wg-easy)" = healthy ]
success=1
echo 'Tenda-only permanent authorization service ready.'
echo 'Only the encrypted Tenda lab authorization exists. No real subscriber, router or accounting config changed.'
echo 'Use the separate show-lab command to display the local credentials privately.'
