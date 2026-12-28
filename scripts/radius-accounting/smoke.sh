#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
tmp="$(mktemp -d)"
name="swiftbridge-radius-ci-$$"
image="swiftbridge-radius-ci:local"
vol="swiftbridge-radius-ci-$$"
cleanup(){ rc=$?; if ((rc != 0)); then docker logs "$name" 2>&1 || true; fi; docker rm -f "$name" >/dev/null 2>&1 || true; docker volume rm "$vol" >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT
secret="$(python3 -c 'import secrets;print(secrets.token_hex(24))')"
python3 - "$tmp/receiver.json" "$secret" <<'PY'
import json,sys
with open(sys.argv[1],'w') as f:
    json.dump({'bindHost':'127.0.0.1','routers':[{'sourceIp':'127.0.0.1','routerId':'0123456789abcdef01234567','radiusSecret':sys.argv[2]}]},f)
PY
chmod 600 "$tmp/receiver.json"
docker build -t "$image" .
docker volume create "$vol" >/dev/null
docker run -d --network none --name "$name" -v "$tmp/receiver.json:/config/receiver.json:ro" -v "$vol:/var/lib/swiftbridge-accounting" "$image" receiver /config/receiver.json --synthetic-debug >/dev/null
for i in $(seq 1 20); do
  if docker logs "$name" 2>&1 | grep -q 'Ready to process requests'; then break; fi
  if ! docker inspect "$name" --format '{{.State.Running}}' | grep -q true; then docker logs "$name"; exit 1; fi
  sleep 1
done
docker logs "$name" 2>&1 | grep -q 'Ready to process requests' || { docker logs "$name"; exit 1; }
packet='User-Name = "Test-Subscriber"
Acct-Status-Type = Interim-Update
Acct-Session-Id = "session-abc"
Acct-Session-Time = 300
Acct-Input-Octets = 5
Acct-Input-Gigawords = 2
Acct-Output-Octets = 7'
printf '%s\n' "$packet" | docker exec -i "$name" radclient -r 1 -t 3 127.0.0.1:1813 acct "$secret"
printf '%s\n' "$packet" | docker exec -i "$name" radclient -r 1 -t 3 127.0.0.1:1813 acct "$secret"
if printf '%s\n' "$packet" | docker exec -i "$name" radclient -r 1 -t 1 127.0.0.1:1813 acct "$(python3 -c 'import secrets;print(secrets.token_hex(24))')"; then
  echo 'Unexpected response to invalid authenticator'; exit 1
fi
if printf '%s\n' 'User-Name = "Invalid-Subscriber"' 'Acct-Status-Type = Interim-Update' 'Acct-Session-Id = "missing-counters"' 'Acct-Session-Time = 300' | docker exec -i "$name" radclient -r 1 -t 1 127.0.0.1:1813 acct "$secret"; then
  echo 'Invalid accounting packet was acknowledged'; exit 1
fi
docker exec "$name" python3 -c 'import json,sqlite3; c=sqlite3.connect("/var/lib/swiftbridge-accounting/queue.sqlite3"); rows=c.execute("select payload from packets where state=\x27pending\x27").fetchall(); assert len(rows)==1, rows; p=json.loads(rows[0][0]); assert p["username"]=="Test-Subscriber",p; assert p["uploadBytes"]=="8589934597" and p["downloadBytes"]=="7",p; print("RADIUS authenticated packet, 64-bit counters and durable dedup PASS")'
