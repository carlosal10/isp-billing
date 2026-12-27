"""Render a dedicated WireGuard namespace's nftables isolation policy.

This command writes policy text to stdout only. It never invokes nft, Docker,
or modifies a network interface. Operator must check and apply it only in a
disposable/dedicated gateway namespace; never use against wg-easy.
"""
import argparse
import ipaddress
import re

PRIVATE = tuple(ipaddress.ip_network(n) for n in
                ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'))


def render(interface, subnet):
    if not isinstance(interface, str) or not re.fullmatch(r'sbwg-[A-Za-z0-9_-]{1,10}', interface):
        raise ValueError('Use a dedicated sbwg-* interface')
    network = ipaddress.IPv4Network(subnet, strict=True)
    if not 16 <= network.prefixlen <= 30 or not any(network.subnet_of(p) for p in PRIVATE):
        raise ValueError('Invalid private managed IPv4 subnet')
    # New sessions may only originate from this isolated namespace toward
    # the RouterOS API, never from a peer to the gateway or through it.
    # No IPv6 exception: the catch-all rules also block IPv6 tunnel traffic.
    return f'''table inet swiftbridge_managed_isolation {{
  chain forward {{
    type filter hook forward priority -50; policy accept;
    iifname "{interface}" counter drop
    oifname "{interface}" counter drop
  }}
  chain input {{
    type filter hook input priority -50; policy accept;
    iifname "{interface}" ip saddr {network} tcp sport 8728 ct state established counter accept
    iifname "{interface}" counter drop
  }}
  chain output {{
    type filter hook output priority -50; policy accept;
    oifname "{interface}" ip daddr {network} tcp dport 8728 ct state {{ new, established }} counter accept
    oifname "{interface}" counter drop
  }}
}}
'''


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--interface', required=True)
    parser.add_argument('--subnet', required=True)
    args = parser.parse_args()
    print(render(args.interface, args.subnet), end='')
