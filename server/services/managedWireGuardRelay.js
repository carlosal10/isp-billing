'use strict';
const net = require('node:net');
const { createHmac, randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { parseIpv4Cidr, isIpv4InSubnet } = require('./wireguardCryptoService');
const failure = code => Object.assign(new Error(code), { code });
const id = value => /^[a-f0-9]{24}$/.test(String(value || ''));
const privateIp = value => net.isIPv4(value) && (/^10\./.test(value) || /^192\.168\./.test(value) || /^172\.(1[6-9]|2\d|3[01])\./.test(value));
const key = value => typeof value === 'string' && /^[A-Za-z0-9+/]{43}=$/.test(value) && Buffer.from(value,'base64').toString('base64') === value;
function settings(env = process.env) {
  const host = env.WG_MANAGED_RELAY_HOST, port = Number(env.WG_MANAGED_RELAY_PORT || 18730);
  const cidr = env.WG_MANAGED_TUNNEL_CIDR, hub = env.WG_MANAGED_TUNNEL_HUB_IP;
  const parsed = parseIpv4Cidr(cidr);
  if (!privateIp(host) || !Number.isInteger(port) || port < 1024 || port > 65535 ||
    !parsed || parsed.cidr !== cidr || !privateIp(cidr.split('/')[0]) || !privateIp(hub) ||
    !isIpv4InSubnet(hub,cidr) || isIpv4InSubnet(host,cidr)) throw failure('WG_RELAY_CONFIGURATION');
  return { host, port, cidr, hub };
}
function managedModeEnabled(env = process.env) {
  return env.WG_RELAY_ENABLED === 'true' && ['managed', 'hybrid'].includes(env.WG_RELAY_MODE);
}
function staticBindings(env = process.env) {
  if (env.WG_RELAY_ENABLED !== 'true' || env.WG_RELAY_MODE !== 'hybrid') return [];
  // Deferred require avoids a circular module initialization dependency.
  return require('../utils/wireguardSshRelay').parseRoutes(env.WG_RELAY_ROUTES_JSON);
}
function staticBinding(tenantId, routerId, env = process.env) {
  return staticBindings(env).find(route => String(route.tenantId).toLowerCase() === String(tenantId).toLowerCase() &&
    String(route.routerId).toLowerCase() === String(routerId).toLowerCase()) || null;
}
function managedSshEnv(env = process.env) {
  if (env.WG_RELAY_MODE !== 'hybrid') return env;
  // In hybrid mode never reuse the static pilot's SSH login or key, even
  // if a managed route happens to share the same VPS host/host fingerprint.
  const result = { ...env };
  for (const suffix of ['SSH_HOST', 'SSH_PORT', 'SSH_USER', 'SSH_KEY_FILE', 'HOST_KEY_SHA256', 'CLIENT_KEY_SHA256']) {
    result['WG_RELAY_' + suffix] = env['WG_MANAGED_' + suffix];
  }
  const pin = value => /^SHA256:[A-Za-z0-9+/]{43}$/.test(value || '');
  if (!result.WG_RELAY_SSH_HOST || !result.WG_RELAY_SSH_USER || result.WG_RELAY_SSH_USER === 'root' ||
      !result.WG_RELAY_SSH_KEY_FILE || !pin(result.WG_RELAY_HOST_KEY_SHA256) || !pin(result.WG_RELAY_CLIENT_KEY_SHA256) ||
      !env.WG_RELAY_SSH_USER || !env.WG_RELAY_SSH_KEY_FILE || !pin(env.WG_RELAY_CLIENT_KEY_SHA256) ||
      result.WG_RELAY_SSH_USER === env.WG_RELAY_SSH_USER || result.WG_RELAY_SSH_KEY_FILE === env.WG_RELAY_SSH_KEY_FILE ||
      result.WG_RELAY_CLIENT_KEY_SHA256 === env.WG_RELAY_CLIENT_KEY_SHA256) throw failure('WG_RELAY_CONFIGURATION');
  return result;
}
function validateHybridSeparation(env = process.env) {
  if (env.WG_RELAY_MODE !== 'hybrid') return;
  managedSshEnv(env);
  const cfg = settings(env);
  if (staticBindings(env).some(route => isIpv4InSubnet(route.tunnelHost, cfg.cidr) ||
      isIpv4InSubnet(route.relayHost, cfg.cidr) || (route.relayHost === cfg.host && route.relayPort === cfg.port))) {
    throw failure('WG_RELAY_CONFIGURATION');
  }
}
function validTunnel(host, config) {
  return privateIp(host) && host !== config.hub && isIpv4InSubnet(host,config.cidr);
}
async function findApproved(tenantId, routerId) {
  return require('../models/ManagedWireGuardRoute').findOne({ tenantId, routerId, enabled: true, revokedAt: null }).lean();
}
async function selectManagedRelay(tenantId, cfg, env = process.env, lookup = findApproved) {
  const config = settings(env);
  if (staticBinding(tenantId, cfg.id, env)) throw failure('WG_RELAY_NOT_ALLOWED');
  if (!id(tenantId) || !id(cfg.id) || cfg.connectionMode !== 'wireguard' || cfg.tls || Number(cfg.port) !== 8728) throw failure('WG_RELAY_NOT_ALLOWED');
  const binding = await lookup(String(tenantId), String(cfg.id));
  if (!binding || String(binding.tenantId) !== String(tenantId) || String(binding.routerId) !== String(cfg.id) ||
      binding.enabled !== true || !id(binding.approvedBy) || binding.revokedAt || binding.tunnelHost !== cfg.host ||
      !validTunnel(binding.tunnelHost,config) || !key(binding.peerPublicKey)) throw failure('WG_RELAY_NOT_ALLOWED');
  return { managed: true, tenantId: String(tenantId), routerId: String(cfg.id), tunnelHost: binding.tunnelHost,
    peerPublicKey: binding.peerPublicKey, relayHost: config.host, relayPort: config.port };
}
function readGrantSecret(env, read = readFileSync) {
  try {
    const raw = String(read(env.WG_MANAGED_RELAY_SECRET_FILE)).trim();
    if (!key(raw)) throw Error();
    return Buffer.from(raw,'base64');
  } catch { throw failure('WG_RELAY_CONFIGURATION'); }
}
function validateManagedStartup(env = process.env, read = readFileSync) {
  settings(env);
  validateHybridSeparation(env);
  const ssh = managedSshEnv(env);
  if (Buffer.byteLength(env.JWT_SECRET || '', 'utf8') < 32 ||
      !/^SHA256:[A-Za-z0-9+/]{43}$/.test(ssh.WG_RELAY_CLIENT_KEY_SHA256 || '') ||
      !/^SHA256:[A-Za-z0-9+/]{43}$/.test(ssh.WG_RELAY_HOST_KEY_SHA256 || '')) throw failure('WG_RELAY_CONFIGURATION');
  require('../security/fieldEncryption').getEncryptionKeyring(env);
  readGrantSecret(env,read);
}
function grant(route, env = process.env, read = readFileSync, now = Date.now()) {
  const secret = readGrantSecret(env,read);
  const payload = Buffer.from(JSON.stringify({ v: 1, tenantId: route.tenantId, routerId: route.routerId,
    ip: route.tunnelHost, peer: route.peerPublicKey, exp: Math.floor(now/1000)+20,
    nonce: randomBytes(16).toString('hex') })).toString('base64url');
  const mac = createHmac('sha256',secret).update(payload,'ascii').digest('base64url');
  return Buffer.from(payload+'.'+mac+'\n','ascii');
}
// Domain-separated wake: no route, peer, tenant, or command in the request.
function wakeGrant(env = process.env, read = readFileSync, now = Date.now()) {
  const secret=readGrantSecret(env,read);
  const payload=Buffer.from(JSON.stringify({v:1,exp:Math.floor(now/1000)+20,nonce:randomBytes(16).toString('hex')})).toString('base64url');
  const mac=createHmac('sha256',secret).update('swiftbridge-managed-wake-v1:','ascii').update(payload,'ascii').digest('base64url');
  return Buffer.from('WAKE1 '+payload+'.'+mac+'\n','ascii');
}
function radiusWakeGrant(bindingId,env=process.env,read=readFileSync,now=Date.now()){
  if(!id(bindingId))throw failure('WG_RELAY_CONFIGURATION');
  const secret=readGrantSecret(env,read);
  const payload=Buffer.from(JSON.stringify({v:1,bindingId:String(bindingId),exp:Math.floor(now/1000)+20,nonce:randomBytes(16).toString('hex')})).toString('base64url');
  const mac=createHmac('sha256',secret).update('swiftbridge-radius-wake-v1:','ascii').update(payload,'ascii').digest('base64url');
  return Buffer.from('RADIUSWAKE1 '+payload+'.'+mac+'\n','ascii');
}
// Gateway must acknowledge authorization before exposing the legacy RouterOS socket.
async function authorizeChannel(stream, route, env, timeoutMs) {
  let message;
  try { message = grant(route,env); } catch (err) { stream.destroy(); throw err; }
  return acknowledgeChannel(stream,message,timeoutMs);
}
function acknowledgeChannel(stream,message,timeoutMs) {
  return new Promise((resolve,reject) => {
    let response = Buffer.alloc(0);
    const timer = setTimeout(() => done(failure('WG_RELAY_FORWARD_TIMEOUT')), Math.max(50,timeoutMs));
    function done(err) {
      clearTimeout(timer); stream.off('data',data); stream.off('error',closed); stream.off('close',closed);
      if (err) { stream.destroy(); reject(err); } else { stream.pause(); resolve(); }
    }
    function closed() { done(failure('WG_RELAY_FORWARD_FAILED')); }
    function data(chunk) {
      response = Buffer.concat([response,chunk]);
      if (response.length > 3 || !Buffer.from('OK\n').subarray(0,response.length).equals(response)) return done(failure('WG_RELAY_FORWARD_FAILED'));
      if (response.length === 3) done();
    }
    stream.on('data',data); stream.once('error',closed); stream.once('close',closed);
    stream.write(message);
  });
}
module.exports = { settings, validTunnel, key, id, selectManagedRelay, grant, wakeGrant, radiusWakeGrant, acknowledgeChannel, authorizeChannel, validateManagedStartup, managedModeEnabled, staticBindings, staticBinding, managedSshEnv, validateHybridSeparation };
