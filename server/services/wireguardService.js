'use strict';

const mongoose = require('mongoose');
const WireGuardHub = require('../models/WireGuardHub');
const WireGuardPeer = require('../models/WireGuardPeer');
const MikroTikConnection = require('../models/MikrotikConnection');
const RadiusServer = require('../models/RadiusServer');
const AuditLog = require('../models/AuditLog');
const manager = require('../utils/mikrotikConnectionManager');
const { decryptField } = require('../security/fieldEncryption');
const { validRouterHost } = require('./routerConnectionDiagnostics');
const {
  allocateNextTunnelIp,
  derivePublicKey,
  generateKeyPair,
  generatePresharedKey,
  isIpv4InSubnet,
  isValidAllowedCidr,
  isValidWireGuardKey,
  parseIpv4Cidr,
  renderHubConfig,
  renderPeerLinuxConfig,
  renderPeerMikrotikScript,
  sha256Hex,
} = require('./wireguardCryptoService');

const HANDSHAKE_ONLINE_WINDOW_MS = 3 * 60 * 1000;

function serviceError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function actorObjectId(actor = {}) {
  const candidate = actor.sub || actor.id || actor._id || null;
  return mongoose.isValidObjectId(candidate) ? candidate : null;
}

function actorString(actor = {}) {
  return String(actor.email || actor.id || actor.sub || actor._id || 'system').trim();
}

async function logAudit(tenantId, actor, action, payload) {
  if (!tenantId) return;
  await AuditLog.create({
    tenantId,
    actor: actorString(actor),
    action,
    routerHost: payload?.tunnelIp || payload?.endpointHost || null,
    payload,
  }).catch(() => null);
}

function peerConnectionState(peer, now = Date.now()) {
  if (!peer || peer.enabled === false) return 'disabled';
  if (!peer.lastHandshakeAt) return 'pending';
  const ts = new Date(peer.lastHandshakeAt).getTime();
  if (!Number.isFinite(ts)) return 'pending';
  return now - ts <= HANDSHAKE_ONLINE_WINDOW_MS ? 'connected' : 'stale';
}

function serializeHub(hub, peerStats = null) {
  if (!hub) return null;
  return {
    id: String(hub._id),
    interfaceName: hub.interfaceName || 'wg0',
    endpointHost: hub.endpointHost,
    listenPort: Number(hub.listenPort) || 51820,
    subnetCidr: hub.subnetCidr,
    hubAddress: hub.hubAddress,
    publicKey: hub.publicKey,
    mtu: Number(hub.mtu) || 1420,
    defaultKeepaliveSeconds: Number(hub.defaultKeepaliveSeconds ?? 25),
    dns: hub.dns || '',
    enabled: hub.enabled !== false,
    lastSyncedAt: hub.lastSyncedAt || null,
    lastSyncAgent: hub.lastSyncAgent || null,
    updatedAt: hub.updatedAt || null,
    createdAt: hub.createdAt || null,
    ...(peerStats ? { stats: peerStats } : {}),
  };
}

function serializePeer(peer, lookup = {}) {
  const router = peer.routerId ? lookup.routersById?.get(String(peer.routerId)) || null : null;
  const radiusServer = peer.radiusServerId
    ? lookup.radiusById?.get(String(peer.radiusServerId)) || null
    : null;
  return {
    id: String(peer._id),
    name: peer.name,
    peerType: peer.peerType || 'mikrotik',
    routerId: peer.routerId ? String(peer.routerId) : null,
    routerName: router?.name || null,
    routerHost: router?.host || null,
    radiusServerId: peer.radiusServerId ? String(peer.radiusServerId) : null,
    radiusServerName: radiusServer?.name || null,
    radiusServerHost: radiusServer?.host || null,
    tunnelIp: peer.tunnelIp,
    extraAllowedCidrs: Array.isArray(peer.extraAllowedCidrs) ? peer.extraAllowedCidrs : [],
    publicKey: peer.publicKey,
    hasManagedPrivateKey: Boolean(peer.hasManagedPrivateKey),
    hasPresharedKey: Boolean(peer.hasPresharedKey),
    persistentKeepalive: Number(peer.persistentKeepalive ?? 25),
    routerApiPort: Number(peer.routerApiPort) || (peer.routerApiTls === false ? 8728 : 8729),
    routerApiTls: peer.routerApiTls !== false,
    enabled: peer.enabled !== false,
    notes: peer.notes || '',
    lastHandshakeAt: peer.lastHandshakeAt || null,
    lastEndpoint: peer.lastEndpoint || null,
    rxBytes: Number(peer.rxBytes) || 0,
    txBytes: Number(peer.txBytes) || 0,
    tunnelState: peerConnectionState(peer),
    createdAt: peer.createdAt || null,
    updatedAt: peer.updatedAt || null,
  };
}

