"""Private allowlisted TCP relay inside wg-easy's network namespace."""
import asyncio
import ipaddress
import json
import os

_RANGES = tuple(ipaddress.ip_network(s) for s in ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'))


def private_ipv4(value):
    ip = ipaddress.ip_address(value)
    if not isinstance(ip, ipaddress.IPv4Address) or not any(ip in n for n in _RANGES):
        raise ValueError('Expected a private IPv4 address')
    return str(ip)


def config(env):
    bind = private_ipv4(env['WG_RELAY_BIND'])
    source = private_ipv4(env['WG_RELAY_ALLOWED_SOURCE'])
    raw = json.loads(env['WG_RELAY_MAP_JSON'])
    if not isinstance(raw, dict) or not 1 <= len(raw) <= 50:
        raise ValueError('Expected 1–50 relay port mappings')
    routes = {}
    for key, destination in raw.items():
        port = int(key)
        if str(port) != key or not 1024 <= port <= 65535:
            raise ValueError('Invalid relay port')
        ip = private_ipv4(destination)
        if ip == bind or ip == source or ip in routes.values():
            raise ValueError('Invalid or duplicate router destination')
        routes[port] = ip
    return bind, source, routes


async def copy(reader, writer):
    while data := await reader.read(65536):
        writer.write(data)
        await writer.drain()


class Relay:
    def __init__(self, source, limit=100):
        self.source, self.limit, self.active = source, limit, 0

    async def handle(self, reader, writer, target, target_port=8728):
        peer = writer.get_extra_info('peername')
        if not peer or peer[0] != self.source or self.active >= self.limit:
            writer.close()
            return
        self.active += 1
        upstream = None
        tasks = []
        try:
            remote_reader, upstream = await asyncio.wait_for(asyncio.open_connection(target, target_port), 5)
            tasks = [asyncio.create_task(copy(reader, upstream)), asyncio.create_task(copy(remote_reader, writer))]
            await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        except (OSError, asyncio.TimeoutError):
            pass
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            for stream in (upstream, writer):
                if stream:
                    stream.close()
            self.active -= 1


async def main():
    bind, source, routes = config(os.environ)
    relay = Relay(source)
    servers = []
    try:
        for port, target in routes.items():
            # This endpoint is fixed by admin config, not by remote request data.
            server = await asyncio.start_server(lambda r, w, ip=target: relay.handle(r, w, ip), bind, port)
            servers.append(server)
            print(f'Listening on private relay port {port}', flush=True)
        await asyncio.gather(*(server.serve_forever() for server in servers))
    finally:
        for server in servers:
            server.close()
        await asyncio.gather(*(server.wait_closed() for server in servers))


if __name__ == '__main__':
    asyncio.run(main())
