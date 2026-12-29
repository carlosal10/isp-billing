#!/usr/bin/env bash
# Isolated loopback auth only; no real accounts, database or external API access.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
name="swiftbridge-local-auth-ci-$$"
image="swiftbridge-local-auth:ci"
cleanup(){
  docker rm -f "$name" >/dev/null 2>&1 || true
  if [ -d "$tmp/auth-state" ]; then
    docker run --rm --network none -v "$tmp:/fixture" --entrypoint /bin/sh "$image" -c 'rm -rf /fixture/auth-state' >/dev/null 2>&1 || true
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT
umask 077
mkdir "$tmp/auth-state"
python3 - "$tmp" <<'PY'
import json,pathlib,secrets,sys
p=pathlib.Path(sys.argv[1])
(p/"receiver.json").write_text(json.dumps({"bindHost":"127.0.0.1","routers":[
 {"routerId":"b"*24,"sourceIp":"127.0.0.1","radiusSecret":secrets.token_hex(32)},
 {"routerId":"d"*24,"sourceIp":"127.0.0.2","radiusSecret":secrets.token_hex(32)}]}))
PY
docker build -f Dockerfile.production-auth -t "$image" .
docker run --rm --network none -v "$tmp/receiver.json:/config/receiver.json:ro" -v "$tmp/auth-state:/config/auth-state" "$image" init-lab /config/receiver.json /config/auth-state aaaaaaaaaaaaaaaaaaaaaaaa bbbbbbbbbbbbbbbbbbbbbbbb billing-lab-tenda-profile
config=$(docker run --rm --network none -v "$tmp/auth-state:/config/auth-state:ro" "$image" show-lab /config/auth-state)
username=$(awk '/^Username:/{print $2}' <<<"$config")
password=$(awk '/^Password:/{print $2}' <<<"$config")
secret=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["routers"][0]["radiusSecret"])' "$tmp/receiver.json")
[ -n "$username" ] && [ -n "$password" ]
docker run -d --network none --name "$name" \
 -v "$tmp/receiver.json:/config/receiver.json:ro" -v "$tmp/auth-state:/config/auth-state:ro" \
 "$image" serve /config/receiver.json >/dev/null
for _ in $(seq 1 25); do
  if docker logs "$name" 2>&1 | grep -q 'Ready to process requests'; then break; fi
  sleep 1
done
docker logs "$name" 2>&1 | grep -q 'Ready to process requests' || { docker logs "$name"; exit 1; }
request(){
 local user=$1 pw=$2 attr=$3 service=$4
 printf 'User-Name = "%s"\n%s = "%s"\nService-Type = %s\nFramed-Protocol = PPP\nMessage-Authenticator = 0x00\n' "$user" "$attr" "$pw" "$service" |
   docker exec -i "$name" radclient -x -r 1 -t 3 127.0.0.1:1812 auth "$secret" 2>&1 || true
}
for method in User-Password CHAP-Password; do
 result=$(request "$username" "$password" "$method" Framed-User)
 grep -q 'Received Access-Accept' <<<"$result" || { echo "Expected Access-Accept for $method"; exit 1; }
 grep -q 'Acct-Interim-Interval = 300' <<<"$result"
 grep -q 'Mikrotik-Group = "billing-lab-tenda-profile"' <<<"$result"
 grep -q 'Mikrotik-Rate-Limit = "2M/2M"' <<<"$result"
done
result=$(request "$username" wrong-password User-Password Framed-User)
grep -q 'Received Access-Reject' <<<"$result"
result=$(request unknown-lab "$password" User-Password Framed-User)
grep -q 'Received Access-Reject' <<<"$result"
result=$(request "$username" "$password" User-Password Login-User)
grep -q 'Received Access-Reject' <<<"$result"
# Atomic local update without restarting FreeRADIUS or contacting SwiftBridge.
docker run --rm --network none -v "$tmp/auth-state:/config/auth-state" "$image" disable-lab /config/auth-state
result=$(request "$username" "$password" User-Password Framed-User)
grep -q 'Received Access-Reject' <<<"$result"
docker run --rm --network none -v "$tmp/auth-state:/config/auth-state" "$image" enable-lab /config/auth-state
result=$(request "$username" "$password" User-Password Framed-User)
grep -q 'Received Access-Accept' <<<"$result"
# Synthetic UDP wire verification (no credentials printed).
docker exec -i -e FIXTURE_USER="$username" -e FIXTURE_PASSWORD="$password" "$name" python3 - <<'PY'
import hashlib,hmac,json,os,socket,struct
r=json.load(open('/config/receiver.json'));user=os.environ['FIXTURE_USER'];pw=os.environ['FIXTURE_PASSWORD']
def attr(t,v):return bytes([t,len(v)+2])+v
def query(src,key,username,password,want):
    secret=key.encode();auth=os.urandom(16);value=password.encode();value+=b'\0'*((-len(value))%16)
    prev=auth;cipher=b''
    for i in range(0,len(value),16):
        mask=hashlib.md5(secret+prev).digest()
        prev=bytes(a^b for a,b in zip(value[i:i+16],mask));cipher+=prev
    attrs=attr(80,b'\0'*16)+attr(1,username.encode())+attr(2,cipher)+attr(6,struct.pack('!I',2))+attr(7,struct.pack('!I',1))
    head=struct.pack('!BBH',1,7,20+len(attrs))
    mac=hmac.new(secret,head+auth+attrs,hashlib.md5).digest()
    packet=head+auth+attr(80,mac)+attrs[18:]
    with socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as s:
        s.settimeout(4);s.bind((src,0));s.connect(('127.0.0.1',1812));s.send(packet)
        try:response=s.recv(4096)
        except (TimeoutError,ConnectionRefusedError):
            assert want is None,'Expected authenticated response'
            return
    assert want is not None,'Unapproved NAS received a response'
    code,id_,size=struct.unpack('!BBH',response[:4]);assert (code,id_,size)==(want,7,len(response))
    assert hmac.compare_digest(response[4:20],hashlib.md5(response[:4]+auth+response[20:]+secret).digest())
    positions=[];pos=20
    while pos<len(response):
        t,n=response[pos:pos+2];assert n>=2 and pos+n<=len(response)
        if t==80:assert n==18;positions.append(pos+2)
        pos+=n
    assert len(positions)==1
    pos=positions[0];body=response[20:pos]+b'\0'*16+response[pos+16:]
    assert hmac.compare_digest(response[pos:pos+16],hmac.new(secret,response[:4]+auth+body,hashlib.md5).digest())
query('127.0.0.1',r['routers'][0]['radiusSecret'],user,pw,2)
query('127.0.0.1',r['routers'][0]['radiusSecret'],user,'wrong-password',3)
query('127.0.0.2',r['routers'][1]['radiusSecret'],user,pw,None)
query('127.0.0.1',r['routers'][1]['radiusSecret'],user,pw,None)
print('PASS: signed accept/reject, unknown NAS and wrong shared secret rejected')
PY
echo 'PRODUCTION AUTH FOUNDATION SMOKE PASSED: PAP/CHAP, local deny/restore, tenant NAS isolation, no external network.'
