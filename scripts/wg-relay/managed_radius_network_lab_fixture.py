"""Synthetic namespace lab fixture; not a production RADIUS service or sender."""
import argparse
import hashlib
import errno
import os
import hmac
import ipaddress
import re
import socket
import struct
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "radius-accounting"))
from radius_disconnect import attributes, request, verify_response

OTHER = "IncorrectSyntheticSecret1234567"
SESSION = "namespace-fixture-session"
USER = "namespace-fixture"
MESSAGE = b"SB-NETWORK-LAB"


def secret_for(nas):
    return "SyntheticOnlyRadiusSecret" + str(ipaddress.IPv4Address(nas)).replace(".", "_")


def ack_exact(packet, nas, secret=None, now=None):
    secret = secret or secret_for(nas)
    if len(packet) < 20 or packet[0] != 40 or int.from_bytes(packet[2:4], "big") != len(packet):
        return None
    try:
        attrs = {kind: value for kind, _, value in attributes(packet)}
        timestamp = struct.unpack("!I", attrs[55])[0]
        if now is not None and abs(now-timestamp)>30:
            return None
        expected = request(USER, SESSION, nas, secret, identifier=packet[1], now=timestamp)
    except (KeyError, ValueError, struct.error):
        return None
    if not hmac.compare_digest(expected, packet):
        return None
    prefix = struct.pack("!BBH", 41, packet[1], 20)
    response = hashlib.md5(prefix + packet[4:20] + secret.encode("ascii")).digest()
    return prefix + response


def serve(host, port, nas=None):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.bind((host, port))
        while True:
            packet, source = sock.recvfrom(4097)
            print(f"RX {source[0]} PORT {port}", flush=True)
            reply = ack_exact(packet, nas, now=int(time.time())) if nas else (MESSAGE if packet == MESSAGE else None)
            if reply:
                sock.sendto(reply, source)


def probe(source, target, port, expected, kind):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.settimeout(1.5)
        sock.bind((source, 0))
        sock.connect((target, port))
        packet = MESSAGE
        if kind != "echo":
            packet = request(USER, SESSION, target, OTHER if kind == "forged" else secret_for(target))
        try:
            sock.send(packet)
            reply = sock.recv(4097)
        except TimeoutError:
            if expected == "BLOCKED":
                return
            raise
        except OSError as exc:
            if expected == "BLOCKED" and exc.errno in (errno.EPERM, errno.EACCES, errno.ECONNREFUSED):
                return
            raise
        if expected == "BLOCKED":
            raise RuntimeError("Lab isolation failure: unexpected response")
        if kind == "echo":
            if reply != MESSAGE:
                raise RuntimeError("Unexpected fixture echo")
        elif verify_response(packet, reply, secret_for(target)) != "acknowledged":
            raise RuntimeError("Disconnect acknowledgement not authenticated")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--namespace", required=True)
    commands = parser.add_subparsers(dest="command", required=True)
    server = commands.add_parser("serve")
    server.add_argument("host")
    server.add_argument("port", type=int, choices=(1700, 1812, 1813, 3799))
    server.add_argument("--nas")
    client = commands.add_parser("probe")
    client.add_argument("source")
    client.add_argument("target")
    client.add_argument("port", type=int, choices=(1700, 1812, 1813, 3799))
    client.add_argument("expected", choices=("ALLOWED", "BLOCKED"))
    client.add_argument("kind", choices=("echo", "disconnect", "forged"))
    args = parser.parse_args()
    # Require both the exact named namespace inode and expected isolated
    # interface shape before creating any socket or listener.
    if not re.fullmatch(r"sbrad-[habc]-[a-f0-9]{8}", args.namespace):
        raise SystemExit("Fixture requires an exact disposable namespace")
    try:
        current = os.stat("/proc/self/ns/net")
        expected = os.stat("/run/netns/" + args.namespace)
    except OSError:
        raise SystemExit("Fixture namespace could not be verified") from None
    if (current.st_dev, current.st_ino) != (expected.st_dev, expected.st_ino):
        raise SystemExit("Fixture is outside its disposable namespace")
    names = {name for _, name in socket.if_nameindex()}
    if "sbwg-radius-lab" not in names or any(name not in ("lo", "sbwg-radius-lab") and not re.fullmatch(r"[hp][abc][a-f0-9]{8}", name) for name in names):
        raise SystemExit("Fixture must run in an isolated named lab network namespace")
    ranges = tuple(ipaddress.IPv4Network(n) for n in ("10.77.0.0/24", "192.0.2.0/24", "198.51.100.0/24", "203.0.113.0/24"))
    def checked(value, wildcard=False):
        address = ipaddress.IPv4Address(value)
        if wildcard and address.is_unspecified:
            return
        if not any(address in n for n in ranges):
            raise ValueError("Fixture address outside synthetic network")
    if args.command == "serve":
        checked(args.host, wildcard=True)
        if args.nas:
            checked(args.nas)
        serve(args.host, args.port, args.nas)
    else:
        checked(args.source)
        checked(args.target)
        probe(args.source, args.target, args.port, args.expected, args.kind)


if __name__ == "__main__":
    main()
