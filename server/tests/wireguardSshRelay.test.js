'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const net = require('node:net');
const { createHash } = require('node:crypto');
const { Server, utils } = require('ssh2');
const { selectRelay, createRelay, verifyHostKey, parseRoutes } = require('../utils/wireguardSshRelay');
const { createConnectionManager } = require('../utils/mikrotikConnectionManager');
const tenantId = '1234567890abcdef12345678';
const routerId = 'abcdef1234567890abcdef12';
const route = { tenantId, routerId, tunnelHost: '10.8.0.2', relayHost: '10.42.42.42', relayPort: 18728 };
const cfg = { id: routerId, host: route.tunnelHost, port: 8728, user: 'reader', password: 'test-only', tls: false, timeout: 5000 };
const routeEnv = { WG_RELAY_ENABLED: 'true', WG_RELAY_ROUTES_JSON: JSON.stringify([route]) };
const { generateTestEd25519PrivateKey: key } = require('../testing/sshFixtureKey');
const fingerprint = data => `SHA256:${createHash('sha256').update(data).digest('base64').replace(/=+$/, '')}`;

test('relay is opt-in and bound to exact tenant/router and expected source', () => {
  assert.equal(selectRelay(tenantId, cfg, {}), null);
  assert.deepEqual(selectRelay(tenantId, cfg, routeEnv), route);
  assert.throws(() => selectRelay('000000000000000000000001', cfg, routeEnv), /WG_RELAY_NOT_ALLOWED/);
  assert.throws(() => selectRelay(tenantId, { ...cfg, id: '000000000000000000000001' }, routeEnv), /WG_RELAY_NOT_ALLOWED/);
  assert.throws(() => selectRelay(tenantId, { ...cfg, host: '10.8.0.3' }, routeEnv), /WG_RELAY_CONFIGURATION/);
  assert.throws(() => selectRelay(tenantId, { ...cfg, tls: true, port: 8729 }, routeEnv), /WG_RELAY_CONFIGURATION/);
  assert.throws(() => selectRelay(tenantId, { ...cfg, id: '000000000000000000000001', host: '192.168.0.1' }, routeEnv), /WG_RELAY_NOT_ALLOWED/);
  assert.throws(() => parseRoutes(JSON.stringify([{ ...route, relayHost: '8.8.8.8' }])), /WG_RELAY_CONFIGURATION/);
  assert.throws(() => parseRoutes(JSON.stringify([route, route])), /WG_RELAY_CONFIGURATION/);
  assert.throws(() => parseRoutes('{'), /WG_RELAY_CONFIGURATION/);
});
test('host key must match the explicit SHA-256 pin', () => {
  const bytes = Buffer.from('test key');
  assert.equal(verifyHostKey(fingerprint(bytes), bytes), true);
  assert.equal(verifyHostKey(fingerprint(Buffer.from('other key')), bytes), false);
  assert.equal(verifyHostKey('', bytes), false);
});
test('prohibit writes and preserve direct connection behavior', async () => {
  let forwards = 0, clients = 0;
  class Mock extends EventEmitter {
    async connect() { clients++; }
    async write() { return [{ name: 'mock' }]; }
    async close() {}
  }
  const manager = createConnectionManager({ clientFactory: () => new Mock(), relaySelector: (id, config) => selectRelay(id, config, routeEnv), relayFactory: () => { forwards++; return { ready: Promise.resolve({ host: '127.0.0.1', port: 12345 }), close() {} }; } });
  manager.setConfigLoader(async () => cfg);
  await assert.rejects(manager.sendCommand('/system/identity/set', ['=name=change'], { tenantId }), /WG_RELAY_READ_ONLY/);
  assert.equal(forwards, 0); assert.equal(clients, 0);
  assert.deepEqual(await manager.sendCommand('/system/identity/print', [], { tenantId }), [{ name: 'mock' }]);
  assert.equal(forwards, 1);
  await manager.shutdown();
  const direct = createConnectionManager({ clientFactory: options => { assert.equal(options.host, cfg.host); return new Mock(); }, relaySelector: () => null });
  direct.setConfigLoader(async () => cfg);
  assert.deepEqual(await direct.sendCommand('/system/identity/print', [], { tenantId }), [{ name: 'mock' }]);
  await direct.shutdown();
});
function sentence(words) { return Buffer.concat([...words.map(w => { const b = Buffer.from(w); assert(b.length < 128); return Buffer.concat([Buffer.from([b.length]), b]); }), Buffer.from([0])]); }

