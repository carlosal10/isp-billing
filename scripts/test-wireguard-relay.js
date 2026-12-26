'use strict';
// Standalone read-only relay smoke test. Intentionally never imports App, MongoDB,
// payment handlers or job registration. The optional HTTP endpoint only reports status.
const http = require('node:http');
const { createConnectionManager } = require('../server/utils/mikrotikConnectionManager');
const { selectRelay, createRelay } = require('../server/utils/wireguardSshRelay');
const { connectionDiagnostic } = require('../server/services/routerConnectionDiagnostics');
const tenantId = '000000000000000000000001';
const routerId = '000000000000000000000002';
const fail = code => Object.assign(new Error(code), { code });

function smokeConfig(env) {
  for (const k of ['SMOKE_ROUTER_HOST','SMOKE_RELAY_HOST','SMOKE_RELAY_PORT','SMOKE_ROUTER_USERNAME','SMOKE_ROUTER_PASSWORD','SMOKE_EXPECTED_IDENTITY']) {
    if (typeof env[k] !== 'string' || !env[k].trim()) throw fail('SMOKE_CONFIGURATION');
  }
  const cfg = { id: routerId, host: env.SMOKE_ROUTER_HOST, port: 8728, user: env.SMOKE_ROUTER_USERNAME,
    password: env.SMOKE_ROUTER_PASSWORD, tls: false, timeout: 20000 };
  const route = { tenantId, routerId, tunnelHost: cfg.host, relayHost: env.SMOKE_RELAY_HOST, relayPort: Number(env.SMOKE_RELAY_PORT) };
  const relayEnv = { ...env, WG_RELAY_ENABLED: 'true', WG_RELAY_ROUTES_JSON: JSON.stringify([route]) };
  // Validate the private relay route now, and fail closed even if the outer env omitted the relay flag.
  selectRelay(tenantId, cfg, relayEnv);
  return { cfg, relayEnv, expected: env.SMOKE_EXPECTED_IDENTITY };
}

async function runSmoke(env = process.env, { managerFactory = createConnectionManager } = {}) {
  const { cfg, relayEnv, expected } = smokeConfig(env);
  const manager = managerFactory({ relaySelector: (id, saved) => selectRelay(id, saved, relayEnv),
    relayFactory: (route, budget) => createRelay(route, budget, { env: relayEnv }) });
  try {
    manager.setConfigLoader(async (id, selector) => id === tenantId && selector.id === routerId ? cfg : null);
    const result = await manager.sendCommand('/system/identity/print', [], { tenantId, serverId: routerId, timeoutMs: 25000, retryCount: 1 });
    if (!Array.isArray(result) || result[0]?.name !== expected) throw fail('SMOKE_IDENTITY_MISMATCH');
    return { ok: true };
  } finally { await manager.shutdown(); }
}
function safeError(error) {
  if (['SMOKE_CONFIGURATION','SMOKE_IDENTITY_MISMATCH','WG_RELAY_CONFIGURATION','WG_RELAY_NOT_ALLOWED','WG_RELAY_UNAVAILABLE','WG_RELAY_KEY_FILE_UNREADABLE','WG_RELAY_PRIVATE_KEY_INVALID','WG_RELAY_CLIENT_KEY_MISMATCH','WG_RELAY_HOST_KEY_MISMATCH','WG_RELAY_SSH_AUTH_FAILED','WG_RELAY_SSH_TIMEOUT','WG_RELAY_SSH_NETWORK_FAILED','WG_RELAY_SSH_HANDSHAKE_FAILED','WG_RELAY_SSH_START_FAILED','WG_RELAY_FORWARD_FAILED','WG_RELAY_FORWARD_TIMEOUT'].includes(error?.code)) return error.code;
  return connectionDiagnostic(error).code;
}
async function startSmokeServer({ env = process.env, port = Number(env.PORT || 10000), host = '0.0.0.0', run = runSmoke, logger = console } = {}) {
  let status = 'pending';
  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/health') { res.writeHead(404); res.end(); return; }
    res.writeHead(status === 'passed' ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ status }));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => { server.removeListener('error', reject); resolve(); });
  });
  const finished = Promise.resolve().then(() => run(env)).then(() => {
    status = 'passed'; logger.log('RELAY SMOKE PASSED: expected RouterOS identity verified'); return true;
  }, error => {
    status = 'failed'; logger.error('RELAY SMOKE FAILED:', safeError(error)); return false;
  });
  return { server, finished };
}
if (require.main === module) {
  const done = process.argv.includes('--serve') ? startSmokeServer() : runSmoke().then(() => console.log('RELAY SMOKE PASSED: expected RouterOS identity verified'));
  done.catch(error => { console.error('RELAY SMOKE FAILED:', safeError(error)); process.exitCode = 1; });
}
module.exports = { runSmoke, smokeConfig, startSmokeServer };
