"""Incremental peer lifecycle for a DISTINCT, platform-owned WireGuard interface.

Dry-run by default. Never syncconf, rotate the hub key, modify firewall rules, or
adopt/remove peers the agent did not create. Do not run against existing wg-easy.
"""
import argparse
import base64
import fcntl
import ipaddress
import json
import os
import re
import subprocess
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

KEY=re.compile(r'[A-Za-z0-9+/]{43}=\Z')
PRIVATE=tuple(ipaddress.ip_network(n) for n in ('10.0.0.0/8','172.16.0.0/12','192.168.0.0/16'))


def valid_key(k):
    return isinstance(k,str) and KEY.fullmatch(k) and base64.b64encode(base64.b64decode(k,validate=True)).decode()==k


def desired_peers(payload,hub,cidr,hub_address):
    n=ipaddress.IPv4Network(cidr,strict=True)
    h=ipaddress.IPv4Address(hub_address)
    if not valid_key(hub) or not 16<=n.prefixlen<=30 or not any(n.subnet_of(x) for x in PRIVATE) or h not in n or h in (n.network_address,n.broadcast_address):
        raise ValueError('Invalid managed gateway identity')
    if payload.get('ok') is not True or payload.get('hubPublicKey')!=hub or payload.get('subnet')!=cidr or payload.get('hubAddress')!=hub_address:
        raise ValueError('Mismatched managed gateway identity')
    rows=payload.get('peers')
    if not isinstance(rows,list) or len(rows)>4096:raise ValueError('Invalid desired inventory')
    result={}
    used=set()
    for row in rows:
        if not isinstance(row,dict) or set(row)!={'publicKey','tunnelIp'} or not valid_key(row['publicKey']) or not isinstance(row['tunnelIp'],str):
            raise ValueError('Invalid desired peer')
        addr=ipaddress.IPv4Address(row['tunnelIp'])
        k=row['publicKey']
        if addr not in n or addr in (h,n.network_address,n.broadcast_address) or addr in used or k in result or k==hub:
            raise ValueError('Duplicate or invalid managed address/key')
        used.add(addr);result[k]=str(addr)
    return result


def actual_peers(stdout):
    result={}
    for line in stdout.splitlines():
        parts=line.split()
        if not parts:continue
        if not valid_key(parts[0]) or parts[0] in result:raise ValueError('Invalid WireGuard peer listing')
        result[parts[0]]=[ipaddress.ip_network(v.rstrip(','),strict=True) for v in parts[1:] if v!='(none)']
    return result


def build_plan(desired,actual,owned):
    """Return only safe individual changes. Refuse all changes on drift/conflict."""
    if len(owned)>4096:raise ValueError('Invalid ownership state')
    for k,ip in owned.items():
        if not valid_key(k):raise ValueError('Invalid ownership state')
        expected=ipaddress.IPv4Network(ip+'/32')
        if k in actual and actual[k]!=[expected]:raise ValueError('Owned peer has unexpected configuration')
        if k in desired and desired[k]!=ip:raise ValueError('Managed address reassignment is prohibited')
    for k,ip in desired.items():
        addr=ipaddress.IPv4Address(ip)
        if k in actual and k not in owned:raise ValueError('Existing unowned peer cannot be adopted')
        for other,nets in actual.items():
            if other!=k and any(n.version==4 and addr in n for n in nets):
                raise ValueError('Managed address overlaps an existing peer')
    plan=[]
    for k,ip in owned.items():
        if k not in desired:plan.append(('remove' if k in actual else 'forget',k,ip))
    for k,ip in desired.items():
        if k not in actual:plan.append(('add',k,ip))
    return plan


def load_state(path,hub,iface):
    if not path.exists():return {}
    if path.stat().st_size>524288:raise ValueError('Ownership state too large')
    raw=json.loads(path.read_text())
    if raw.get('hub')!=hub or raw.get('interface')!=iface or not isinstance(raw.get('owned'),dict):
        raise ValueError('Ownership file does not belong to this interface')
    return raw['owned']


