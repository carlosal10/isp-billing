'use strict';
const net = require('node:net');
const { createHash, timingSafeEqual } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { Client, utils } = require('ssh2');
const { authorizeChannel, wakeGrant, radiusWakeGrant, acknowledgeChannel, managedSshEnv, managedModeEnabled, settings } = require('../services/managedWireGuardRelay');

const failure = code => Object.assign(new Error(code), { code });
const badConfig = () => failure('WG_RELAY_CONFIGURATION');
const port = value => Number.isInteger(value) && value > 0 && value <= 65535;
function privateIPv4(value) {
  if (!net.isIPv4(value)) return false;
  const [a,b] = value.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
function parseRoutes(raw) {
  let routes;
  try { routes = JSON.parse(raw); } catch { throw badConfig(); }
  if (!Array.isArray(routes) || !routes.length || routes.length > 50) throw badConfig();
  const ids = new Set(), targets = new Set();
  for (const r of routes) {
    if (!r || typeof r !== 'object' || Object.keys(r).some(k => !['tenantId','routerId','tunnelHost','relayHost','relayPort'].includes(k)) || !/^[a-f\d]{24}$/i.test(r.tenantId || '') || !/^[a-f\d]{24}$/i.test(r.routerId || '') ||
        !privateIPv4(r.tunnelHost) || !privateIPv4(r.relayHost) || !port(r.relayPort) || r.relayPort < 1024) throw badConfig();
    const id = `${r.tenantId}:${r.routerId}`.toLowerCase(), target = `${r.relayHost}:${r.relayPort}`;
    if (ids.has(id) || targets.has(target)) throw badConfig();
    ids.add(id); targets.add(target);
  }
  return routes;
}
function selectRelay(tenantId, cfg, env = process.env) {
  if (env.WG_RELAY_ENABLED !== 'true') return null;
  const routes = parseRoutes(env.WG_RELAY_ROUTES_JSON);
  const route = routes.find(r => r.tenantId.toLowerCase() === String(tenantId).toLowerCase() && r.routerId.toLowerCase() === String(cfg.id).toLowerCase());
  // Staging mode is fail-closed: no unlisted router may use either transport.
  if (!route) throw failure('WG_RELAY_NOT_ALLOWED');
  if (route.tunnelHost !== cfg.host || Number(cfg.port) !== 8728 || cfg.tls) throw badConfig();
  return route;
}
function verifyHostKey(expected, key) {
  if (typeof expected !== 'string' || !/^SHA256:[A-Za-z0-9+/]{43}$/.test(expected) || !Buffer.isBuffer(key)) return false;
  const actual = `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;
  return timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}
function sshOptions(env, timeoutMs, readKey) {
  const { WG_RELAY_SSH_HOST: host, WG_RELAY_SSH_USER: username, WG_RELAY_SSH_KEY_FILE: keyFile, WG_RELAY_HOST_KEY_SHA256: fingerprint } = env;
  const sshPort = Number(env.WG_RELAY_SSH_PORT || 22);
  if (!host || !username || username === 'root' || !keyFile || !/^SHA256:[A-Za-z0-9+/]{43}$/.test(fingerprint || '') || !port(sshPort)) throw badConfig();
  let privateKey;
  try { privateKey = readKey(keyFile); } catch { throw failure('WG_RELAY_KEY_FILE_UNREADABLE'); }
  // Render's text editor/clipboard can change multiline secret formatting.
  // Accept an explicit single-line base64 envelope carrying the original bytes.
  // Decode strictly; the existing key parsing and fingerprint checks still apply.
  const value = Buffer.isBuffer(privateKey) ? privateKey.toString('utf8').trim() : typeof privateKey === 'string' ? privateKey.trim() : '';
  if (value.startsWith('base64:')) {
    const encoded = value.slice(7);
    if (!encoded || encoded.length > 65536 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw failure('WG_RELAY_PRIVATE_KEY_INVALID');
    privateKey = Buffer.from(encoded, 'base64');
    if (privateKey.toString('base64') !== encoded) throw failure('WG_RELAY_PRIVATE_KEY_INVALID');
  }
  const parsed = utils.parseKey(privateKey);
  if (parsed instanceof Error || Array.isArray(parsed) || !parsed?.isPrivateKey()) throw failure('WG_RELAY_PRIVATE_KEY_INVALID');
  if (env.WG_RELAY_CLIENT_KEY_SHA256 && !verifyHostKey(env.WG_RELAY_CLIENT_KEY_SHA256, parsed.getPublicSSH())) throw failure('WG_RELAY_CLIENT_KEY_MISMATCH');
  return { host, port: sshPort, username, privateKey, readyTimeout: Math.max(100, timeoutMs - 250), keepaliveInterval: 15000, keepaliveCountMax: 3,
    // Pin the exact VPS host public key, and never use password auth or TOFU.
    hostVerifier: key => verifyHostKey(fingerprint, key) };
}

// The legacy RouterOS library accepts host/port rather than an injected stream.
// Expose one ephemeral, loopback-only listener for exactly one API connection.
// Close the listener after accept; the SSH direct-tcpip channel is the data path.
function createRelay(route, timeoutMs, { env = process.env, clientFactory = () => new Client(), readKey = readFileSync } = {}) {
  const options = sshOptions(route.managed ? managedSshEnv(env) : env, timeoutMs, readKey);
  const ssh = clientFactory();
  let listener, channel, socket, timer, closed = false, rejectReady, pinRejected = false, forwarding = false;
  const verify = options.hostVerifier;
  options.hostVerifier = key => { const ok = verify(key); pinRejected = !ok; return ok; };
  function close(code = 'WG_RELAY_UNAVAILABLE') {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    if (listener) { try { listener.close(); } catch {} }
    socket?.destroy(); channel?.destroy();
    try { ssh.end(); } catch {}
    rejectReady?.(failure(code));
  }
  const ready = new Promise((resolve, reject) => {
    rejectReady = reject;
    const abort = () => close(pinRejected ? 'WG_RELAY_HOST_KEY_MISMATCH' : 'WG_RELAY_UNAVAILABLE');
    ssh.on('error', error => {
      if (pinRejected) return close('WG_RELAY_HOST_KEY_MISMATCH');
      if (error?.level === 'client-authentication') return close('WG_RELAY_SSH_AUTH_FAILED');
      if (error?.level === 'client-timeout' || error?.code === 'ETIMEDOUT') return close('WG_RELAY_SSH_TIMEOUT');
      if (error?.level === 'client-socket' || ['ECONNREFUSED','EHOSTUNREACH','ENETUNREACH','ENOTFOUND','EAI_AGAIN','ECONNRESET'].includes(error?.code)) return close('WG_RELAY_SSH_NETWORK_FAILED');
      return close('WG_RELAY_SSH_HANDSHAKE_FAILED');
    });
    ssh.on('close', abort); ssh.on('end', abort);
    timer = setTimeout(() => close(forwarding ? 'WG_RELAY_FORWARD_TIMEOUT' : 'WG_RELAY_SSH_TIMEOUT'), Math.max(100, timeoutMs - 250));
    ssh.once('ready', () => {
      if (closed) return;
      forwarding = true;
      ssh.forwardOut('127.0.0.1', 0, route.relayHost, route.relayPort, async (error, stream) => {
        if (closed) { stream?.destroy(); return; }
        if (error) { close('WG_RELAY_FORWARD_FAILED'); return; }
        channel = stream;
        channel.on('error', abort); channel.on('close', abort);
        if (route.managed) {
          try { await authorizeChannel(channel, route, env, Math.max(100, timeoutMs - 500)); }
          catch (err) { close(err.code || 'WG_RELAY_FORWARD_FAILED'); return; }
          if (closed) return;
        }
        listener = net.createServer({ pauseOnConnect: true }, incoming => {
          if (closed || socket) { incoming.destroy(); return; }
          socket = incoming;
          listener.close();
          socket.on('error', abort); socket.on('close', abort);
          socket.pipe(channel); channel.pipe(socket);
          socket.resume();
        });
        listener.on('error', abort);
        listener.listen(0, '127.0.0.1', () => {
          if (closed) { listener.close(); return; }
          clearTimeout(timer);
          resolve({ host: '127.0.0.1', port: listener.address().port });
        });
      });
    });
    try { ssh.connect(options); } catch { close('WG_RELAY_SSH_START_FAILED'); }
  });
  return { ready, close };
}
// Operator diagnostics must never log private-key material, arbitrary failure
// messages, connection details, or tenant data. Only fixed codes leave here.
const diagnosticCodes = new Set([
  'WG_RELAY_CONFIGURATION','WG_RELAY_NOT_ALLOWED','WG_RELAY_KEY_FILE_UNREADABLE',
  'WG_RELAY_PRIVATE_KEY_INVALID','WG_RELAY_CLIENT_KEY_MISMATCH','WG_RELAY_HOST_KEY_MISMATCH',
  'WG_RELAY_SSH_AUTH_FAILED','WG_RELAY_SSH_TIMEOUT','WG_RELAY_SSH_NETWORK_FAILED',
  'WG_RELAY_SSH_HANDSHAKE_FAILED','WG_RELAY_SSH_START_FAILED','WG_RELAY_FORWARD_FAILED',
  'WG_RELAY_FORWARD_TIMEOUT','WG_RELAY_UNAVAILABLE','CONFIG_CHANGED','WG_RELAY_PROBE_UNKNOWN',
]);
function safeManagedDiagnostic(error) {
  return diagnosticCodes.has(error?.code) ? error.code : 'WG_RELAY_PROBE_UNKNOWN';
}
// Once per managed service startup, exercise the *same* key parser, pin and
// forward-only SSH account as normal routing. No peer, signed grant, RouterOS
// command, database mutation or loopback listener is created by this probe.
async function probeManagedTransport({ env = process.env, clientFactory = () => new Client(), readKey = readFileSync, timeoutMs = 8000, wake = false, radiusBinding = null } = {}) {
  if (!managedModeEnabled(env)) return { ok:true, skipped:true, code:'WG_MANAGED_DISABLED' };
  let options, target, ssh, message;
  try {
    target = settings(env);
    options = sshOptions(managedSshEnv(env),timeoutMs,readKey);
    ssh = clientFactory();
    if(wake&&radiusBinding)throw Error('Ambiguous wake');
    if(radiusBinding)message=radiusWakeGrant(radiusBinding,env,readKey);
    else if(wake)message=wakeGrant(env,readKey);
  } catch (error) { return { ok:false, code:safeManagedDiagnostic(error) }; }
  return new Promise(resolve => {
    let finished=false, forwarding=false, pinRejected=false, channel;
    const verify=options.hostVerifier;
    options.hostVerifier=key=>{ const ok=verify(key); pinRejected=!ok; return ok; };
    const timer=setTimeout(()=>finish(false,forwarding?'WG_RELAY_FORWARD_TIMEOUT':'WG_RELAY_SSH_TIMEOUT'),timeoutMs);
    function finish(ok,code){
      if(finished)return;
      finished=true;clearTimeout(timer);
      try{channel?.destroy();}catch{}
      try{ssh.end();}catch{}
      resolve({ok,code});
    }
    function closed(){finish(false,pinRejected?'WG_RELAY_HOST_KEY_MISMATCH':'WG_RELAY_UNAVAILABLE');}
    ssh.on('error',err=>{
      if(pinRejected)return finish(false,'WG_RELAY_HOST_KEY_MISMATCH');
      if(err?.level==='client-authentication')return finish(false,'WG_RELAY_SSH_AUTH_FAILED');
      if(err?.level==='client-timeout'||err?.code==='ETIMEDOUT')return finish(false,'WG_RELAY_SSH_TIMEOUT');
      if(err?.level==='client-socket'||['ECONNREFUSED','EHOSTUNREACH','ENETUNREACH','ENOTFOUND','EAI_AGAIN','ECONNRESET'].includes(err?.code))return finish(false,'WG_RELAY_SSH_NETWORK_FAILED');
      finish(false,'WG_RELAY_SSH_HANDSHAKE_FAILED');
    });
    ssh.on('close',closed);ssh.on('end',closed);
    ssh.once('ready',()=>{
      if(finished)return;
      forwarding=true;
      try{
        ssh.forwardOut('127.0.0.1',0,target.host,target.port,async (err,stream)=>{
          if(finished){stream?.destroy();return;}
          if(err||!stream)return finish(false,'WG_RELAY_FORWARD_FAILED');
          channel=stream;
          channel.on('error',()=>finish(false,'WG_RELAY_FORWARD_FAILED'));
          // Diagnostic probes still transmit no data. A wake uses the same
          // pinned, fixed forwarding channel but only requests reconciliation.
          if(message){
            try{await acknowledgeChannel(stream,message,Math.min(3000,timeoutMs));}
            catch(error){return finish(false,safeManagedDiagnostic(error));}
            return finish(true,radiusBinding?'WG_RADIUS_WAKE_QUEUED':'WG_MANAGED_WAKE_QUEUED');
          }
          finish(true,'WG_MANAGED_SSH_FORWARD_OK');
        });
      }catch{finish(false,'WG_RELAY_FORWARD_FAILED');}
    });
    try{ssh.connect(options);}catch{finish(false,'WG_RELAY_SSH_START_FAILED');}
  });
}
module.exports = { selectRelay, createRelay, verifyHostKey, parseRoutes, probeManagedTransport, safeManagedDiagnostic };
