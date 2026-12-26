import asyncio
import unittest
from relay import config, Relay


class ConfigTests(unittest.TestCase):
    def test_allowlisted_mapping(self):
        self.assertEqual(config({'WG_RELAY_BIND':'10.42.42.42', 'WG_RELAY_ALLOWED_SOURCE':'10.42.42.1', 'WG_RELAY_MAP_JSON':'{"18728":"10.8.0.2"}'}), ('10.42.42.42','10.42.42.1',{18728:'10.8.0.2'}))

    def test_invalid_destinations_and_wildcard(self):
        for mapping in ('{"18728":"8.8.8.8"}', '{"22":"10.8.0.2"}', '{"18728":"10.42.42.42"}', '{"18728":"10.8.0.2","18729":"10.8.0.2"}'):
            with self.assertRaises(ValueError):
                config({'WG_RELAY_BIND':'10.42.42.42', 'WG_RELAY_ALLOWED_SOURCE':'10.42.42.1', 'WG_RELAY_MAP_JSON':mapping})
        with self.assertRaises(ValueError):
            config({'WG_RELAY_BIND':'0.0.0.0', 'WG_RELAY_ALLOWED_SOURCE':'10.42.42.1', 'WG_RELAY_MAP_JSON':'{"18728":"10.8.0.2"}'})


class TransportTests(unittest.IsolatedAsyncioTestCase):
    async def test_bytes_forward_only_for_allowed_source(self):
        async def echo(r,w):
            try:
                while data := await r.read(65536):
                    w.write(data)
                    await w.drain()
            finally:
                w.close()
                await w.wait_closed()
        async with await asyncio.start_server(echo, '127.0.0.1', 0) as router:
            port = router.sockets[0].getsockname()[1]
            relay = Relay('127.0.0.1')
            async with await asyncio.start_server(lambda r,w: relay.handle(r,w,'127.0.0.1',port), '127.0.0.1',0) as proxy:
                r,w = await asyncio.open_connection('127.0.0.1',proxy.sockets[0].getsockname()[1])
                w.write(b'router data'); await w.drain()
                self.assertEqual(await asyncio.wait_for(r.readexactly(11),2), b'router data')
                w.close(); await w.wait_closed()
            relay.source = '10.42.42.1'
            async with await asyncio.start_server(lambda r,w: relay.handle(r,w,'127.0.0.1',port), '127.0.0.1',0) as proxy:
                r,w = await asyncio.open_connection('127.0.0.1',proxy.sockets[0].getsockname()[1])
                self.assertEqual(await asyncio.wait_for(r.read(),2), b'')
                w.close(); await w.wait_closed()


if __name__ == '__main__':
    unittest.main()
