#!/usr/bin/env bash
# Private staging only: consume a one-time platform credential file locally,
# create a distinct encrypted cache and probe the disabled binding.
# It neither stops the old authorization listener nor enables the binding.
set -euo pipefail
umask 077
base=/opt/swiftbridge-radius-lifecycle;src="$base/source";backup="$base/rollback"
[ "$(id -u)" = 0 ] && [ "$#" = 1 ] || { echo 'Supply the root-only private gateway credential file path'; exit 1; }
[ -f "$base/applied" ] || { echo 'First verify the accounting and wake infrastructure upgrade'; exit 1; }
[ -f "$1" ] && [ ! -L "$1" ] && [ "$(stat -c %u "$1")" = 0 ] && [ "$(stat -c %a "$1")" = 600 ] || { echo 'Credential file must be root-owned mode 600, not a symbolic link'; exit 1; }
state="$base/billing-state";config="$base/gateway.json"
[ ! -e "$state" ] && [ ! -e "$config" ] || { echo 'Existing private billing state; inspect before retry'; exit 1; }
install -d -m 0700 "$state"
python3 - "$1" "$backup/manifest.json" "$state" "$config" <<'PY'
import base64,json,pathlib,re,secrets,sys
private=json.loads(pathlib.Path(sys.argv[1]).read_text());m=json.loads(pathlib.Path(sys.argv[2]).read_text());state=pathlib.Path(sys.argv[3]);config=pathlib.Path(sys.argv[4])
fields={"bindingId","tenantId","routerId","radiusServerId","sourceIp","gatewayToken","policyKey"}
assert set(private)==fields
assert all(isinstance(private[k],str) and re.fullmatch("[a-f0-9]{24}",private[k]) for k in ("bindingId","tenantId","routerId","radiusServerId"))
assert private["tenantId"]==m["tenantId"] and private["routerId"]==m["routerId"] and private["sourceIp"]=="10.8.0.2"
keys=[base64.b64decode(private[k],validate=True) for k in ("gatewayToken","policyKey")]
assert all(len(k)==32 for k in keys) and keys[0]!=keys[1]
public={k:v for k,v in private.items() if k not in ("gatewayToken","policyKey")}
(state/"bindings.json").write_text(json.dumps({"version":1,"mode":"billing","routers":[{"tenantId":private["tenantId"],"routerId":private["routerId"]}]}))
(state/"sync-bindings.json").write_text(json.dumps({"version":1,"bindings":[public]}))
(state/"key").write_bytes(secrets.token_bytes(32))
(state/"policies").mkdir(mode=0o700)
config.write_text(json.dumps({"version":1,"origin":"https://isp-billing-server.onrender.com","recoverySeconds":1200,
 "bindings":[{"bindingId":private["bindingId"],"gatewayToken":private["gatewayToken"],"policyKey":private["policyKey"],"disconnectPort":1700}]}))
print("PASS: exact legacy NAS binding and separate keys saved privately")
PY
# Match the actual FreeRADIUS group inside the selected image. Do not print
# or copy any credential contents to stdout.
docker run --rm --network none --entrypoint /usr/bin/python3 -v "$state:/config/auth-state" swiftbridge-radius-auth:lifecycle-staged -c '
import os,pwd,pathlib
p=pathlib.Path("/config/auth-state");g=pwd.getpwnam("freerad").pw_gid
for d in (p,p/"policies"):os.chown(d,0,g);os.chmod(d,0o750)
for f in (p/"key",p/"bindings.json",p/"sync-bindings.json"):os.chown(f,0,g);os.chmod(f,0o640)
'
python3 - "$backup/manifest.json" "$base/runtime.env" <<'PY'
import json,pathlib,sys
m=json.loads(pathlib.Path(sys.argv[1]).read_text());out=pathlib.Path(sys.argv[2])
values={"SWIFTBRIDGE_RECEIVER_CONFIG":m["receiverConfig"],
"SWIFTBRIDGE_BILLING_STATE":"/opt/swiftbridge-radius-lifecycle/billing-state",
"SWIFTBRIDGE_RADIUS_GATEWAY_CONFIG":"/opt/swiftbridge-radius-lifecycle/gateway.json",
"SWIFTBRIDGE_RADIUS_WAKE_DIR":"/opt/swiftbridge-managed-gateway/relay/radius-wake",
"SWIFTBRIDGE_ACCOUNTING_SPOOL_VOLUME":m["spoolVolume"]}
assert all("\n" not in value and "\r" not in value for value in values.values())
out.write_text("".join(k+"="+v+"\n" for k,v in values.items()))
PY
cat > "$base/staged-images.yml" <<'YAML'
services:
  auth:
    image: swiftbridge-radius-auth:lifecycle-staged
    pull_policy: never
  agent:
    image: swiftbridge-radius-billing-agent:lifecycle-staged
    pull_policy: never
YAML
# Only this temporary probe contacts the authorized snapshot API. The endpoint
# can record readiness but cannot authorize the disabled binding.
if ! bash "$src/probe-billing-gateway.sh";then
 echo 'Private local state retained. After resolving the API readiness error, rerun probe-billing-gateway.sh; do not re-enter credentials.'
 exit 1
fi
echo 'Existing lab auth unchanged. Securely delete the transferred credential file only after confirming this result.'
