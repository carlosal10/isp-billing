#!/usr/bin/env python3
"""Interactive root-only configuration. Never put keys in shell history."""
import getpass
import json
import os
import secrets
import sys
from pathlib import Path
from spool import receiver_config, forwarder_config

def ask(label,default=None):
    answer=input(label+(' ['+default+']' if default else '')+': ').strip()
    return answer or default

def main():
    os.umask(0o077)
    rpath, fpath=Path('receiver.json'),Path('forwarder.json')
    if rpath.exists()!=fpath.exists():
        raise SystemExit('One configuration file is missing. Restore the existing pair before editing.')
    if rpath.exists():
        with rpath.open() as f:r=json.load(f)
        with fpath.open() as f:w=json.load(f)
        if sys.argv[1:]!=['--add-router']:
            raise SystemExit('Config already exists. Use --add-router only when adding a new registered router.')
    else:
        r={'bindHost':ask('WireGuard hub IPv4','10.8.0.1'),'routers':[]}
        w={'apiUrl':ask('Exact HTTPS accounting API URL'),'routers':[]}
    router=ask('Registered SwiftBridge router ID')
    ip=ask('Router WireGuard IPv4')
    radius=secrets.token_hex(32)
    api=getpass.getpass('Tenant accounting-only API key (hidden): ').strip()
    r['routers'].append({'sourceIp':ip,'routerId':router,'radiusSecret':radius})
    w['routers'].append({'routerId':router,'apiKey':api})
    receiver_config(r);forwarder_config(w)
    for path,payload in ((rpath,r),(fpath,w)):
        tmp=path.with_suffix('.tmp')
        fd=os.open(tmp,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
        with os.fdopen(fd,'w') as stream:
            json.dump(payload,stream,indent=2)
            stream.write('\n')
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(tmp,path)
    print('Accounting configuration saved privately.')
    print('RADIUS shared secret (enter locally in WinBox; do not share in chat):')
    print(radius)

if __name__=='__main__':
    try:main()
    except (ValueError,KeyError,TypeError): raise SystemExit('Invalid configuration; no credentials printed.') from None