function normalizeExtraCidrs(input) {
  if (!input) return [];
  const raw = Array.isArray(input)
    ? input
    : String(input)
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
  const unique = [];
  for (const cidr of raw) {
    const clean = String(cidr || '').trim();
    if (!clean) continue;
    if (!isValidAllowedCidr(clean)) {
      throw serviceError(400, `Invalid CIDR block in extraAllowedCidrs: ${clean}`);
    }
    if (!unique.includes(clean)) unique.push(clean);
  }
  return unique;
}

async function getHub(tenantId) {
  const [hub, peers] = await Promise.all([
    WireGuardHub.findOne({ tenantId }).lean(),
    WireGuardPeer.find({ tenantId }).select('enabled lastHandshakeAt').lean(),
  ]);
  if (!hub) return null;
  const stats = {
    totalPeers: peers.length,
    enabledPeers: peers.filter((p) => p.enabled !== false).length,
    connectedPeers: peers.filter((p) => peerConnectionState(p) === 'connected').length,
  };
  return serializeHub(hub, stats);
}

async function upsertHub(tenantId, payload = {}, actor = {}) {
  const existing = await WireGuardHub.findOne({ tenantId }).select('+privateKey');
  const interfaceName = String(payload.interfaceName || existing?.interfaceName || 'wg0').trim();
  if (!/^[a-zA-Z0-9_-]{1,15}$/.test(interfaceName)) {
    throw serviceError(400, 'Interface name must be 1-15 alphanumeric, dash, or underscore characters.');
  }

  const endpointHost = String(payload.endpointHost ?? existing?.endpointHost ?? '').trim();
  if (!validRouterHost(endpointHost)) {
    throw serviceError(400, 'Enter a valid public IP address or hostname for the WireGuard hub endpoint.');
  }

  const listenPort = Number(payload.listenPort ?? existing?.listenPort ?? 51820);
  if (!Number.isInteger(listenPort) || listenPort < 1 || listenPort > 65535) {
    throw serviceError(400, 'Listen port must be between 1 and 65535.');
  }

  const subnetCidrRaw = String(payload.subnetCidr ?? existing?.subnetCidr ?? '10.77.0.0/24').trim();
  const parsedSubnet = parseIpv4Cidr(subnetCidrRaw);
  if (!parsedSubnet) {
    throw serviceError(400, 'Subnet CIDR must be a valid IPv4 network between /16 and /30 (for example 10.77.0.0/24).');
  }

  const defaultHubIp = allocateNextTunnelIp(parsedSubnet.cidr, null, []);
  const hubAddress = String(payload.hubAddress ?? existing?.hubAddress ?? defaultHubIp).trim();
  if (!isIpv4InSubnet(hubAddress, parsedSubnet.cidr)) {
    throw serviceError(400, `Hub tunnel address ${hubAddress} must belong to ${parsedSubnet.cidr}.`);
  }

  const mtu = Number(payload.mtu ?? existing?.mtu ?? 1420);
  if (!Number.isInteger(mtu) || mtu < 1280 || mtu > 1500) {
    throw serviceError(400, 'MTU must be between 1280 and 1500.');
  }

  const defaultKeepaliveSeconds = Number(
    payload.defaultKeepaliveSeconds ?? existing?.defaultKeepaliveSeconds ?? 25
  );
  if (!Number.isInteger(defaultKeepaliveSeconds) || defaultKeepaliveSeconds < 0 || defaultKeepaliveSeconds > 300) {
    throw serviceError(400, 'Default keepalive must be between 0 and 300 seconds.');
  }

  let privateKey = existing ? decryptField(existing.privateKey) : null;
  let publicKey = existing?.publicKey || null;

  if (payload.privateKey && String(payload.privateKey).trim()) {
    const customPriv = String(payload.privateKey).trim();
    if (!isValidWireGuardKey(customPriv)) {
      throw serviceError(400, 'Custom hub private key must be a valid 32-byte base64 WireGuard key.');
    }
    privateKey = customPriv;
    publicKey = derivePublicKey(customPriv);
  } else if (!existing || payload.rotateKeys === true) {
    const generated = generateKeyPair();
    privateKey = generated.privateKey;
    publicKey = generated.publicKey;
  }

  const doc = existing || new WireGuardHub({ tenantId, createdBy: actorObjectId(actor) });
  doc.interfaceName = interfaceName;
  doc.endpointHost = endpointHost;
  doc.listenPort = listenPort;
  doc.subnetCidr = parsedSubnet.cidr;
  doc.hubAddress = hubAddress;
  doc.privateKey = privateKey;
  doc.publicKey = publicKey;
  doc.mtu = mtu;
  doc.defaultKeepaliveSeconds = defaultKeepaliveSeconds;
  doc.dns = String(payload.dns ?? existing?.dns ?? '').trim().slice(0, 120);
  doc.enabled = payload.enabled !== undefined ? Boolean(payload.enabled) : existing?.enabled ?? true;
  doc.updatedBy = actorObjectId(actor);
  await doc.save();

  await logAudit(tenantId, actor, existing ? 'wireguard.hub.update' : 'wireguard.hub.create', {
    interfaceName: doc.interfaceName,
    endpointHost: doc.endpointHost,
    listenPort: doc.listenPort,
    subnetCidr: doc.subnetCidr,
    hubAddress: doc.hubAddress,
    rotatedKeys: Boolean(payload.rotateKeys || payload.privateKey),
  });

  return getHub(tenantId);
}

