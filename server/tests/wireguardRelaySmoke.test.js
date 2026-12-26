'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runSmoke, smokeConfig, startSmokeServer } = require('../../scripts/test-wireguard-relay');
const env = { SMOKE_ROUTER_HOST: '10.77.0.2', SMOKE_RELAY_HOST: '10.40.0.20', SMOKE_RELAY_PORT: '18728', SMOKE_ROUTER_USERNAME: 'reader', SMOKE_ROUTER_PASSWORD: 'test-only', SMOKE_EXPECTED_IDENTITY: 'fixture-router' };
function fixture(name) {
  let shut = 0, sends = 0;
  return { shutdowns: () => shut, sends: () => sends, managerFactory: options => {
    let loader;
    return { setConfigLoader: fn => { loader = fn; }, sendCommand: async (path, words, opts) => {
      sends++; assert.equal(path, '/system/identity/print'); assert.deepEqual(words, []);
      const saved = await loader(opts.tenantId, { id: opts.serverId });
      assert(saved); assert.equal(saved.user, 'reader'); assert.equal(saved.port, 8728);
      assert.equal(options.relaySelector(opts.tenantId, saved).relayHost, env.SMOKE_RELAY_HOST);
      assert.equal(await loader('other-tenant', { id: opts.serverId }), null);
      return [{ name }];
    }, shutdown: async () => { shut++; } };
  } };
}
test('standalone smoke is relay-only, reads identity and closes manager', async () => {
  const f = fixture(env.SMOKE_EXPECTED_IDENTITY);
  assert.deepEqual(await runSmoke(env, f), { ok: true }); assert.equal(f.shutdowns(), 1); assert.equal(f.sends(), 1);
  assert.equal(require.cache[require.resolve('../App')], undefined);
  assert.equal(require.cache[require.resolve('../jobs/register')], undefined);
});
test('wrong identity fails safely and closes transport; public targets are rejected', async () => {
  const f = fixture('wrong-router');
  await assert.rejects(runSmoke(env, f), /SMOKE_IDENTITY_MISMATCH/); assert.equal(f.shutdowns(), 1);
  assert.throws(() => smokeConfig({ ...env, SMOKE_RELAY_HOST: '8.8.8.8' }), /WG_RELAY_CONFIGURATION/);
  assert.throws(() => smokeConfig({ ...env, SMOKE_ROUTER_PASSWORD: '' }), /SMOKE_CONFIGURATION/);
});
test('health endpoint never triggers new router commands or exposes identity or secrets', async t => {
  let calls = 0;
  const { server, finished } = await startSmokeServer({ env, host: '127.0.0.1', port: 0,
    run: async () => { calls++; }, logger: { log() {}, error() {} } });
  t.after(() => new Promise(resolve => server.close(resolve)));
  assert.equal(await finished, true);
  const url = `http://127.0.0.1:${server.address().port}`;
  for (let i=0;i<2;i++) { const res = await fetch(url+'/health'); assert.equal(res.status, 200); assert.deepEqual(await res.json(), { status: 'passed' }); }
  assert.equal((await fetch(url+'/health', { method: 'POST' })).status, 404); assert.equal(calls, 1);
});
test('failed smoke is not healthy and public status does not include error message', async t => {
  const { server, finished } = await startSmokeServer({ env, host: '127.0.0.1', port: 0, run: async () => { throw new Error('private error details'); }, logger: { log() {}, error() {} } });
  t.after(() => new Promise(resolve => server.close(resolve)));
  assert.equal(await finished, false);
  const res = await fetch(`http://127.0.0.1:${server.address().port}/health`);
  assert.equal(res.status, 503); assert.deepEqual(await res.json(), { status: 'failed' });
});
