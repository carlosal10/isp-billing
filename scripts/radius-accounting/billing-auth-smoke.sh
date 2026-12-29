#!/usr/bin/env bash
# Full real FreeRADIUS billing-mode smoke. Synthetic fixtures, no API or WAN.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
name="swiftbridge-billing-auth-ci-$$"
image="swiftbridge-billing-auth:ci"
cleanup(){
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker run --rm --network none -v "$tmp:/fixture" --entrypoint /bin/sh "$image" -c 'rm -rf /fixture/state' >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
umask 077
mkdir "$tmp/state"
python3 - "$tmp" <<'PY'
import base64,json,pathlib,secrets,sys
p=pathlib.Path(sys.argv[1]);binding=dict(zip(("bindingId","tenantId","routerId","radiusServerId"),[x*24 for x in "abcd"]));binding["sourceIp"]="127.0.0.1"
(p/"binding.json").write_text(json.dumps(binding))
(p/"receiver.json").write_text(json.dumps({"bindHost":"127.0.0.1","routers":[{"routerId":binding["routerId"],"sourceIp":binding["sourceIp"],"radiusSecret":secrets.token_hex(32)}]}))
(p/"key.json").write_text(json.dumps({"wire":base64.b64encode(secrets.token_bytes(32)).decode(),"nonce":secrets.token_hex(16),"password":"Fixture"+secrets.token_hex(8)}))
PY
docker build -f Dockerfile.production-auth -t "$image" .
docker run --rm -i --network none -v "$tmp:/fixture" --entrypoint /usr/bin/python3 "$image" - <<'PY'
import os,json,pathlib,pwd,secrets,sys
sys.path.insert(0,"/app")
from production_auth import write_private
p=pathlib.Path("/fixture");state=p/"state";gid=pwd.getpwnam("freerad").pw_gid
b=json.loads((p/"binding.json").read_text())
os.chown(state,0,gid);os.chmod(state,0o750)
(state/"policies").mkdir(mode=0o750);os.chown(state/"policies",0,gid)
write_private(state/"key",secrets.token_bytes(32),gid)
write_private(state/"bindings.json",json.dumps({"version":1,"mode":"billing","routers":[{"tenantId":b["tenantId"],"routerId":b["routerId"]}]}).encode(),gid)
write_private(state/"sync-bindings.json",json.dumps({"version":1,"bindings":[b]}).encode(),gid)
PY
apply_policy(){
 local revision=$1 paid=$2
 node - "$tmp" "$revision" "$paid" <<'JS'
const fs=require('fs');
const path=require('path');
const [dir,rev,paid]=process.argv.slice(2);
const b=JSON.parse(fs.readFileSync(path.join(dir,'binding.json')));
const k=JSON.parse(fs.readFileSync(path.join(dir,'key.json')));
const binding={...b,_id:b.bindingId,enabled:true,approvedBy:'e'.repeat(24)};
const now=Date.now(),customerId='e'.repeat(24),planId='f'.repeat(24);
const a={tenantId:b.tenantId,routerId:b.routerId,radiusServerId:b.radiusServerId,customerId,accessType:'pppoe',authenticationMode:'radius',username:'billing-synthetic',pppProfile:'Basic',status:'active',desiredState:'present',manualState:'present',billingState:'allowed',provisioningPassword:'enc:v1:fixture'};
const c={_id:customerId,tenantId:b.tenantId,plan:planId,connectionType:'pppoe',status:'active',expiryDate:new Date(now+3600000)};
const p={_id:planId,tenantId:b.tenantId,rateLimit:'7M/3M'};
const {compilePaidPolicy}=require('../../server/services/managedRadiusPaidPolicy');
const policy=compilePaidPolicy({fixtures:[{binding,assignment:a,customer:c,plan:p,entitlements:paid==='yes'?[{expiryDate:c.expiryDate}]:[]}],now,leaseSeconds:600,decrypt:()=>k.password});
const {encryptPolicy}=require('../../server/services/managedRadiusPolicyEnvelope');
fs.writeFileSync(path.join(dir,'snapshot.json'),JSON.stringify(encryptPolicy({binding,revision:Number(rev),generation:Number(rev),requestNonce:k.nonce,policy,keyMaterial:k.wire})),{mode:0o600});
JS
 docker run --rm -i --network none -v "$tmp:/fixture" --entrypoint /usr/bin/python3 "$image" - <<'PY'
import base64,json,pathlib,pwd,sys
sys.path.insert(0,"/app")
from billing_cache import apply
p=pathlib.Path("/fixture");state=p/"state";gid=pwd.getpwnam("freerad").pw_gid
b=json.loads((p/"binding.json").read_text());k=json.loads((p/"key.json").read_text())
apply((p/"snapshot.json").read_bytes(),b,k["nonce"],base64.b64decode(k["wire"]),(state/"key").read_bytes(),state/"policies",gid)
PY
}
apply_policy 1 yes
docker run -d --network none --name "$name" -e SWIFTBRIDGE_RADIUS_BILLING_MODE=controlled -v "$tmp/receiver.json:/config/receiver.json:ro" -v "$tmp/state:/config/auth-state:ro" "$image" serve /config/receiver.json >/dev/null
for _ in $(seq 1 25); do
 if docker logs "$name" 2>&1 | grep -q 'Ready to process requests';then break;fi
 sleep 1
done
docker logs "$name" 2>&1 | grep -q 'Ready to process requests'
pw=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["password"])' "$tmp/key.json")
secret=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["routers"][0]["radiusSecret"])' "$tmp/receiver.json")
request(){
 printf 'User-Name = "billing-synthetic"\nUser-Password = "%s"\nService-Type = Framed-User\nFramed-Protocol = PPP\nMessage-Authenticator = 0x00\n' "$pw" |
 docker exec -i "$name" radclient -x -r 1 -t 3 127.0.0.1:1812 auth "$secret" 2>&1 || true
}
result=$(request)
grep -q 'Received Access-Accept' <<<"$result"
grep -q 'Mikrotik-Rate-Limit = "7M/3M"' <<<"$result"
apply_policy 2 no
result=$(request)
grep -q 'Received Access-Reject' <<<"$result"
apply_policy 3 yes
result=$(request)
grep -q 'Received Access-Accept' <<<"$result"
echo 'PASS: actual offline FreeRADIUS authorizes fully settled synthetic policy, denies unpaid policy and restores on renewal'
