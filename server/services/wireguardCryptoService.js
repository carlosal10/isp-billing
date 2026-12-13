'use strict';

const crypto = require('node:crypto');
const net = require('node:net');

const PKCS8_X25519_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');

function isValidWireGuardKey(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!/^[A-Za-z0-9+/]{42,43}=?$/.test(trimmed)) return false;
  try {
    return Buffer.from(trimmed, 'base64').length === 32;
  } catch {
    return false;
  }
}

function generateKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  const pubJwk = publicKey.export({ format: 'jwk' });
  const privJwk = privateKey.export({ format: 'jwk' });
  return {
    privateKey: Buffer.from(privJwk.d, 'base64url').toString('base64'),
    publicKey: Buffer.from(pubJwk.x, 'base64url').toString('base64'),
  };
}

function derivePublicKey(privateKeyBase64) {
  if (!isValidWireGuardKey(privateKeyBase64)) {
    throw new Error('Invalid WireGuard private key');
  }
  const rawPrivate = Buffer.from(privateKeyBase64.trim(), 'base64');
  const pkcs8Der = Buffer.concat([PKCS8_X25519_PREFIX, rawPrivate]);
  const privObj = crypto.createPrivateKey({ key: pkcs8Der, format: 'der', type: 'pkcs8' });
  const pubObj = crypto.createPublicKey(privObj);
  const pubJwk = pubObj.export({ format: 'jwk' });
  return Buffer.from(pubJwk.x, 'base64url').toString('base64');
}

function generatePresharedKey() {
  return crypto.randomBytes(32).toString('base64');
}

function ipv4ToInt(ip) {
  if (!net.isIPv4(String(ip || '').trim())) return null;
  const parts = String(ip).trim().split('.').map(Number);
  return (((parts[0] << 24) >>> 0) + ((parts[1] << 16) >>> 0) + ((parts[2] << 8) >>> 0) + parts[3]) >>> 0;
}

function intToIpv4(num) {
  const value = num >>> 0;
  return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join('.');
}

function parseIpv4Cidr(cidr) {
  const raw = String(cidr || '').trim();
  const match = raw.match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/);
  if (!match) return null;
  const ipInt = ipv4ToInt(match[1]);
  const prefix = Number(match[2]);
  if (ipInt === null || !Number.isInteger(prefix) || prefix < 16 || prefix > 30) return null;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const network = (ipInt & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  return {
    cidr: `${intToIpv4(network)}/${prefix}`,
    prefix,
    mask,
    network,
    broadcast,
    firstHost: (network + 1) >>> 0,
    lastHost: (broadcast - 1) >>> 0,
    hostCount: Math.max(0, broadcast - network - 1),
  };
}

function isIpv4InSubnet(ip, cidr) {
  const parsed = parseIpv4Cidr(cidr);
  const ipInt = ipv4ToInt(ip);
  if (!parsed || ipInt === null) return false;
  return ipInt >= parsed.firstHost && ipInt <= parsed.lastHost;
}

function isValidAllowedCidr(value) {
  const raw = String(value || '').trim();
  const match = raw.match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/);
  if (!match) return false;
  const ipInt = ipv4ToInt(match[1]);
  const prefix = Number(match[2]);
  return ipInt !== null && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32;
}

function allocateNextTunnelIp(subnetCidr, hubAddress, usedAddresses = []) {
  const parsed = parseIpv4Cidr(subnetCidr);
  if (!parsed) throw new Error('Invalid WireGuard subnet CIDR');
  const used = new Set();
  const hubInt = ipv4ToInt(hubAddress);
  if (hubInt !== null) used.add(hubInt);
  for (const addr of usedAddresses) {
    const clean = String(addr || '').split('/')[0].trim();
    const num = ipv4ToInt(clean);
    if (num !== null) used.add(num);
  }
  for (let candidate = parsed.firstHost; candidate <= parsed.lastHost; candidate++) {
    if (!used.has(candidate)) {
      return intToIpv4(candidate);
    }
  }
  throw new Error(`No available WireGuard tunnel IP addresses remaining in ${parsed.cidr}`);
}

function sanitizeComment(value, fallback = 'peer') {
  const cleaned = String(value || fallback)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\x7E]/g, '')
    .trim();
  return cleaned || fallback;
}

