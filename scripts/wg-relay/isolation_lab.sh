#!/usr/bin/env bash
# Real WireGuard overlay/isolation smoke test, wholly inside temporary Linux
# network namespaces. No Docker, host firewall, published UDP ports, existing
# WireGuard interfaces or database access. Requires root and loaded WG kernel.
set -Eeuo pipefail
umask 077

[[ $(id -u) == 0 ]] || { echo 'Run as root on the VPS.' >&2; exit 1; }
for tool in ip wg nft python3 sysctl od awk grep mktemp; do
  command -v "$tool" >/dev/null || { echo "Required tool missing: $tool" >&2; exit 1; }
done
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
[[ -f "$script_dir/render_isolation_policy.py" ]] || { echo 'Run from the checked-out wg-relay directory.' >&2; exit 1; }

tag=$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')
[[ "$tag" =~ ^[0-9a-f]{8}$ ]] || exit 1
hub="sbwg-h-$tag"; peer_a="sbwg-a-$tag"; peer_b="sbwg-b-$tag"
ha="ha$tag"; pa="pa$tag"; hb="hb$tag"; pb="pb$tag"
iface=sbwg-lab; subnet=10.77.0.0/24; hub_ip=10.77.0.1; a_ip=10.77.0.2; b_ip=10.77.0.3
tmp=$(mktemp -d /tmp/swiftbridge-wg-lab.XXXXXXXX)
namespaces=(); links=(); pids=()
cleanup() {
  rc=$?
  trap - EXIT INT TERM
  set +e
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null; done
  for pid in "${pids[@]}"; do wait "$pid" 2>/dev/null; done
  for ns in "${namespaces[@]}"; do ip netns del "$ns" 2>/dev/null; done
  # A failed move may leave a lab veth endpoint in the host namespace.
  for link in "${links[@]}"; do ip link show "$link" >/dev/null 2>&1 && ip link del "$link" 2>/dev/null; done
  rm -rf -- "$tmp"
  remaining=0
  for ns in "${namespaces[@]}"; do
    if ip netns list | awk '{print $1}' | grep -Fxq "$ns"; then echo "Cleanup required: namespace $ns" >&2; remaining=1; fi
  done
  for link in "${links[@]}"; do
    if ip link show "$link" >/dev/null 2>&1; then echo "Cleanup required: lab link $link" >&2; remaining=1; fi
  done
  if (( remaining )); then exit 1; fi
  echo 'LAB CLEANUP COMPLETE: temporary namespaces, links and keys removed'
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
for ns in "$hub" "$peer_a" "$peer_b"; do
  if ip netns list | awk '{print $1}' | grep -Fxq "$ns"; then echo "Name collision: $ns" >&2; exit 1; fi
done
for link in "$ha" "$pa" "$hb" "$pb"; do
  if ip link show "$link" >/dev/null 2>&1; then echo "Link name collision: $link" >&2; exit 1; fi
done
for ns in "$hub" "$peer_a" "$peer_b"; do
  ip netns add "$ns"; namespaces+=("$ns")
  ip -n "$ns" link set lo up
done

# Connect test peers to the hub on two isolated underlay links. No host IP or
# default route is configured, and no link is connected to wg-easy or Docker.
ip link add "$ha" type veth peer name "$pa"; links+=("$ha" "$pa")
ip link add "$hb" type veth peer name "$pb"; links+=("$hb" "$pb")
ip link set "$ha" netns "$hub"; ip link set "$pa" netns "$peer_a"
ip link set "$hb" netns "$hub"; ip link set "$pb" netns "$peer_b"
ip -n "$hub" addr add 192.0.2.1/30 dev "$ha"; ip -n "$hub" link set "$ha" up
ip -n "$peer_a" addr add 192.0.2.2/30 dev "$pa"; ip -n "$peer_a" link set "$pa" up
ip -n "$hub" addr add 198.51.100.1/30 dev "$hb"; ip -n "$hub" link set "$hb" up
ip -n "$peer_b" addr add 198.51.100.2/30 dev "$pb"; ip -n "$peer_b" link set "$pb" up

for name in hub a b; do wg genkey > "$tmp/$name.key"; done
pub_h=$(wg pubkey < "$tmp/hub.key"); pub_a=$(wg pubkey < "$tmp/a.key"); pub_b=$(wg pubkey < "$tmp/b.key")
for ns in "$hub" "$peer_a" "$peer_b"; do ip -n "$ns" link add "$iface" type wireguard; done
ip -n "$hub" addr add "$hub_ip/24" dev "$iface"
ip netns exec "$hub" wg set "$iface" private-key "$tmp/hub.key" listen-port 51920 \
  peer "$pub_a" allowed-ips "$a_ip/32" peer "$pub_b" allowed-ips "$b_ip/32"
ip -n "$hub" link set "$iface" up
# Enable forwarding only in the empty lab gateway namespace to prove that
# the isolation rule itself blocks transiting packets, rather than relying
# on forwarding being disabled.
ip netns exec "$hub" sysctl -q -w net.ipv4.ip_forward=1
python3 "$script_dir/render_isolation_policy.py" --interface "$iface" --subnet "$subnet" > "$tmp/isolation.nft"
ip netns exec "$hub" nft -c -f "$tmp/isolation.nft"
ip netns exec "$hub" nft -f "$tmp/isolation.nft"

ip -n "$peer_a" addr add "$a_ip/32" dev "$iface"
ip netns exec "$peer_a" wg set "$iface" private-key "$tmp/a.key" peer "$pub_h" \
  endpoint 192.0.2.1:51920 allowed-ips "$subnet,198.51.100.2/32" persistent-keepalive 2
ip -n "$peer_a" link set "$iface" up
ip -n "$peer_a" route add "$subnet" dev "$iface"
ip -n "$peer_a" route add 198.51.100.2/32 dev "$iface"
ip -n "$peer_b" addr add "$b_ip/32" dev "$iface"
ip netns exec "$peer_b" wg set "$iface" private-key "$tmp/b.key" peer "$pub_h" \
  endpoint 198.51.100.1:51920 allowed-ips "$subnet,192.0.2.2/32" persistent-keepalive 2
ip -n "$peer_b" link set "$iface" up
ip -n "$peer_b" route add "$subnet" dev "$iface"
ip -n "$peer_b" route add 192.0.2.2/32 dev "$iface"

cat > "$tmp/listen.py" <<'PY'
import socket, sys
host, port, marker = sys.argv[1], int(sys.argv[2]), sys.argv[3]
with socket.socket() as sock:
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind((host, port))
    sock.listen(8)
    while True:
        conn, _ = sock.accept()
        with conn:
            try: conn.sendall(marker.encode("ascii"))
            except OSError: pass
PY
cat > "$tmp/probe.py" <<'PY'
import socket, sys
host, port, expected = sys.argv[1], int(sys.argv[2]), sys.argv[3]
try:
    conn = socket.create_connection((host, port), timeout=2)
except OSError:
    if expected == "BLOCKED": sys.exit(0)
    raise
with conn:
    if expected == "BLOCKED":
        sys.exit("Isolation failure: unexpected TCP connection")
    data = conn.recv(256).decode("ascii")
    if data != expected: sys.exit("Unexpected router identity")
PY
listen() {
  ip netns exec "$1" python3 "$tmp/listen.py" "$2" "$3" "$4" > "$tmp/listener-$4.log" 2>&1 &
  pids+=("$!")
}
probe() { ip netns exec "$1" python3 "$tmp/probe.py" "$2" "$3" "$4"; }
ready_probe() {
  for attempt in {1..5}; do
    if probe "$@" 2>/dev/null; then return 0; fi
    sleep 1
  done
  probe "$@"
}
listen "$peer_a" "$a_ip" 8728 tenant-a
listen "$peer_b" "$b_ip" 8728 tenant-b
listen "$hub" "$hub_ip" 18080 hub-management
listen "$peer_b" 198.51.100.2 18080 underlay-b
listen "$peer_a" 192.0.2.2 18080 underlay-a

# Establish a healthy baseline before expecting blocked probes.
for attempt in {1..20}; do
  if ip netns exec "$hub" wg show "$iface" latest-handshakes | awk '$2>0{n++} END{exit n!=2}'; then break; fi
  sleep 1
done
ip netns exec "$hub" wg show "$iface" latest-handshakes | awk '$2>0{n++} END{exit n!=2}'
echo 'PASS: both real WireGuard handshakes established'
ready_probe "$hub" "$a_ip" 8728 tenant-a
ready_probe "$hub" "$b_ip" 8728 tenant-b
ready_probe "$hub" "$hub_ip" 18080 hub-management
ready_probe "$peer_a" 192.0.2.2 18080 underlay-a
ready_probe "$peer_b" 198.51.100.2 18080 underlay-b
echo 'PASS: hub independently reached both simulated router API identities'

ip -n "$peer_a" route get "$b_ip" | grep -q "dev $iface"
ip -n "$peer_b" route get "$a_ip" | grep -q "dev $iface"
probe "$peer_a" "$b_ip" 8728 BLOCKED
probe "$peer_b" "$a_ip" 8728 BLOCKED
echo 'PASS: tenant-to-tenant overlay connections denied in both directions'
probe "$peer_a" "$hub_ip" 18080 BLOCKED
probe "$peer_b" "$hub_ip" 18080 BLOCKED
echo 'PASS: both tenants denied access to the hub management listener'
ip -n "$peer_a" route get 198.51.100.2 | grep -q "dev $iface"
ip -n "$peer_b" route get 192.0.2.2 | grep -q "dev $iface"
probe "$peer_a" 198.51.100.2 18080 BLOCKED
probe "$peer_b" 192.0.2.2 18080 BLOCKED
echo 'PASS: expanded AllowedIPs could not forward traffic through hub to the other underlay'
ip netns exec "$hub" nft list chain inet swiftbridge_managed_isolation forward | grep -Eq 'counter packets [1-9][0-9]* bytes'
ip netns exec "$hub" nft list chain inet swiftbridge_managed_isolation input | grep -Eq 'counter packets [1-9][0-9]* bytes'
echo 'PASS: live nftables drop counters increased; the policy blocked traffic'
echo 'ISOLATION LAB PASSED'
