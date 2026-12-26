"""Read-only gateway peer observation. Never reads private keys or changes wg."""
import argparse
import ipaddress
import json
import os
import re
import subprocess
import tempfile
import time
from pathlib import Path


def parse_allowed_ips(raw):
    peers, ambiguous = {}, set()
    for line in raw.splitlines():
        parts = line.split()
        if not parts:
            continue
        public = parts[0]
        if not re.fullmatch(r'[A-Za-z0-9+/]{43}=',public):
            raise ValueError('Invalid peer output')
        for entry in parts[1:]:
            entry=entry.rstrip(',')
            if entry == '(none)':
                continue
            network=ipaddress.ip_network(entry,strict=True)
            if network.version!=4 or network.prefixlen!=32:
                continue
            ip=str(network.network_address)
            if ip in peers and peers[ip]!=public:
                ambiguous.add(ip)
            peers[ip]=public
    return {ip:public for ip,public in peers.items() if ip not in ambiguous}


def write_snapshot(output, peers, clock=time.time):
    output=Path(output)
    # Parent must be created by the operator and mounted read-only by the relay.
    fd,temp=tempfile.mkstemp(dir=output.parent,prefix='.peer-snapshot-')
    try:
        with os.fdopen(fd,'w') as f:
            os.fchmod(f.fileno(),0o644)
            json.dump({'observedAt':int(clock()),'peers':peers},f,separators=(',',':'))
            f.flush()
            os.fsync(f.fileno())
        os.replace(temp,output)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def main():
    p=argparse.ArgumentParser()
    p.add_argument('--interface',default='wg0')
    p.add_argument('--container',default='')
    p.add_argument('--output',required=True)
    p.add_argument('--watch',action='store_true')
    a=p.parse_args()
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,15}',a.interface) or (a.container and not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,63}',a.container)):
        p.error('Invalid container/interface')
    command=(['docker','exec',a.container] if a.container else [])+['wg','show',a.interface,'allowed-ips']
    while True:
        try:
            raw=subprocess.check_output(command,text=True,timeout=4,stderr=subprocess.DEVNULL)
            write_snapshot(a.output,parse_allowed_ips(raw))
        except (subprocess.SubprocessError,OSError,ValueError):
            # Fail closed as soon as observation fails, even before the old TTL.
            try:write_snapshot(a.output,{})
            except OSError:pass
            if not a.watch:raise SystemExit(1)
        if not a.watch:break
        time.sleep(5)


if __name__=='__main__':main()
