"""Render-only candidate for a dedicated managed WireGuard namespace.

No deployment, sockets, network mutations, or secrets. Omit inventory for the
default-deny RADIUS policy. Inventory enables only exact NAS exceptions in
printed policy text, not genuine production approval.
"""
import argparse
import base64
import binascii
import ipaddress
import json
import re
import sys
from pathlib import Path

SUBNET = ipaddress.IPv4Network("10.77.0.0/24")
HUB = ipaddress.IPv4Address("10.77.0.1")
INTERFACES = ("sbwg-managed", "sbwg-radius-lab")
OID = re.compile(r"[a-f0-9]{24}\Z")
PORTS = (1700, 3799)
MAX_NAS = 250
MAX_INVENTORY = 256 * 1024


def exact(value, fields):
    if type(value) is not dict or set(value) != set(fields):
        raise ValueError("Unexpected inventory fields")


def object_id(value):
    if type(value) is not str or OID.fullmatch(value) is None:
        raise ValueError("Invalid binding identity")
    return value


def nas_ip(value):
    if type(value) is not str:
        raise ValueError("Invalid NAS address")
    address = ipaddress.IPv4Address(value)
    if str(address) != value or address not in SUBNET or address in (HUB, SUBNET.network_address, SUBNET.broadcast_address):
        raise ValueError("NAS must be an exact dedicated managed address")
    return value


def public_key(value):
    if type(value) is not str or len(value) != 44:
        raise ValueError("Invalid peer public key")
    try:
        raw = base64.b64decode(value, validate=True)
    except (ValueError, binascii.Error) as exc:
        raise ValueError("Invalid peer public key") from exc
    if len(raw) != 32 or not any(raw) or base64.b64encode(raw).decode("ascii") != value:
        raise ValueError("Invalid peer public key")
    return value


def validate(inventory):
    """Validate exact metadata; does not authenticate its provenance."""
    if inventory is None:
        return ()
    exact(inventory, ("version", "enabled", "peers", "bindings"))
    if type(inventory["version"]) is not int or inventory["version"] != 1 or type(inventory["enabled"]) is not bool:
        raise ValueError("Invalid inventory version or mode")
    peers, bindings = inventory["peers"], inventory["bindings"]
    if type(peers) is not list or type(bindings) is not list or len(peers) > MAX_NAS or len(bindings) > MAX_NAS:
        raise ValueError("Invalid inventory size")
    if inventory["enabled"] != bool(bindings):
        raise ValueError("Explicit enablement requires exact approved bindings")
    by_key, addresses = {}, set()
    # Even an API-only peer must not be able to impersonate a RADIUS NAS.
    for peer in peers:
        exact(peer, ("publicKey", "allowedIps"))
        key = public_key(peer["publicKey"])
        ips = peer["allowedIps"]
        if type(ips) is not list or len(ips) != 1 or type(ips[0]) is not str or not ips[0].endswith("/32"):
            raise ValueError("Every actual managed peer requires one exact IPv4 /32")
        address = nas_ip(ips[0][:-3])
        if key in by_key or address in addresses:
            raise ValueError("Ambiguous WireGuard peer source")
        by_key[key] = address
        addresses.add(address)
    approved, used_ids, used_routers, used_ips = [], set(), set(), set()
    for binding in bindings:
        exact(binding, ("bindingId", "tenantId", "routerId", "sourceIp", "peerPublicKey", "disconnectPort", "enabled", "revoked", "retiring"))
        bid, tid, rid = (object_id(binding[x]) for x in ("bindingId", "tenantId", "routerId"))
        source = nas_ip(binding["sourceIp"])
        key = public_key(binding["peerPublicKey"])
        port = binding["disconnectPort"]
        if binding["enabled"] is not True or binding["revoked"] is not False or binding["retiring"] is not False:
            raise ValueError("Only explicitly enabled, nonrevoked, nonretiring binding allowed")
        if type(port) is not int or port not in PORTS or by_key.get(key) != source:
            raise ValueError("NAS source, observed peer key or disconnect port differs")
        if bid in used_ids or rid in used_routers or source in used_ips:
            raise ValueError("Ambiguous binding scope")
        used_ids.add(bid)
        used_routers.add(rid)
        used_ips.add(source)
        approved.append((source, port))
    return tuple(sorted(approved, key=lambda row: int(ipaddress.IPv4Address(row[0]))))


def render(interface="sbwg-managed", inventory=None):
    if interface not in INTERFACES:
        raise ValueError("Only the dedicated managed gateway or isolated lab interface is supported")
    incoming, outgoing = [], []
    for source, port in validate(inventory):
        incoming += [
            f'    iifname "{interface}" ip saddr {source} ip daddr {HUB} udp dport {{ 1812, 1813 }} ct direction original ct state {{ new, established }} counter accept',
            f'    iifname "{interface}" ip saddr {source} ip daddr {HUB} udp sport {port} ct direction reply ct state established counter accept',
        ]
        outgoing += [
            f'    oifname "{interface}" ip saddr {HUB} ip daddr {source} udp sport {{ 1812, 1813 }} ct direction reply ct state established counter accept',
            f'    oifname "{interface}" ip saddr {HUB} ip daddr {source} udp dport {port} ct direction original ct state {{ new, established }} counter accept',
        ]
    # Same dedicated table as the existing installer. A future guarded
    # installer will need a separately reviewed atomic replacement.
    drops = ["    udp dport { 1700, 1812, 1813, 3799 } counter drop",
             "    udp sport { 1700, 1812, 1813, 3799 } counter drop"]
    return "\n".join([
        "table inet swiftbridge_managed_isolation {",
        "  chain forward {",
        "    type filter hook forward priority -50; policy accept;",
        f'    iifname "{interface}" counter drop',
        f'    oifname "{interface}" counter drop',
        *drops,
        "  }",
        "  chain input {",
        "    type filter hook input priority -50; policy accept;",
        f'    iifname "{interface}" ip saddr {SUBNET} tcp sport 8728 ct state established counter accept',
        *incoming,
        f'    iifname "{interface}" counter drop',
        # Preserve encrypted outer WG packets even if NAT chooses a port
        # numerically equal to a private RADIUS service.
        f'    iifname != "{interface}" udp dport 51920 counter accept',
        *drops,
        "  }",
        "  chain output {",
        "    type filter hook output priority -50; policy accept;",
        f'    oifname "{interface}" ip daddr {SUBNET} tcp dport 8728 ct state {{ new, established }} counter accept',
        *outgoing,
        f'    oifname "{interface}" counter drop',
        f'    oifname != "{interface}" udp sport 51920 counter accept',
        *drops,
        "  }",
        "}",
        "",
    ])


def read_inventory(path):
    with Path(path).open("rb") as stream:
        raw = stream.read(MAX_INVENTORY + 1)
    if len(raw) > MAX_INVENTORY:
        raise ValueError("Inventory exceeds size limit")
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise ValueError("Duplicate inventory field")
            result[key] = value
        return result
    return json.loads(raw, object_pairs_hook=pairs)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--interface", default="sbwg-managed", choices=INTERFACES)
    parser.add_argument("--inventory", help="Reviewed nonsecret inventory; omitted = disabled")
    args = parser.parse_args()
    try:
        inventory = read_inventory(args.inventory) if args.inventory else None
        if args.inventory and inventory is None:
            raise ValueError("Explicit inventory cannot be null")
        text = render(args.interface, inventory)
    except (ValueError, TypeError, OSError):
        raise SystemExit("Managed RADIUS inventory rejected; no policy rendered") from None
    sys.stdout.write(text)


if __name__ == "__main__":
    main()