async function renderTenantHubConfig(tenantId, { agentLabel = null } = {}) {
  const hub = await WireGuardHub.findOne({ tenantId }).select('+privateKey').lean();
  if (!hub) throw serviceError(404, 'WireGuard hub is not configured yet.');
  const peers = await WireGuardPeer.find({ tenantId, enabled: true })
    .select('+presharedKey')
    .sort({ tunnelIp: 1 })
    .lean();

  const decryptedHub = {
    ...hub,
    privateKey: decryptField(hub.privateKey),
  };
  const decryptedPeers = peers.map((peer) => ({
    ...peer,
    presharedKey: peer.presharedKey ? decryptField(peer.presharedKey) : null,
  }));

  const hubConfig = renderHubConfig(decryptedHub, decryptedPeers);
  const configSha256 = sha256Hex(hubConfig);

  if (agentLabel) {
    await WireGuardHub.updateOne(
      { _id: hub._id },
      { $set: { lastSyncedAt: new Date(), lastSyncAgent: String(agentLabel).slice(0, 120) } }
    );
  }

  return {
    interfaceName: hub.interfaceName || 'wg0',
    endpointHost: hub.endpointHost,
    listenPort: hub.listenPort,
    subnetCidr: hub.subnetCidr,
    hubAddress: hub.hubAddress,
    publicKey: hub.publicKey,
    enabledPeerCount: decryptedPeers.length,
    configSha256,
    hubConfig,
  };
}