function escapeRouterOsString(value) {
  return String(value || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\$/g, '\\$');
}

function formatPeerAllowedIps(peer) {
  const list = [`${String(peer.tunnelIp || '').split('/')[0].trim()}/32`];
  for (const cidr of Array.isArray(peer.extraAllowedCidrs) ? peer.extraAllowedCidrs : []) {
    const clean = String(cidr || '').trim();
    if (clean && !list.includes(clean)) list.push(clean);
  }
  return list.join(', ');
}

function renderHubConfig(hub, peers = []) {
  const parsedSubnet = parseIpv4Cidr(hub.subnetCidr);
  const prefix = parsedSubnet ? parsedSubnet.prefix : 24;
  const lines = [
    `# SwiftBridge ISP Billing WireGuard Hub (${sanitizeComment(hub.interfaceName, 'wg0')})`,
    '# Managed automatically by SwiftBridge. Do not commit this file to version control.',
    '[Interface]',
    `Address = ${hub.hubAddress}/${prefix}`,
    `ListenPort = ${Number(hub.listenPort) || 51820}`,
    `PrivateKey = ${hub.privateKey}`,
  ];
  if (hub.mtu) lines.push(`MTU = ${Number(hub.mtu)}`);
  lines.push('SaveConfig = false');

  const enabledPeers = peers.filter((peer) => peer && peer.enabled !== false && peer.publicKey && peer.tunnelIp);
  for (const peer of enabledPeers) {
    lines.push('');
    lines.push(`# ${sanitizeComment(peer.name)} (${sanitizeComment(peer.peerType, 'mikrotik')})`);
    lines.push('[Peer]');
    lines.push(`PublicKey = ${peer.publicKey}`);
    if (peer.presharedKey) lines.push(`PresharedKey = ${peer.presharedKey}`);
    lines.push(`AllowedIPs = ${formatPeerAllowedIps(peer)}`);
    if (Number(peer.persistentKeepalive) > 0) {
      lines.push(`PersistentKeepalive = ${Number(peer.persistentKeepalive)}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

function renderPeerLinuxConfig(hub, peer, { privateKey = null, presharedKey = null } = {}) {
  const parsedSubnet = parseIpv4Cidr(hub.subnetCidr);
  const allowedSubnet = parsedSubnet ? parsedSubnet.cidr : hub.subnetCidr;
  const keepalive = Number(peer.persistentKeepalive ?? hub.defaultKeepaliveSeconds ?? 25);
  const lines = [
    `# WireGuard client config for ${sanitizeComment(peer.name)} (${sanitizeComment(peer.peerType, 'server')})`,
    '# Save as /etc/wireguard/wg-isp.conf (chmod 600) and run: sudo wg-quick up wg-isp',
    '[Interface]',
    `PrivateKey = ${privateKey || '<PASTE_PEER_PRIVATE_KEY_HERE>'}`,
    `Address = ${peer.tunnelIp}/32`,
  ];
  if (hub.mtu) lines.push(`MTU = ${Number(hub.mtu)}`);
  if (hub.dns) lines.push(`DNS = ${sanitizeComment(hub.dns)}`);
  lines.push('');
  lines.push('[Peer]');
  lines.push(`PublicKey = ${hub.publicKey}`);
  if (presharedKey) lines.push(`PresharedKey = ${presharedKey}`);
  lines.push(`Endpoint = ${hub.endpointHost}:${Number(hub.listenPort) || 51820}`);
  lines.push(`AllowedIPs = ${allowedSubnet}`);
  if (keepalive > 0) lines.push(`PersistentKeepalive = ${keepalive}`);

  return `${lines.join('\n')}\n`;
}

function renderPeerMikrotikScript(hub, peer, { privateKey = null, presharedKey = null } = {}) {
  const parsedSubnet = parseIpv4Cidr(hub.subnetCidr);
  const prefix = parsedSubnet ? parsedSubnet.prefix : 24;
  const allowedSubnet = parsedSubnet ? parsedSubnet.cidr : hub.subnetCidr;
  const keepalive = Number(peer.persistentKeepalive ?? hub.defaultKeepaliveSeconds ?? 25);
  const iface = 'wg-isp-billing';
  const apiPort = Number(peer.routerApiPort) || (peer.routerApiTls === false ? 8728 : 8729);
  const serviceName = peer.routerApiTls === false ? 'api' : 'api-ssl';
  const comment = escapeRouterOsString(`SwiftBridge WireGuard - ${peer.name || 'router'}`);
  const keyExpr = privateKey ? `"${escapeRouterOsString(privateKey)}"` : '"<PASTE_ROUTER_PRIVATE_KEY_HERE>"';
  const pskSegment = presharedKey ? ` preshared-key="${escapeRouterOsString(presharedKey)}"` : '';
  const keepaliveSegment = keepalive > 0 ? ` persistent-keepalive=${keepalive}s` : '';

  const lines = [
    `# RouterOS 7+ WireGuard setup for ${sanitizeComment(peer.name, 'router')}`,
    `# Tunnel IP: ${peer.tunnelIp}/${prefix} -> Hub: ${hub.endpointHost}:${Number(hub.listenPort) || 51820} (${hub.hubAddress})`,
    '',
    '# 1. Create the WireGuard interface',
    `/interface/wireguard/add name="${iface}" mtu=${Number(hub.mtu) || 1420} private-key=${keyExpr} comment="${comment}"`,
    '',
    '# 2. Assign the WireGuard tunnel address',
    `/ip/address/add address="${peer.tunnelIp}/${prefix}" interface="${iface}" comment="${comment}"`,
    '',
    '# 3. Add the SwiftBridge WireGuard hub as peer',
    `/interface/wireguard/peers/add interface="${iface}" public-key="${escapeRouterOsString(hub.publicKey)}"${pskSegment} endpoint-address="${escapeRouterOsString(hub.endpointHost)}" endpoint-port=${Number(hub.listenPort) || 51820} allowed-address="${allowedSubnet}"${keepaliveSegment} comment="${comment}"`,
    '',
    `# 4. Allow RouterOS ${serviceName} (TCP ${apiPort}) only from the billing hub IP over WireGuard`,
    `/ip/firewall/filter/add chain=input action=accept protocol=tcp dst-port=${apiPort} in-interface="${iface}" src-address="${hub.hubAddress}/32" place-before=0 comment="Allow SwiftBridge API over WireGuard"`,
    '',
    `# 5. Ensure the ${serviceName} service is enabled and scoped to the WireGuard subnet`,
    `/ip/service/set ${serviceName} disabled=no port=${apiPort} address="${allowedSubnet}"`,
    '',
    '# 6. Verify handshake (last-handshake should update within a few seconds)',
    `/interface/wireguard/peers/print detail where interface="${iface}"`,
  ];

  return `${lines.join('\n')}\n`;
}

function parseWgShowDump(dumpText = '') {
  const lines = String(dumpText || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length <= 1) return [];
  const peers = [];
  // First line is interface info; subsequent lines are peer rows:
  // public-key \t preshared-key \t endpoint \t allowed-ips \t latest-handshake \t transfer-rx \t transfer-tx \t persistent-keepalive
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split('\t');
    if (cols.length < 7) continue;
    const publicKey = cols[0].trim();
    if (!isValidWireGuardKey(publicKey)) continue;
    const endpoint = cols[2] && cols[2] !== '(none)' ? cols[2].trim() : null;
    const handshakeEpoch = Number(cols[4]);
    const lastHandshakeAt = Number.isFinite(handshakeEpoch) && handshakeEpoch > 0
      ? new Date(handshakeEpoch * 1000).toISOString()
      : null;
    const rxBytes = Math.max(0, Number(cols[5]) || 0);
    const txBytes = Math.max(0, Number(cols[6]) || 0);
    peers.push({ publicKey, endpoint, lastHandshakeAt, rxBytes, txBytes });
  }
  return peers;
}

function sha256Hex(content) {
  return crypto.createHash('sha256').update(String(content || ''), 'utf8').digest('hex');
}

module.exports = {
  allocateNextTunnelIp,
  derivePublicKey,
  escapeRouterOsString,
  formatPeerAllowedIps,
  generateKeyPair,
  generatePresharedKey,
  intToIpv4,
  ipv4ToInt,
  isIpv4InSubnet,
  isValidAllowedCidr,
  isValidWireGuardKey,
  parseIpv4Cidr,
  parseWgShowDump,
  renderHubConfig,
  renderPeerLinuxConfig,
  renderPeerMikrotikScript,
  sha256Hex,
};