test('real SSH transport + actual RouterOS client authenticates and reads a mocked identity', { timeout: 20000 }, async t => {
  const hostKey = key(), clientKey = key();
  const hostPublic = utils.parseKey(hostKey).getPublicSSH();
  const clientPublic = utils.parseKey(clientKey);
  const sockets = new Set(), sshs = new Set(), seen = [];
  const router = net.createServer(sock => {
    sockets.add(sock); sock.on('close', () => sockets.delete(sock)); sock.on('error', () => {});
    let buf = Buffer.alloc(0), words = [];
    sock.on('data', bytes => {
      buf = Buffer.concat([buf, bytes]);
      while (buf.length && buf.length >= buf[0]+1) {
        const n = buf[0], w = buf.subarray(1, n+1).toString(); buf = buf.subarray(n+1);
        if (n) { words.push(w); continue; }
        const command = words[0], tag = words.find(word => word.startsWith('.tag='));
        const reply = out => sock.write(sentence([...out, ...(tag ? [tag] : [])]));
        seen.push(command);
        if (command === '/login') {
          assert(words.includes('=name=reader')); assert(words.includes('=password=test-only')); reply(['!done']);
        } else if (command === '/system/identity/print') { reply(['!re', '=name=mock-router']); reply(['!done']); }
        else reply(['!trap', '=message=unexpected']);
        words = [];
      }
    });
  });
  router.listen(0, '127.0.0.1'); await once(router, 'listening');
  const ssh = new Server({ hostKeys: [hostKey] }, conn => {
    sshs.add(conn); conn.on('close', () => sshs.delete(conn)); conn.on('error', () => {});
    conn.on('authentication', ctx => {
      if (ctx.username !== 'relay' || ctx.method !== 'publickey' || !ctx.key.data.equals(clientPublic.getPublicSSH())) return ctx.reject();
      if (!ctx.signature || clientPublic.verify(ctx.blob, ctx.signature, ctx.hashAlgo) === true) ctx.accept(); else ctx.reject();
    });
    conn.on('tcpip', (accept, reject, info) => {
      if (info.destIP !== route.relayHost || info.destPort !== route.relayPort) return reject();
      const upstream = net.connect(router.address().port, '127.0.0.1');
      upstream.on('error', () => reject());
      upstream.once('connect', () => { const channel = accept(); upstream.pipe(channel).pipe(upstream); channel.on('close', () => upstream.destroy()); });
    });
  });
  ssh.listen(0, '127.0.0.1'); await once(ssh, 'listening');
  const env = { ...routeEnv, WG_RELAY_SSH_HOST: '127.0.0.1', WG_RELAY_SSH_PORT: String(ssh.address().port), WG_RELAY_SSH_USER: 'relay', WG_RELAY_SSH_KEY_FILE: '/test/key', WG_RELAY_HOST_KEY_SHA256: fingerprint(hostPublic) };
  env.WG_RELAY_CLIENT_KEY_SHA256 = fingerprint(clientPublic.getPublicSSH());
  const encodedKey = Buffer.from('base64:' + Buffer.from(clientKey).toString('base64') + '\n');
  const manager = createConnectionManager({ relaySelector: (id, config) => selectRelay(id, config, env), relayFactory: (r, ms) => createRelay(r, ms, { env, readKey: () => encodedKey }) });
  manager.setConfigLoader(async () => cfg);
  t.after(async () => { await manager.shutdown(); for (const c of sshs) c.end(); for (const s of sockets) s.destroy(); ssh.close(); router.close(); });
  assert.deepEqual(await manager.sendCommand('/system/identity/print', [], { tenantId, timeoutMs: 10000 }), [{ name: 'mock-router' }]);
  assert.deepEqual(seen, ['/login','/system/identity/print']);
  const wrong = createRelay(route, 3000, { env: { ...env, WG_RELAY_HOST_KEY_SHA256: fingerprint(Buffer.from('wrong')) }, readKey: () => clientKey });
  await assert.rejects(wrong.ready, /WG_RELAY_HOST_KEY_MISMATCH/); wrong.close();
});