async function buildTargetLookups(tenantId) {
  const [routers, radiusServers] = await Promise.all([
    MikroTikConnection.find({ tenant: tenantId }).select('_id name host port tls connectionMode wireguardPeerId').lean(),
    RadiusServer.find({ tenantId }).select('_id name host connectionMode wireguardPeerId').lean(),
  ]);
  return {
    routersById: new Map(routers.map((r) => [String(r._id), r])),
    radiusById: new Map(radiusServers.map((r) => [String(r._id), r])),
  };
}

async function listPeers(tenantId) {
  const [peers, lookup] = await Promise.all([
    WireGuardPeer.find({ tenantId }).sort({ createdAt: -1 }).lean(),
    buildTargetLookups(tenantId),
  ]);
  return peers.map((peer) => serializePeer(peer, lookup));
}

async function applyPeerLinkToTarget({ tenantId, peer, applyTunnelAddress = true }) {
  if (peer.routerId) {
    const update = {
      connectionMode: 'wireguard',
      wireguardPeerId: peer._id,
    };
    if (applyTunnelAddress) {
      update.host = peer.tunnelIp;
      update.lastVerifiedAt = null;
    }
    await MikroTikConnection.updateOne({ _id: peer.routerId, tenant: tenantId }, { $set: update });
    await manager.invalidate(tenantId, peer.routerId);
  }
  if (peer.radiusServerId) {
    const update = {
      connectionMode: 'wireguard',
      wireguardPeerId: peer._id,
    };
    if (applyTunnelAddress) {
      update.host = peer.tunnelIp;
    }
    await RadiusServer.updateOne({ _id: peer.radiusServerId, tenantId }, { $set: update });
  }
}

