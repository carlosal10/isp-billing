"""Single private port for platform-approved, tenant-bound RouterOS routes."""
import asyncio
import base64
import hashlib
import hmac
import ipaddress
import json
import os
import re
import time
from pathlib import Path

from relay import private_ipv4, copy

RANGES = tuple(ipaddress.ip_network(s) for s in ('10.0.0.0/8','172.16.0.0/12','192.168.0.0/16'))
ID = re.compile(r'[a-f0-9]{24}\Z')
NONCE = re.compile(r'[a-f0-9]{32}\Z')
KEY = re.compile(r'[A-Za-z0-9+/]{43}=\Z')
MAX_TICKET = 1024
MAX_PEERS = 4096


def b64url(value):
    if not re.fullmatch(r'[A-Za-z0-9_-]+', value):
        raise ValueError('Invalid encoding')
    decoded = base64.urlsafe_b64decode(value + '=' * (-len(value) % 4))
    if base64.urlsafe_b64encode(decoded).decode().rstrip('=') != value:
        raise ValueError('Invalid encoding')
    return decoded


def valid_key(value):
    if not isinstance(value, str) or not KEY.fullmatch(value):
        return False
    return base64.b64encode(base64.b64decode(value, validate=True)).decode() == value


class Authorizer:
    def __init__(self, secret, cidr, hub, snapshot_path, clock=time.time):
        if len(secret) != 32:
            raise ValueError('Invalid secret')
        self.network = ipaddress.IPv4Network(cidr, strict=True)
        self.hub = ipaddress.IPv4Address(hub)
        if not 16 <= self.network.prefixlen <= 30 or not any(self.network.subnet_of(n) for n in RANGES) or self.hub not in self.network or self.hub in (self.network.network_address,self.network.broadcast_address):
            raise ValueError('Invalid tunnel network')
        self.secret, self.snapshot, self.clock = secret, Path(snapshot_path), clock
        self.seen = {}

    def authorize(self, line):
        now = int(self.clock())
        if len(line) > MAX_TICKET or not line.endswith(b'\n'):
            raise ValueError('Invalid ticket')
        encoded, signature = line[:-1].decode('ascii').split('.')
        mac = hmac.new(self.secret, encoded.encode('ascii'), hashlib.sha256).digest()
        if not hmac.compare_digest(mac, b64url(signature)):
            raise ValueError('Invalid ticket')
        p = json.loads(b64url(encoded))
        if not isinstance(p,dict) or set(p) != {'v','tenantId','routerId','ip','peer','exp','nonce'} or type(p['v']) is not int or p['v'] != 1:
            raise ValueError('Invalid ticket')
        if not all(isinstance(p[n],str) and ID.fullmatch(p[n]) for n in ('tenantId','routerId')) or not isinstance(p['nonce'],str) or not NONCE.fullmatch(p['nonce']) or not valid_key(p['peer']):
            raise ValueError('Invalid ticket')
        if type(p['exp']) is not int or not now < p['exp'] <= now + 25:
            raise ValueError('Expired ticket')
        if not isinstance(p['ip'],str):
            raise ValueError('Invalid destination')
        ip = ipaddress.IPv4Address(p['ip'])
        if ip not in self.network or ip in (self.hub,self.network.network_address,self.network.broadcast_address):
            raise ValueError('Invalid destination')
        self.seen = {n:exp for n,exp in self.seen.items() if exp > now}
        if p['nonce'] in self.seen or len(self.seen) >= 4096:
            raise ValueError('Replay or capacity')
        # Read only an atomically written, operator-owned allowed-ips snapshot;
        # never trust tenant-supplied routing configuration.
        with self.snapshot.open('rb') as f:
            raw = f.read(524289)
        if len(raw) > 524288:
            raise ValueError('Snapshot too large')
        data = json.loads(raw)
        timestamp = data.get('observedAt')
        if type(timestamp) is not int or not now-15 <= timestamp <= now+2:
            raise ValueError('Stale snapshot')
        peers = data.get('peers')
        if not isinstance(peers,dict) or len(peers)>MAX_PEERS or peers.get(str(ip)) != p['peer']:
            raise ValueError('Unverified WireGuard peer')
        self.seen[p['nonce']] = p['exp']
        return str(ip)


class ManagedRelay:
    def __init__(self, source, authorizer, limit=100, dial=asyncio.open_connection):
        self.source,self.auth,self.limit,self.active,self.dial = source,authorizer,limit,0,dial

    async def handle(self,reader,writer):
        peer=writer.get_extra_info('peername')
        if not peer or peer[0]!=self.source or self.active>=self.limit:
            writer.close()
            return
        self.active+=1
        upstream=None
        tasks=[]
        try:
            target=self.auth.authorize(await asyncio.wait_for(reader.readuntil(b'\n'),3))
            remote,upstream=await asyncio.wait_for(self.dial(target,8728),5)
            writer.write(b'OK\n')
            await writer.drain()
            tasks=[asyncio.create_task(copy(reader,upstream)),asyncio.create_task(copy(remote,writer))]
            # Bound cached connections and the window for a changed gateway peer.
            await asyncio.wait(tasks,timeout=60,return_when=asyncio.FIRST_COMPLETED)
        except (OSError,ValueError,TypeError,KeyError,AttributeError,asyncio.TimeoutError,asyncio.IncompleteReadError,asyncio.LimitOverrunError):
            pass
        finally:
            for t in tasks:t.cancel()
            await asyncio.gather(*tasks,return_exceptions=True)
            for w in (upstream,writer):
                if w:w.close()
            self.active-=1


async def main():
    bind=private_ipv4(os.environ['WG_RELAY_BIND'])
    source=private_ipv4(os.environ['WG_RELAY_ALLOWED_SOURCE'])
    port=int(os.environ.get('WG_MANAGED_RELAY_PORT','18730'))
    if not 1024<=port<=65535:raise ValueError('Invalid port')
    raw=Path(os.environ['WG_MANAGED_RELAY_SECRET_FILE']).read_text().strip()
    if not valid_key(raw):raise ValueError('Invalid secret')
    auth=Authorizer(base64.b64decode(raw),os.environ['WG_MANAGED_TUNNEL_CIDR'],os.environ['WG_MANAGED_TUNNEL_HUB_IP'],os.environ['WG_MANAGED_PEER_SNAPSHOT'])
    if ipaddress.IPv4Address(bind) in auth.network or ipaddress.IPv4Address(source) in auth.network:raise ValueError('Relay network overlaps tunnel')
    relay=ManagedRelay(source,auth)
    server=await asyncio.start_server(relay.handle,bind,port,limit=MAX_TICKET)
    async with server:
        print('Managed relay listening privately',flush=True)
        await server.serve_forever()


if __name__=='__main__':
    asyncio.run(main())
