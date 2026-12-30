#!/usr/bin/env bash
# Disposable namespaces only; never import production credentials, touch Docker,
# host firewall or existing WireGuard. Requires a disposable WG+nft lab host.
set -Eeuo pipefail
umask 077
[[ "${1:-}" == "--execute-disposable-lab" && $# == 1 ]] || { echo 'Explicit --execute-disposable-lab required' >&2; exit 2; }
[[ $(id -u) == 0 ]] || { echo 'Requires a privileged disposable Linux lab host' >&2; exit 2; }
for tool in ip wg nft python3 sysctl od awk grep mktemp; do
  command -v "$tool" >/dev/null || { echo "Lab tool missing: $tool" >&2; exit 2; }
done
src=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
tag=$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')
[[ "$tag" =~ ^[a-f0-9]{8}$ ]] || exit 2
hub="sbrad-h-$tag"; pa="sbrad-a-$tag"; pb="sbrad-b-$tag"; pc="sbrad-c-$tag"
iface=sbwg-radius-lab; hubip=10.77.0.1
tmp=$(mktemp -d /tmp/swiftbridge-radius-netlab.XXXXXXXX)
namespaces=(); pids=()
cleanup() {
  rc=$?
  trap - EXIT INT TERM
  set +e
  # Only kill still-running children of this shell, not a reused PID.
  for pid in "${pids[@]}"; do
    if jobs -pr | grep -Fxq "$pid"; then kill "$pid" 2>/dev/null; fi
  done
  for pid in "${pids[@]}"; do wait "$pid" 2>/dev/null; done
  for ns in "${namespaces[@]}"; do ip netns del "$ns" 2>/dev/null; done
  rm -rf -- "$tmp"
  for ns in "${namespaces[@]}"; do
    if ip netns list | awk '{print $1}' | grep -Fxq "$ns"; then echo "Lab namespace cleanup required: $ns" >&2; rc=1; fi
  done
  echo 'Lab cleanup finished; temporary keys and namespaces removed'
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
for ns in "$hub" "$pa" "$pb" "$pc"; do
  if ip netns list | awk '{print $1}' | grep -Fxq "$ns"; then echo "Name collision: $ns" >&2; exit 1; fi
  ip netns add "$ns"; namespaces+=("$ns")
  ip -n "$ns" link set lo up
  ip -n "$ns" link add "$iface" type wireguard
  wg genkey > "$tmp/$ns.key"
done
pub_h=$(wg pubkey < "$tmp/$hub.key")
ip -n "$hub" addr add "$hubip/24" dev "$iface"
ip netns exec "$hub" wg set "$iface" private-key "$tmp/$hub.key" listen-port 51920
ip -n "$hub" link set "$iface" up
ip netns exec "$hub" sysctl -q -w net.ipv4.ip_forward=1
for row in "a $pa 192.0.2 2" "b $pb 198.51.100 3" "c $pc 203.0.113 4"; do
  read -r label ns under octet <<< "$row"
  h="h$label$tag"; p="p$label$tag"; address="10.77.0.$octet"
  # Create both ends directly in our disposable namespaces; never create
  # or move a link through the runner host network namespace.
  ip -n "$hub" link add "$h" type veth peer name "$p" netns "$ns"
  ip -n "$hub" addr add "$under.1/30" dev "$h"; ip -n "$hub" link set "$h" up
  ip -n "$ns" addr add "$under.2/30" dev "$p"; ip -n "$ns" link set "$p" up
  pub=$(wg pubkey < "$tmp/$ns.key")
  printf '%s\n' "$pub" > "$tmp/$label.pub"
  ip netns exec "$hub" wg set "$iface" peer "$pub" allowed-ips "$address/32"
  ip -n "$ns" addr add "$address/32" dev "$iface"
  ip netns exec "$ns" wg set "$iface" private-key "$tmp/$ns.key" peer "$pub_h" endpoint "$under.1:51920" allowed-ips 10.77.0.0/24 persistent-keepalive 2
  ip -n "$ns" link set "$iface" up
  ip -n "$ns" route add 10.77.0.0/24 dev "$iface"
done
# Only actual public key + AllowedIPs; never wg dump (contains private keys).
ip netns exec "$hub" wg show "$iface" allowed-ips > "$tmp/peers.txt"
python3 - "$tmp" <<'PY'
import json,sys
from pathlib import Path
d=Path(sys.argv[1])
peers=[dict(publicKey=key,allowedIps=ips.split(",")) for key,ips in (line.split() for line in (d/"peers.txt").read_text().splitlines())]
bindings=[]
for label,ip,port,tid,rid,bid in [("a","10.77.0.2",3799,"a","b","c"),("b","10.77.0.3",1700,"d","e","f")]:
    bindings.append(dict(bindingId=bid*24,tenantId=tid*24,routerId=rid*24,sourceIp=ip,peerPublicKey=(d/(label+".pub")).read_text().strip(),disconnectPort=port,enabled=True,revoked=False,retiring=False))
(d/"inventory.json").write_text(json.dumps(dict(version=1,enabled=True,peers=peers,bindings=bindings)))
PY
python3 "$src/render_managed_radius_isolation.py" --interface "$iface" > "$tmp/disabled.nft"
ip netns exec "$hub" nft -c -f "$tmp/disabled.nft"
ip netns exec "$hub" nft -f "$tmp/disabled.nft"
{
  printf 'delete table inet swiftbridge_managed_isolation\n'
  python3 "$src/render_managed_radius_isolation.py" --interface "$iface" --inventory "$tmp/inventory.json"
} > "$tmp/policy.nft"
serve() {
  local ns=$1; shift
  ip netns exec "$ns" python3 "$src/managed_radius_network_lab_fixture.py" --namespace "$ns" serve "$@" > "$tmp/fixture-${#pids[@]}.log" 2>&1 &
  pids+=("$!")
}
probe() {
  local ns=$1; shift
  ip netns exec "$ns" python3 "$src/managed_radius_network_lab_fixture.py" --namespace "$ns" probe "$@"
}
# Wildcard echo only inside the isolated lab tests accidental listener leakage.
serve "$hub" 0.0.0.0 1812
serve "$hub" 0.0.0.0 1813
for row in "$pa 10.77.0.2" "$pb 10.77.0.3" "$pc 10.77.0.4"; do
  read -r ns address <<< "$row"
  serve "$ns" "$address" 1700 --nas "$address"
  serve "$ns" "$address" 3799 --nas "$address"
done
serve "$pa" 192.0.2.2 3799 --nas 192.0.2.2
sleep 1
for pid in "${pids[@]}"; do kill -0 "$pid"; done
probe "$pa" 10.77.0.2 "$hubip" 1812 BLOCKED echo
probe "$hub" "$hubip" 10.77.0.2 3799 BLOCKED disconnect
if grep -q '^RX ' "$tmp/fixture-0.log" "$tmp/fixture-3.log"; then
  echo 'Default-disabled policy leaked a packet to a fixture' >&2; exit 1
fi
echo 'PASS: default policy denies RADIUS admission and disconnect'
ip netns exec "$hub" nft -c -f "$tmp/policy.nft"
ip netns exec "$hub" nft -f "$tmp/policy.nft"
for port in 1812 1813; do
  probe "$pa" 10.77.0.2 "$hubip" "$port" ALLOWED echo
  probe "$pb" 10.77.0.3 "$hubip" "$port" ALLOWED echo
  probe "$pc" 10.77.0.4 "$hubip" "$port" BLOCKED echo
  probe "$pa" 192.0.2.2 192.0.2.1 "$port" BLOCKED echo
done
if grep -Eq 'RX (10\.77\.0\.4|192\.0\.2\.2) PORT' "$tmp/fixture-0.log" "$tmp/fixture-1.log"; then
  echo 'Unexpected unapproved source delivered to hub fixture' >&2; exit 1
fi
echo 'PASS: approved NAS auth/accounting UDP routing, denied unapproved/underlay sources (echo fixture only)'
probe "$hub" "$hubip" 10.77.0.2 3799 ALLOWED disconnect
probe "$hub" "$hubip" 10.77.0.3 1700 ALLOWED disconnect
for row in "10.77.0.2 1700" "10.77.0.3 3799" "10.77.0.4 1700" "10.77.0.4 3799"; do
  read -r address port <<< "$row"
  probe "$hub" "$hubip" "$address" "$port" BLOCKED disconnect
done
probe "$hub" 192.0.2.1 192.0.2.2 3799 BLOCKED disconnect
if grep -q 'RX ' "$tmp/fixture-8.log"; then echo 'Unexpected public-path disconnect delivery' >&2; exit 1; fi
# Wrong-port and unapproved fixture logs must remain empty, even if a
# separate output rule would have masked an input leak.
if grep -q '^RX ' "$tmp"/fixture-{2,5,6,7}.log; then
  echo 'Unexpected wrong-port or unapproved NAS delivery' >&2; exit 1
fi
probe "$hub" "$hubip" 10.77.0.2 3799 BLOCKED forged
echo 'PASS: exact NAS/port disconnect request and authenticated ACK; wrong port, unapproved NAS and forged packet denied'
probe "$pa" 10.77.0.2 10.77.0.3 1700 BLOCKED disconnect
probe "$pb" 10.77.0.3 10.77.0.2 3799 BLOCKED disconnect
if grep -Eh '^RX ' "$tmp"/fixture-{2,3,4,5,6,7}.log | grep -v '^RX 10.77.0.1 PORT'; then
  echo 'Unexpected tenant-to-tenant packet delivery' >&2; exit 1
fi
before=$(grep -c "^RX " "$tmp/fixture-0.log" || true)
ip -n "$pc" addr add 10.77.0.2/32 dev "$iface"
probe "$pc" 10.77.0.2 "$hubip" 1812 BLOCKED echo
ip -n "$pc" addr del 10.77.0.2/32 dev "$iface"
after=$(grep -c "^RX " "$tmp/fixture-0.log" || true)
[[ "$before" == "$after" ]] || { echo 'Spoofed packet reached hub fixture' >&2; exit 1; }
ip netns exec "$hub" wg show "$iface" latest-handshakes | awk 'NF==2 && $2>0 {n++} END {exit n==3?0:1}'
ip netns exec "$hub" nft list table inet swiftbridge_managed_isolation | grep -E 'counter packets [1-9][0-9]* bytes [0-9]+ drop' >/dev/null
echo 'PASS: real WireGuard peer source ownership and tenant forwarding isolation'
echo 'MANAGED RADIUS NETWORK LAB PASSED (synthetic endpoints; not production acceptance)'
