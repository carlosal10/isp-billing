#!/usr/bin/env bash
# Install one dedicated managed gateway. This does not configure Render,
# the current wg-easy service, the existing relay, or any router.
set -euo pipefail
umask 077
name=swiftbridge-managed-gateway
network=swiftbridge-managed-bridge
image=swiftbridge-managed-gateway:1
dest=/opt/swiftbridge-managed-gateway
source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
[ "$(id -u)" = 0 ] || { echo "Run as root"; exit 1; }
for tool in docker ip wg nft ss python3; do command -v "$tool" >/dev/null; done
[ ! -e "$dest" ] || { echo "$dest exists; stop rather than overwrite"; exit 1; }
if docker container inspect "$name" >/dev/null 2>&1 || docker network inspect "$network" >/dev/null 2>&1 || docker image inspect "$image" >/dev/null 2>&1; then
  echo "Managed gateway objects already exist; inspect before retrying"; exit 1
fi
if [ -n "$(ss -H -lun 'sport = :51920')" ] || docker ps --format '{{.Ports}}' | grep -Fq ':51920->'; then
  echo "UDP 51920 is already in use; stop"; exit 1
fi
python3 - <<'PY'
import ipaddress, json, subprocess
def run(*cmd): return subprocess.check_output(cmd, text=True)
proposed = [ipaddress.ip_network(s) for s in ('10.77.0.0/24','10.42.43.0/24')]
def check(value):
    if not value or value == 'default': return
    route = ipaddress.ip_network(value, strict=False)
    if route.version == 4 and route.prefixlen and any(route.overlaps(n) for n in proposed):
        raise SystemExit(f'Address overlap: {route}; stop')
for cmd in (('ip','-j','-4','route','show','table','all'),
            ('docker','exec','wg-easy','ip','-j','-4','route','show','table','all')):
    for route in json.loads(run(*cmd)): check(route.get('dst'))
for nid in run('docker','network','ls','-q').split():
    for item in json.loads(run('docker','network','inspect',nid)):
        for config in item.get('IPAM',{}).get('Config',[]) or []:
            check(config.get('Subnet'))
print('PASS: dedicated IPv4 ranges do not overlap current host, wg-easy or Docker routes')
PY
avail=$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)
[ "$avail" -ge 262144 ] || { echo "Less than 256 MiB available RAM; stop"; exit 1; }
[ "$(df -Pk /opt | awk 'NR==2 {print $4}')" -ge 1048576 ] || { echo "Less than 1 GiB available disk; stop"; exit 1; }
mkdir -m 0700 "$dest"
success=0
cleanup() {
  local rc=$?
  trap - EXIT
  if [ "$success" = 0 ]; then
    set +e
    echo "Setup incomplete; removing only this new gateway's objects"
    if docker container inspect "$name" >/dev/null 2>&1; then
      docker rm -f "$name" || rc=1
    fi
    if docker network inspect "$network" >/dev/null 2>&1; then
      docker network rm "$network" || rc=1
    fi
    if docker image inspect "$image" >/dev/null 2>&1; then
      docker image rm "$image" || rc=1
    fi
    if ! docker container inspect "$name" >/dev/null 2>&1; then rm -rf -- "$dest"; fi
    echo "Rollback attempted; inspect output before retrying"
    exit "$rc"
  fi
}
trap cleanup EXIT
mkdir -m 0700 "$dest/config" "$dest/build"
wg genkey > "$dest/config/hub.key"
wg pubkey < "$dest/config/hub.key" > "$dest/config/hub.pub"
python3 "$source_dir/render_isolation_policy.py" --interface sbwg-managed --subnet 10.77.0.0/24 > "$dest/config/isolation.nft"
cat > "$dest/build/Dockerfile" <<'DOCKERFILE'
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends iproute2 wireguard-tools nftables && rm -rf /var/lib/apt/lists/*
COPY start.sh /usr/local/bin/start-managed-gateway
RUN chmod 0555 /usr/local/bin/start-managed-gateway
ENTRYPOINT ["/usr/local/bin/start-managed-gateway"]
DOCKERFILE
cat > "$dest/build/start.sh" <<'START'
#!/bin/sh
set -eu
# Only this container's dedicated namespace. Fail closed before bringing up WG.
if ip link show dev sbwg-managed >/dev/null 2>&1; then
  ip link set dev sbwg-managed down
  ip link del dev sbwg-managed
fi
if nft list table inet swiftbridge_managed_isolation >/dev/null 2>&1; then
  nft delete table inet swiftbridge_managed_isolation
fi
nft -c -f /config/isolation.nft
nft -f /config/isolation.nft
ip link add dev sbwg-managed type wireguard
wg set sbwg-managed listen-port 51920 private-key /config/hub.key
ip address add 10.77.0.1/24 dev sbwg-managed
ip link set dev sbwg-managed mtu 1420 up
echo "Managed WireGuard interface online with dedicated isolation policy"
exec sleep infinity
START
chmod 0700 "$dest/build/start.sh"
docker build -t "$image" "$dest/build"
docker network create --driver bridge --subnet 10.42.43.0/24 --gateway 10.42.43.1 "$network"
docker run -d --name "$name" --network "$network" --ip 10.42.43.42 \
  --publish 0.0.0.0:51920:51920/udp \
  --cap-drop ALL --cap-add NET_ADMIN --security-opt no-new-privileges:true \
  --read-only --tmpfs /run:rw,nosuid,nodev,noexec,size=8m \
  --sysctl net.ipv4.ip_forward=0 --sysctl net.ipv6.conf.all.forwarding=0 \
  --memory 96m --memory-swap 192m --pids-limit 32 --restart unless-stopped \
  --mount "type=bind,src=$dest/config,dst=/config,readonly" \
  --log-driver json-file --log-opt max-size=1m --log-opt max-file=3 \
  --health-cmd 'test "$(wg show sbwg-managed listen-port)" = 51920 && nft list table inet swiftbridge_managed_isolation >/dev/null && ip -4 addr show dev sbwg-managed | grep -q "10.77.0.1/24"' \
  --health-interval 5s --health-timeout 3s --health-retries 5 "$image"
for n in $(seq 1 15); do
  status=$(docker inspect --format '{{.State.Health.Status}}' "$name")
  [ "$status" = healthy ] && break
  [ "$(docker inspect --format '{{.State.Running}}' "$name")" = true ] || break
  sleep 2
done
if [ "$status" != healthy ]; then
  docker logs --tail 25 "$name" || true
  echo "Managed gateway failed health check"; exit 1
fi
actual=$(docker exec "$name" wg show sbwg-managed public-key)
[ "$actual" = "$(cat "$dest/config/hub.pub")" ]
[ -z "$(docker exec "$name" wg show sbwg-managed peers)" ]
[ "$(docker inspect --format '{{.State.Health.Status}}' wg-easy)" = healthy ]
success=1
echo "PERMANENT MANAGED GATEWAY HEALTHY"
printf 'Public hub key: %s\n' "$actual"
docker exec "$name" wg show sbwg-managed listen-port
docker exec "$name" ip -4 address show dev sbwg-managed
docker exec "$name" nft list table inet swiftbridge_managed_isolation
docker ps --format 'table {{.Names}}\t{{.Status}}'
free -m
echo "Existing wg-easy remains healthy. No peers or Render changes were made."