async function createPeer(tenantId, payload = {}, actor = {}) {
  const hub = await WireGuardHub.findOne({ tenantId }).lean();
  if (!hub) {
    throw serviceError(400, 'Configure the WireGuard hub before adding peers.');
  }

  const name = String(payload.name || '').trim();
  if (!name || name.length > 80) {
    throw serviceError(400, 'Peer name is required (max 80 characters).');
  }

  const peerType = ['mikrotik', 'radius', 'server'].includes(payload.peerType)
    ? payload.peerType
    : 'mikrotik';

  let routerId = null;
  let routerDoc = null;
  if (payload.routerId) {
    if (!mongoose.isValidObjectId(payload.routerId)) throw serviceError(400, 'Invalid routerId.');
    routerDoc = await MikroTikConnection.findOne({ _id: payload.routerId, tenant: tenantId }).lean();
    if (!routerDoc) throw serviceError(404, 'Selected router was not found in this workspace.');
    routerId = routerDoc._id;
  }

  let radiusServerId = null;
  if (payload.radiusServerId) {
    if (!mongoose.isValidObjectId(payload.radiusServerId)) throw serviceError(400, 'Invalid radiusServerId.');
    const radiusDoc = await RadiusServer.findOne({ _id: payload.radiusServerId, tenantId }).lean();
    if (!radiusDoc) throw serviceError(404, 'Selected RADIUS server was not found in this workspace.');
    radiusServerId = radiusDoc._id;
  }

  const existingPeers = await WireGuardPeer.find({ tenantId }).select('tunnelIp').lean();
  const usedIps = existingPeers.map((p) => p.tunnelIp);

  let tunnelIp;
  if (payload.tunnelIp && String(payload.tunnelIp).trim()) {
    tunnelIp = String(payload.tunnelIp).trim();
    if (!isIpv4InSubnet(tunnelIp, hub.subnetCidr) || tunnelIp === hub.hubAddress) {
      throw serviceError(400, `Tunnel IP must be an available host inside ${hub.subnetCidr} (excluding hub ${hub.hubAddress}).`);
    }
  } else {
    tunnelIp = allocateNextTunnelIp(hub.subnetCidr, hub.hubAddress, usedIps);
  }

  const extraAllowedCidrs = normalizeExtraCidrs(payload.extraAllowedCidrs);

  let publicKey = null;
  let privateKey = null;
  if (payload.publicKey && String(payload.publicKey).trim()) {
    publicKey = String(payload.publicKey).trim();
    if (!isValidWireGuardKey(publicKey)) {
      throw serviceError(400, 'Provided public key must be a valid 32-byte base64 WireGuard key.');
    }
  } else {
    const generated = generateKeyPair();
    privateKey = generated.privateKey;
    publicKey = generated.publicKey;
  }

  const usePresharedKey = payload.usePresharedKey !== false;
  const presharedKey = usePresharedKey ? generatePresharedKey() : null;

  const persistentKeepalive = Number(payload.persistentKeepalive ?? hub.defaultKeepaliveSeconds ?? 25);
  if (!Number.isInteger(persistentKeepalive) || persistentKeepalive < 0 || persistentKeepalive > 300) {
    throw serviceError(400, 'Persistent keepalive must be between 0 and 300 seconds.');
  }

  const routerApiTls = payload.routerApiTls !== undefined
    ? Boolean(payload.routerApiTls)
    : routerDoc
      ? Boolean(routerDoc.tls)
      : false;
  const routerApiPort = Number(
    payload.routerApiPort || routerDoc?.port || (routerApiTls ? 8729 : 8728)
  );
  if (!Number.isInteger(routerApiPort) || routerApiPort < 1 || routerApiPort > 65535) {
    throw serviceError(400, 'Router API port must be between 1 and 65535.');
  }

  const peer = await WireGuardPeer.create({
    tenantId,
    name,
    peerType,
    routerId,
    radiusServerId,
    tunnelIp,
    extraAllowedCidrs,
    publicKey,
    privateKey,
    presharedKey,
    hasManagedPrivateKey: Boolean(privateKey),
    hasPresharedKey: Boolean(presharedKey),
    persistentKeepalive,
    routerApiPort,
    routerApiTls,
    enabled: payload.enabled !== false,
    notes: String(payload.notes || '').trim().slice(0, 500),
    createdBy: actorObjectId(actor),
    updatedBy: actorObjectId(actor),
  });

  const applyTunnelAddress = payload.applyTunnelAddress !== false;
  await applyPeerLinkToTarget({ tenantId, peer, applyTunnelAddress });

  await logAudit(tenantId, actor, 'wireguard.peer.create', {
    peerId: String(peer._id),
    name: peer.name,
    peerType: peer.peerType,
    tunnelIp: peer.tunnelIp,
    routerId: peer.routerId ? String(peer.routerId) : null,
    radiusServerId: peer.radiusServerId ? String(peer.radiusServerId) : null,
  });

  const lookup = await buildTargetLookups(tenantId);
  const peerPlain = peer.toObject();
  return {
    peer: serializePeer(peerPlain, lookup),
    provisioning: {
      mikrotikScript: renderPeerMikrotikScript(hub, peerPlain, { privateKey, presharedKey }),
      linuxConfig: renderPeerLinuxConfig(hub, peerPlain, { privateKey, presharedKey }),
    },
  };
}

