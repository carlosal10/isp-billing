import asyncio
import base64
import hashlib
import hmac
import json
import tempfile
import time
import unittest
from pathlib import Path
from managed_relay import Authorizer, ManagedRelay
from snapshot_peers import parse_allowed_ips, write_snapshot

SECRET = bytes(range(32))
KEY = base64.b64encode(bytes(range(1,33))).decode()
OTHER = base64.b64encode(bytes(range(2,34))).decode()


def ticket(ip='10.8.0.2', peer=KEY, nonce='a'*32, now=1700000000, **changes):
    p={'v':1,'tenantId':'1'*24,'routerId':'2'*24,'ip':ip,'peer':peer,'exp':now+20,'nonce':nonce}
    p.update(changes)
    body=base64.urlsafe_b64encode(json.dumps(p,separators=(',',':')).encode()).rstrip(b'=')
    sig=base64.urlsafe_b64encode(hmac.new(SECRET,body,hashlib.sha256).digest()).rstrip(b'=')
    return body+b'.'+sig+b'\n'


class AuthorizationTests(unittest.TestCase):
    def setUp(self):
        self.dir=tempfile.TemporaryDirectory()
        self.file=Path(self.dir.name)/'peers.json'
        write_snapshot(self.file,{'10.8.0.2':KEY,'10.8.0.3':OTHER},lambda:1700000000)
        self.auth=Authorizer(SECRET,'10.8.0.0/24','10.8.0.1',self.file,lambda:1700000000)

    def tearDown(self):self.dir.cleanup()

    def test_two_distinct_peers_and_replay_rejected(self):
        self.assertEqual(self.auth.authorize(ticket()),'10.8.0.2')
        self.assertEqual(self.auth.authorize(ticket('10.8.0.3',OTHER,'b'*32)),'10.8.0.3')
        with self.assertRaises(ValueError):self.auth.authorize(ticket())

    def test_forged_outside_hub_wrong_peer_and_expired_fail_closed(self):
        for data in [ticket('8.8.8.8'),ticket('10.8.0.1'),ticket('10.8.0.255'),ticket('10.8.0.3',KEY),ticket(exp=1700000000),ticket(exp=1700001000),ticket()[:-3]+b'aa\n',ticket(tenantId='wrong')]:
            with self.assertRaises(ValueError):self.auth.authorize(data)

    def test_snapshot_stale_or_missing_peer_rejected(self):
        write_snapshot(self.file,{'10.8.0.2':KEY},lambda:1699999900)
        with self.assertRaises(ValueError):self.auth.authorize(ticket())
        write_snapshot(self.file,{},lambda:1700000000)
        with self.assertRaises(ValueError):self.auth.authorize(ticket())

    def test_snapshot_excludes_ambiguous_addresses_and_broad_routes(self):
        raw=f'{KEY}\t10.8.0.2/32, 192.168.88.0/24\n{OTHER}\t10.8.0.2/32, 10.8.0.3/32, fd00::2/128\n'
        self.assertEqual(parse_allowed_ips(raw),{'10.8.0.3':OTHER})


class ForwardingTests(unittest.IsolatedAsyncioTestCase):
    async def test_gateway_ack_and_forwarding_only_after_peer_authorized(self):
        with tempfile.TemporaryDirectory() as d:
            filename=Path(d)/'peers.json'
            now=int(time.time())
            write_snapshot(filename,{'10.8.0.2':KEY},lambda:now)
            auth=Authorizer(SECRET,'10.8.0.0/24','10.8.0.1',filename,lambda:now)
            async def echo(reader,writer):
                data=await reader.read(16);writer.write(data);await writer.drain();writer.close()
            mock=await asyncio.start_server(echo,'127.0.0.1',0)
            dials=[]
            async def dial(host,port):
                dials.append((host,port))
                return await asyncio.open_connection('127.0.0.1',mock.sockets[0].getsockname()[1])
            relay=ManagedRelay('127.0.0.1',auth,dial=dial)
            s=await asyncio.start_server(relay.handle,'127.0.0.1',0,limit=1024)
            async with s,mock:
                r,w=await asyncio.open_connection('127.0.0.1',s.sockets[0].getsockname()[1])
                w.write(ticket('10.8.0.3',KEY,now=now));await w.drain()
                self.assertEqual(await r.read(),b'');w.close();await w.wait_closed()
                self.assertEqual(dials,[])
                r,w=await asyncio.open_connection('127.0.0.1',s.sockets[0].getsockname()[1])
                w.write(ticket(now=now));await w.drain()
                self.assertEqual(await r.readexactly(3),b'OK\n')
                w.write(b'fixture');await w.drain()
                self.assertEqual(await r.readexactly(7),b'fixture')
                w.close();await w.wait_closed()
                self.assertEqual(dials,[('10.8.0.2',8728)])

def wake_ticket(now,nonce='c'*32,**updates):
    p={'v':1,'exp':now+20,'nonce':nonce};p.update(updates)
    body=base64.urlsafe_b64encode(json.dumps(p,separators=(',',':')).encode()).rstrip(b'=')
    sig=base64.urlsafe_b64encode(hmac.new(SECRET,b'swiftbridge-managed-wake-v1:'+body,hashlib.sha256).digest()).rstrip(b'=')
    return b'WAKE1 '+body+b'.'+sig+b'\n'

class WakeTests(unittest.IsolatedAsyncioTestCase):
    async def test_signed_wake_coalesces_and_never_dials_router(self):
        from managed_relay import WakeAuthorizer
        with tempfile.TemporaryDirectory() as d:
            now=int(time.time());root=Path(d)
            snapshot=root/'snapshot';write_snapshot(snapshot,{'10.8.0.2':KEY},lambda:now)
            wake=WakeAuthorizer(SECRET,root,lambda:now)
            auth=Authorizer(SECRET,'10.8.0.0/24','10.8.0.1',snapshot,lambda:now)
            dials=[]
            async def dial(*args):dials.append(args);raise AssertionError('Wake must not dial')
            relay=ManagedRelay('127.0.0.1',auth,dial=dial,wake=wake)
            s=await asyncio.start_server(relay.handle,'127.0.0.1',0,limit=1024)
            async with s:
                async def send(data):
                    r,w=await asyncio.open_connection('127.0.0.1',s.sockets[0].getsockname()[1])
                    w.write(data);await w.drain();out=await r.read();w.close();await w.wait_closed();return out
                for bad in [b'WAKE1 invalid.invalid\n',b'WAKE1 '+ticket(now=now),wake_ticket(now,exp=now),wake_ticket(now,ip='10.8.0.2')]:
                    self.assertEqual(await send(bad),b'')
                    self.assertFalse((root/'pending').exists())
                first=wake_ticket(now)
                self.assertEqual(await send(first),b'OK\n')
                self.assertTrue((root/'pending').is_file())
                self.assertEqual(await send(first),b'')
                self.assertEqual(await send(wake_ticket(now,nonce='d'*32)),b'OK\n')
                self.assertEqual(dials,[])
                (root/'pending').unlink()
                self.assertEqual(await send(wake_ticket(now,nonce='e'*32)),b'OK\n')
                self.assertTrue((root/'pending').exists())