test('invalid, missing, or wrong client keys fail before connecting', () => {
  const clientKey = key(), otherKey = key();
  const env = { ...routeEnv, WG_RELAY_SSH_HOST: '127.0.0.1', WG_RELAY_SSH_USER: 'relay', WG_RELAY_SSH_KEY_FILE: '/test/key', WG_RELAY_HOST_KEY_SHA256: fingerprint(Buffer.from('fixture host key')) };
  const never = () => { throw new Error('Must not connect'); };
  assert.throws(() => createRelay(route, 3000, { env, readKey: () => { throw new Error('private path'); }, clientFactory: never }), /WG_RELAY_KEY_FILE_UNREADABLE/);
  assert.throws(() => createRelay(route, 3000, { env, readKey: () => 'invalid private key', clientFactory: never }), /WG_RELAY_PRIVATE_KEY_INVALID/);
  for (const malformed of ['base64:', 'base64:!!!!', 'base64:YQ', 'base64:YQ===', 'base64:YQ==']) {
    assert.throws(() => createRelay(route, 3000, { env, readKey: () => malformed, clientFactory: never }), /WG_RELAY_PRIVATE_KEY_INVALID/);
  }
  const encodedOther = 'base64:' + Buffer.from(otherKey).toString('base64');
  assert.throws(() => createRelay(route, 3000, { env: { ...env, WG_RELAY_CLIENT_KEY_SHA256: fingerprint(utils.parseKey(clientKey).getPublicSSH()) }, readKey: () => encodedOther, clientFactory: never }), /WG_RELAY_CLIENT_KEY_MISMATCH/);
  const publicOnly = utils.parseKey(clientKey).getPublicSSH();
  assert.throws(() => createRelay(route, 3000, { env, readKey: () => publicOnly, clientFactory: never }), /WG_RELAY_PRIVATE_KEY_INVALID/);
  assert.throws(() => createRelay(route, 3000, { env: { ...env, WG_RELAY_CLIENT_KEY_SHA256: fingerprint(utils.parseKey(otherKey).getPublicSSH()) }, readKey: () => clientKey, clientFactory: never }), /WG_RELAY_CLIENT_KEY_MISMATCH/);
});

test('SSH authentication, network errors, and forwarding denials have distinct safe codes', async () => {
  const clientKey = key();
  const env = { ...routeEnv, WG_RELAY_SSH_HOST: '127.0.0.1', WG_RELAY_SSH_USER: 'relay', WG_RELAY_SSH_KEY_FILE: '/test/key', WG_RELAY_HOST_KEY_SHA256: fingerprint(Buffer.from('fixture host key')) };
  class Mock extends EventEmitter { constructor(event, error) { super(); this.event = event; this.error = error; } connect() { this.emit(this.event, this.error); } end() {} forwardOut(a,b,c,d,cb) { cb(new Error('private details')); } }
  for (const [event, error, expected] of [['error', {level:'client-authentication'}, /WG_RELAY_SSH_AUTH_FAILED/], ['error', {code:'ECONNREFUSED'}, /WG_RELAY_SSH_NETWORK_FAILED/], ['ready', undefined, /WG_RELAY_FORWARD_FAILED/]]) {
    const relay = createRelay(route, 3000, { env, readKey: () => clientKey, clientFactory: () => new Mock(event,error) });
    await assert.rejects(relay.ready, expected); relay.close();
  }
});