async function updatePeer(tenantId, peerId, payload = {}, actor = {}) {
  if (!mongoose.isValidObjectId(peerId)) throw serviceError(400, 'Invalid peer identifier.');
  const peer = await WireGuardPeer.findOne({ _id: peerId, tenantId }).select('+privateKey +presharedKey');
  if (!peer) throw serviceError(404, 'WireGuard peer not found.');

  if (payload.name !== undefined) {
    const name = String(payload.name || '').trim();
    if (!name || name.length > 80) throw serviceError(400, 'Peer name must be 1-80 characters.');
    peer.name = name;
  }
  if (payload.peerType !== undefined && ['mikrotik', 'radius', 'server'].includes(payload.peerType)) {
    peer.peerType = payload.peerType;
  }
  if (payload.enabled !== undefined) peer.enabled = Boolean(payload.enabled);
  if (payload.notes !== undefined) peer.notes = String(payload.notes || '').trim().slice(0, 500);
  if (payload.extraAllowedCidrs !== undefined) {
    peer.extraAllowedCidrs = normalizeExtraCidrs(payload.extraAllowedCidrs);
  }
  if (payload.persistentKeepalive !== undefined) {
    const keepalive = Number(payload.persistentKeepalive);
    if (!Number.isInteger(keepalive) || keepalive < 0 || keepalive > 300) {
      throw serviceError(400, 'Persistent keepalive must be between 0 and 300 seconds.');
    }
    peer.persistentKeepalive = keepalive;
  }
  if (payload.routerApiTls !== undefined) peer.routerApiTls = Boolean(payload.routerApiTls);
  if (payload.routerApiPort !== undefined) {
    const port = Number(payload.routerApiPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw serviceError(400, 'Router API port must be between 1 and 65535.');
    }
    peer.routerApiPort = port;
  }

  if (payload.routerId !== undefined) {
    if (peer.routerId && String(peer.routerId) !== String(payload.routerId || '')) {
      await MikroTikConnection.updateOne(
        { _id: peer.routerId, tenant: tenantId, wireguardPeerId: peer._id },
        { $set: { wireguardPeerId: null, connectionMode: 'direct' } }
      );
    }
    if (!payload.routerId) {
      peer.routerId = null;
    } else {
      if (!mongoose.isValidObjectId(payload.routerId)) throw serviceError(400, 'Invalid routerId.');
      const routerDoc = await MikroTikConnection.findOne({ _id: payload.routerId, tenant: tenantId }).lean();
      if (!routerDoc) throw serviceError(404, 'Selected router was not found in this workspace.');
      peer.routerId = routerDoc._id;
    }
  }

  if (payload.radiusServerId !== undefined) {
    if (peer.radiusServerId && String(peer.radiusServerId) !== String(payload.radiusServerId || '')) {
      await RadiusServer.updateOne(
        { _id: peer.radiusServerId, tenantId, wireguardPeerId: peer._id },
        { $set: { wireguardPeerId: null, connectionMode: 'direct' } }
      );
    }
    if (!payload.radiusServerId) {
      peer.radiusServerId = null;
    } else {
      if (!mongoose.isValidObjectId(payload.radiusServerId)) throw serviceError(400, 'Invalid radiusServerId.');
      const radiusDoc = await RadiusServer.findOne({ _id: payload.radiusServerId, tenantId }).lean();
      if (!radiusDoc) throw serviceError(404, 'Selected RADIUS server was not found in this workspace.');
      peer.radiusServerId = radiusDoc._id;
    }
  }

  if (payload.rotateKeys === true) {
    const generated = generateKeyPair();
    peer.privateKey = generated.privateKey;
    peer.publicKey = generated.publicKey;
    peer.hasManagedPrivateKey = true;
    if (payload.usePresharedKey !== false) {
      peer.presharedKey = generatePresharedKey();
      peer.hasPresharedKey = true;
    }
  } else if (payload.publicKey && String(payload.publicKey).trim() !== peer.publicKey) {
    const customPub = String(payload.publicKey).trim();
    if (!isValidWireGuardKey(customPub)) {
      throw serviceError(400, 'Provided public key must be a valid 32-byte base64 WireGuard key.');
    }
    peer.publicKey = customPub;
    peer.privateKey = null;
    peer.hasManagedPrivateKey = false;
  }

  peer.updatedBy = actorObjectId(actor);
  await peer.save();

  if (payload.applyTunnelAddress === true || payload.routerId || payload.radiusServerId) {
    await applyPeerLinkToTarget({
      tenantId,
      peer,
      applyTunnelAddress: payload.applyTunnelAddress !== false,
    });
  }

  await logAudit(tenantId, actor, 'wireguard.peer.update', {
    peerId: String(peer._id),
    name: peer.name,
    enabled: peer.enabled,
    rotatedKeys: Boolean(payload.rotateKeys),
  });

  const lookup = await buildTargetLookups(tenantId);
  return serializePeer(peer.toObject(), lookup);
}