def save_state(path,hub,iface,owned):
    fd,tmp=tempfile.mkstemp(dir=path.parent,prefix='.managed-peers-')
    try:
        with os.fdopen(fd,'w') as f:
            os.fchmod(f.fileno(),0o600)
            json.dump({'hub':hub,'interface':iface,'owned':owned},f,separators=(',',':'))
            f.flush();os.fsync(f.fileno())
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*_args,**_kwargs):return None


def fetch_inventory(base,token):
    u=urllib.parse.urlparse(base)
    if u.scheme!='https' or not u.hostname or u.username or u.password or u.path not in ('','/') or u.query or u.fragment:
        raise ValueError('Expected HTTPS API origin without a path')
    if not valid_key(token):raise ValueError('Invalid gateway credential')
    endpoint=base.rstrip('/')+'/gateway-api/managed-wireguard/peers'
    req=urllib.request.Request(endpoint,headers={'Authorization':'Bearer '+token,'Accept':'application/json'})
    # Do not send this gateway credential to a different URL via redirects.
    with urllib.request.build_opener(NoRedirect()).open(req,timeout=10) as r:
        raw=r.read(1048577)
    if len(raw)>1048576:raise ValueError('Inventory response too large')
    return json.loads(raw)


def managed_wg_command(container, interface):
    if not re.fullmatch(r'sbwg-[A-Za-z0-9_-]{1,10}',interface):
        raise ValueError('Only a dedicated sbwg-* interface is permitted')
    if not container:
        return ['wg']
    if container == 'swiftbridge-managed-gateway':
        if interface != 'sbwg-managed':
            raise ValueError('Permanent gateway requires its dedicated interface')
    elif not re.fullmatch(r'sbwg-[A-Za-z0-9_.-]{1,50}',container):
        raise ValueError('Only dedicated gateway containers are permitted')
    return ['docker','exec',container,'wg']


