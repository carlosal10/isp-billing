'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  allocateNextTunnelIp,
  derivePublicKey,
  generateKeyPair,
  generatePresharedKey,
  isIpv4InSubnet,
  isValidWireGuardKey,
  parseIpv4Cidr,
  parseWgShowDump,
  renderHubConfig,
  renderPeerLinuxConfig,
  renderPeerMikrotikScript,
  sha256Hex,
} = require('../services/wireguardCryptoService');
const { peerConnectionState } = require('../services/wireguardService');

test('WireGuard key generation produces valid 32-byte X25519 keys with deterministic public derivation', () => {
  const pair = generateKeyPair();
  assert.equal(isValidWireGuardKey(pair.privateKey), true);
  assert.equal(isValidWireGuardKey(pair.publicKey), true);
  assert.equal(derivePublicKey(pair.privateKey), pair.publicKey);
  assert.equal(isValidWireGuardKey(generatePresharedKey()), true);
  assert.equal(isValidWireGuardKey('not-a-valid-key'), false);
});

test('WireGuard CIDR parsing and IP allocation skips network, hub, used IPs, and broadcast', () => {
  const subnet = parseIpv4Cidr('10.77.0.5/29');
  assert.equal(subnet.cidr, '10.77.0.0/29');
  assert.equal(subnet.hostCount, 6);
  assert.equal(isIpv4InSubnet('10.77.0.1', '10.77.0.0/29'), true);
  assert.equal(isIpv4InSubnet('10.77.0.7', '10.77.0.0/29'), false);

  const next = allocateNextTunnelIp('10.77.0.0/29', '10.77.0.1', ['10.77.0.2', '10.77.0.3/32']);
  assert.equal(next, '10.77.0.4');
});

test('renderHubConfig, renderPeerLinuxConfig, and renderPeerMikrotikScript emit valid WireGuard configs', () => {
  const hubKeys = generateKeyPair();
  const peerKeys = generateKeyPair();
  const psk = generatePresharedKey();

  const hub = {
    interfaceName: 'wg0',
    endpointHost: 'vpn.swiftbridge.test',
    listenPort: 51820,
    subnetCidr: '10.77.0.0/24',
    hubAddress: '10.77.0.1',
    mtu: 1420,
    defaultKeepaliveSeconds: 25,
    privateKey: hubKeys.privateKey,
    publicKey: hubKeys.publicKey,
  };
  const peer = {
    name: 'Nairobi "Core" $1',
    peerType: 'mikrotik',
    tunnelIp: '10.77.0.2',
    extraAllowedCidrs: ['192.168.88.0/24'],
    publicKey: peerKeys.publicKey,
    presharedKey: psk,
    persistentKeepalive: 25,
    routerApiPort: 8728,
    routerApiTls: false,
    enabled: true,
  };

  const hubConf = renderHubConfig(hub, [peer, { name: 'Disabled', enabled: false, publicKey: peerKeys.publicKey, tunnelIp: '10.77.0.3' }]);
  assert.match(hubConf, /Address = 10\.77\.0\.1\/24/);
  assert.match(hubConf, /ListenPort = 51820/);
  assert.match(hubConf, /AllowedIPs = 10\.77\.0\.2\/32, 192\.168\.88\.0\/24/);
  assert.doesNotMatch(hubConf, /10\.77\.0\.3/);
  assert.equal(sha256Hex(hubConf).length, 64);

  const mikrotikScript = renderPeerMikrotikScript(hub, peer, { privateKey: peerKeys.privateKey, presharedKey: psk });
  assert.match(mikrotikScript, /\/interface\/wireguard\/add name="wg-isp-billing"/);
  assert.match(mikrotikScript, /endpoint-address="vpn\.swiftbridge\.test" endpoint-port=51820/);
  assert.match(mikrotikScript, /dst-port=8728 in-interface="wg-isp-billing" src-address="10\.77\.0\.1\/32"/);
  assert.match(mikrotikScript, /Nairobi \\"Core\\" \\\$1/);

  const linuxConf = renderPeerLinuxConfig(hub, { ...peer, peerType: 'radius' }, { privateKey: peerKeys.privateKey, presharedKey: psk });
  assert.match(linuxConf, /Address = 10\.77\.0\.2\/32/);
  assert.match(linuxConf, /Endpoint = vpn\.swiftbridge\.test:51820/);
  assert.match(linuxConf, /AllowedIPs = 10\.77\.0\.0\/24/);
});

test('parseWgShowDump extracts handshake timestamps and transfer counters', () => {
  const peerKeys = generateKeyPair();
  const dump = [
    `${generateKeyPair().privateKey}\t${generateKeyPair().publicKey}\t51820\toff`,
    `${peerKeys.publicKey}\t(none)\t197.232.10.20:41234\t10.77.0.2/32\t1765616000\t12345\t67890\t25`,
  ].join('\n');

  const parsed = parseWgShowDump(dump);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].publicKey, peerKeys.publicKey);
  assert.equal(parsed[0].endpoint, '197.232.10.20:41234');
  assert.equal(parsed[0].rxBytes, 12345);
  assert.equal(parsed[0].txBytes, 67890);
  assert.equal(parsed[0].lastHandshakeAt, new Date(1765616000 * 1000).toISOString());
});

test('peerConnectionState classifies disabled, pending, connected, and stale peers', () => {
  const now = Date.parse('2026-12-13T09:00:00.000Z');
  assert.equal(peerConnectionState({ enabled: false }, now), 'disabled');
  assert.equal(peerConnectionState({ enabled: true, lastHandshakeAt: null }, now), 'pending');
  assert.equal(peerConnectionState({ enabled: true, lastHandshakeAt: new Date(now - 60_000) }, now), 'connected');
  assert.equal(peerConnectionState({ enabled: true, lastHandshakeAt: new Date(now - 600_000) }, now), 'stale');
});