async function deletePeer(tenantId, peerId, actor = {}) {
  if (!mongoose.isValidObjectId(peerId)) throw serviceError(400, 'Invalid peer identifier.');
  const peer = await WireGuardPeer.findOneAndDelete({ _id: peerId, tenantId }).lean();
  if (!peer) throw serviceError(404, 'WireGuard peer not found.');

  await Promise.all([
    MikroTikConnection.updateMany(
      { tenant: tenantId, wireguardPeerId: peer._id },
      { $set: { wireguardPeerId: null, connectionMode: 'direct' } }
    ),
    RadiusServer.updateMany(
      { tenantId, wireguardPeerId: peer._id },
      { $set: { wireguardPeerId: null, connectionMode: 'direct' } }
    ),
  ]);
  if (peer.routerId) {
    await manager.invalidate(tenantId, peer.routerId);
  }

  await logAudit(tenantId, actor, 'wireguard.peer.delete', {
    peerId: String(peer._id),
    name: peer.name,
    tunnelIp: peer.tunnelIp,
  });

  return { deleted: true, id: String(peer._id) };
}

async function getPeerProvisioningConfig(tenantId, peerId) {
  if (!mongoose.isValidObjectId(peerId)) throw serviceError(400, 'Invalid peer identifier.');
  const [hub, peer] = await Promise.all([
    WireGuardHub.findOne({ tenantId }).lean(),
    WireGuardPeer.findOne({ _id: peerId, tenantId }).select('+privateKey +presharedKey').lean(),
  ]);
  if (!hub) throw serviceError(404, 'WireGuard hub is not configured yet.');
  if (!peer) throw serviceError(404, 'WireGuard peer not found.');

  const privateKey = peer.privateKey ? decryptField(peer.privateKey) : null;
  const presharedKey = peer.presharedKey ? decryptField(peer.presharedKey) : null;
  const lookup = await buildTargetLookups(tenantId);

  return {
    peer: serializePeer(peer, lookup),
    hub: serializeHub(hub),
    mikrotikScript: renderPeerMikrotikScript(hub, peer, { privateKey, presharedKey }),
    linuxConfig: renderPeerLinuxConfig(hub, peer, { privateKey, presharedKey }),
  };
}

async function ingestGatewayStatus(tenantId, payload = {}, agentLabel = null) {
  const peers = Array.isArray(payload.peers) ? payload.peers : [];
  let updated = 0;

  for (const item of peers) {
    if (!item || !isValidWireGuardKey(item.publicKey)) continue;
    const setFields = {
      rxBytes: Math.max(0, Number(item.rxBytes) || 0),
      txBytes: Math.max(0, Number(item.txBytes) || 0),
    };
    if (item.endpoint !== undefined) {
      setFields.lastEndpoint = item.endpoint ? String(item.endpoint).trim().slice(0, 120) : null;
    }
    if (item.lastHandshakeAt) {
      const date = new Date(item.lastHandshakeAt);
      if (Number.isFinite(date.getTime())) {
        setFields.lastHandshakeAt = date;
      }
    }
    const result = await WireGuardPeer.updateOne(
      { tenantId, publicKey: item.publicKey.trim() },
      { $set: setFields }
    );
    if (result.modifiedCount || result.matchedCount) updated += 1;
  }

  await WireGuardHub.updateOne(
    { tenantId },
    {
      $set: {
        lastSyncedAt: new Date(),
        ...(agentLabel ? { lastSyncAgent: String(agentLabel).slice(0, 120) } : {}),
      },
    }
  );

  return { updated, received: peers.length };
}

module.exports = {
  createPeer,
  deletePeer,
  getHub,
  getPeerProvisioningConfig,
  ingestGatewayStatus,
  listPeers,
  peerConnectionState,
  renderTenantHubConfig,
  updatePeer,
  upsertHub,
};