def run_once(args):
    prefix=managed_wg_command(args.container,args.interface)
    p=Path(args.state)
    if not p.parent.is_dir():raise ValueError('Operator must create private ownership-state directory')
    if p.parent.stat().st_mode & 0o077:raise ValueError('Ownership-state directory must be private')
    with open(p.parent/'.agent.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        def show(field):return subprocess.check_output(prefix+['show',args.interface,field],text=True,timeout=5,stderr=subprocess.DEVNULL).strip()
        if show('public-key')!=args.hub_key:raise ValueError('Interface public key mismatch')
        desired=desired_peers(fetch_inventory(args.api,Path(args.token_file).read_text().strip()),args.hub_key,args.subnet,args.hub_address)
        actual=actual_peers(show('allowed-ips'))
        owned=load_state(p,args.hub_key,args.interface)
        plan=build_plan(desired,actual,owned)
        print('Managed peer plan:',sum(a=='add' for a,_,_ in plan),'add,',sum(a=='remove' for a,_,_ in plan),'remove',flush=True)
        if not args.apply:return
        for action,k,ip in plan:
            if show('public-key')!=args.hub_key:raise ValueError('Interface public key changed')
            # Re-observe peer state immediately before each operation.
            actual=actual_peers(show('allowed-ips'))
            if (action,k,ip) not in build_plan(desired,actual,owned):raise ValueError('Gateway state changed; retry')
            if action=='add':
                owned[k]=ip
                # Persist intent before adding so a crash after wg set cannot
                # strand a new peer as unowned. A failed add is retried safely.
                save_state(p,args.hub_key,args.interface,owned)
                subprocess.run(prefix+['set',args.interface,'peer',k,'allowed-ips',ip+'/32'],check=True,timeout=5,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            elif action=='remove':
                subprocess.run(prefix+['set',args.interface,'peer',k,'remove'],check=True,timeout=5,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
                owned.pop(k,None)
            else:owned.pop(k,None)
            save_state(p,args.hub_key,args.interface,owned)


class EventSchedule:
    """Local-only idle checks. Bounded cloud calls on boot, wake, or recovery."""
    def __init__(self, now, fallback=43200):
        if fallback<21600:raise ValueError('Recovery interval must be at least six hours')
        self.fallback=fallback
        self.next_recovery=now
        self.retry_at=None
        self.failures=0
        self.last_attempt=float('-inf')

    def due(self,now,pending):
        return now-self.last_attempt>=10 and (pending or now>=self.next_recovery or (self.retry_at is not None and now>=self.retry_at))

    def attempted(self,now,ok):
        self.last_attempt=now
        self.next_recovery=now+self.fallback
        if ok:
            self.failures=0;self.retry_at=None
        else:
            self.failures+=1
            self.retry_at=now+(75 if self.failures==1 else 120) if self.failures<=2 else None
            if self.failures>2:self.failures=0


def local_peer_drift(args, wall=time.time):
    """Detect loss of owned peers on local container restart without cloud polling."""
    if not args.snapshot_file:return None
    try:
        path=Path(args.snapshot_file)
        if path.stat().st_size>524288:return None
        snapshot=json.loads(path.read_text())
        timestamp=snapshot.get('observedAt')
        if type(timestamp) is not int or not wall()-15<=timestamp<=wall()+2:return None
        peers=snapshot.get('peers')
        if not isinstance(peers,dict):return None
        owned=load_state(Path(args.state),args.hub_key,args.interface)
        return any(peers.get(ip)!=k for k,ip in owned.items())
    except (OSError,ValueError,TypeError,AttributeError):return None


def event_loop(args, clock=time.monotonic, sleep=time.sleep, reconcile=run_once):
    wake=Path(args.wake_dir)
    if not wake.is_dir() or wake.is_symlink():raise ValueError('Dedicated wake directory required')
    marker=wake/'pending'
    # A crash after marker consumption is recovered by the mandatory boot run.
    schedule=EventSchedule(clock(),args.fallback_seconds)
    print('Managed enrollment event-driven; no idle cloud polling',flush=True)
    next_local=clock()
    last_drift=False
    drift_pending=False
    while True:
        now=clock()
        if now>=next_local:
            drift=local_peer_drift(args)
            if drift is not None:
                if drift and not last_drift:drift_pending=True
                last_drift=drift
            next_local=now+30
        if not schedule.due(now,marker.exists() or drift_pending):
            sleep(2);continue
        # Unlink before fetching: a concurrent new notification can recreate it,
        # and will not be lost by the completion of the current reconciliation.
        try:marker.unlink()
        except FileNotFoundError:pass
        drift_pending=False
        ok=False
        try:
            reconcile(args);ok=True
        except (OSError,ValueError,TypeError,KeyError,AttributeError,subprocess.SubprocessError) as ex:
            print('Managed peer reconciliation refused:',type(ex).__name__,flush=True)
        schedule.attempted(clock(),ok)
        sleep(2)


def main():
    p=argparse.ArgumentParser()
    p.add_argument('--api',required=True);p.add_argument('--token-file',required=True)
    p.add_argument('--interface',required=True);p.add_argument('--container',default='')
    p.add_argument('--hub-key',required=True);p.add_argument('--subnet',required=True);p.add_argument('--hub-address',required=True)
    p.add_argument('--state',required=True);p.add_argument('--apply',action='store_true');p.add_argument('--watch',action='store_true')
    p.add_argument('--event-driven',action='store_true');p.add_argument('--wake-dir');p.add_argument('--snapshot-file');p.add_argument('--fallback-seconds',type=int,default=43200)
    args=p.parse_args()
    if args.event_driven:
        if args.watch or not args.apply or not args.wake_dir:p.error('Event-driven requires --apply and --wake-dir, not --watch')
        event_loop(args);return
    if args.wake_dir:p.error('Wake directory requires event-driven mode')
    while True:
        try:run_once(args)
        except (OSError,ValueError,TypeError,KeyError,AttributeError,subprocess.SubprocessError) as ex:
            # Do not print raw HTTP responses, credentials, or router data.
            print('Managed peer reconciliation refused:',type(ex).__name__,flush=True)
            if not args.watch:raise SystemExit(1)
        if not args.watch:break
        time.sleep(10)


if __name__=='__main__':main()
