#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
name="swiftbridge-pilot-auth-test-$$"
image="swiftbridge-pilot-auth-test:ci"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT
umask 077
python3 - "$tmp" <<'PY'
import json,secrets,sys,pathlib
p=pathlib.Path(sys.argv[1])
r={"bindHost":"127.0.0.1","routers":[{"routerId":"a"*24,"sourceIp":"127.0.0.1","radiusSecret":secrets.token_hex(32)}]}
a={"routerId":"a"*24,"username":"sb-pilot-"+secrets.token_hex(2),"password":"".join(secrets.choice("23456789ABCDEFGHJKLMNPQRSTUVWXYZ") for _ in range(16)),"profile":"test-profile"}
(p/"receiver.json").write_text(json.dumps(r))
(p/"pilot-auth.json").write_text(json.dumps(a))
PY
secret=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["routers"][0]["radiusSecret"])' "$tmp/receiver.json")
username=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["username"])' "$tmp/pilot-auth.json")
pass=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["password"])' "$tmp/pilot-auth.json")
docker build -t "$image" .
docker run -d --network none --name "$name" \
  -v "$tmp/receiver.json:/config/receiver.json:ro" \
  -v "$tmp/pilot-auth.json:/config/pilot-auth.json:ro" \
  --entrypoint /usr/bin/python3 "$image" /app/auth_pilot.py serve /config/receiver.json /config/pilot-auth.json >/dev/null
for i in $(seq 1 20); do
  if docker logs "$name" 2>&1 | grep -q 'Ready to process requests'; then break; fi
  sleep 1
done
docker logs "$name" 2>&1 | grep -q 'Ready to process requests' || { docker logs "$name"; exit 1; }
request() {
  local user=$1 pw=$2 attribute=$3 service=$4 key=$5
  printf 'User-Name = "%s"\n%s = "%s"\nService-Type = %s\nFramed-Protocol = PPP\nMessage-Authenticator = 0x00\n' "$user" "$attribute" "$pw" "$service" |
    docker exec -i "$name" radclient -b -x -r 1 -t 3 127.0.0.1:1812 auth "$key" 2>&1 || true
}
for method in User-Password CHAP-Password; do
  result=$(request "$username" "$pass" "$method" Framed-User "$secret")
  grep -q 'Received Access-Accept' <<<"$result" || { printf '%s\n' "$result"; exit 1; }
  grep -q 'Acct-Interim-Interval = 300' <<<"$result"
  grep -q 'Mikrotik-Group = "test-profile"' <<<"$result"
done
for scenario in wrong-password unknown-user wrong-service; do
  case "$scenario" in
    wrong-password) result=$(request "$username" "wrong" User-Password Framed-User "$secret");;
    unknown-user) result=$(request "not-a-pilot" "$pass" User-Password Framed-User "$secret");;
    wrong-service) result=$(request "$username" "$pass" User-Password Login-User "$secret");;
  esac
  grep -q 'Received Access-Reject' <<<"$result" || { printf '%s\n' "$result"; exit 1; }
done
wrong=$(request "$username" "$pass" User-Password Framed-User "$(printf '%064d' 0)")
! grep -q 'Received Access-Accept' <<<"$wrong"
echo "Pilot PAP/CHAP signed responses verified; incorrect password, username, service and shared secret denied."
