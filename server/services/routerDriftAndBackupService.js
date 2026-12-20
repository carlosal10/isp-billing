'use strict';

const crypto = require('crypto');
const MikroTikConnection = require('../models/MikrotikConnection');
const NetworkAssignment = require('../models/NetworkAssignment');
const RouterConfigBackup = require('../models/RouterConfigBackup');
const { decryptField } = require('../security/fieldEncryption');
const manager = require('../utils/mikrotikConnectionManager');

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function isDisabled(row) {
  return ['yes', 'true', '1'].includes(String(row?.disabled || '').toLowerCase());
}

function extractIp(target) {
  const ip = String(target || '').split(',')[0].split('/')[0].trim();
  return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip) ? ip : '';
}

function renderRouterSnapshotRsc({ router, identity, profiles, secrets, queues, addresses }) {
  const lines = [
    `# SwiftBridge Encrypted RouterOS Snapshot`,
    `# Router: ${router.name || router.host} (${router.host})`,
    `# Identity: ${identity || 'unknown'}`,
    '',
    '/ppp profile',
    ...profiles.map(
      (p) =>
        `add name="${p.name || ''}" rate-limit="${p['rate-limit'] || ''}" local-address="${p['local-address'] || ''}"`
    ),
    '',
    '/ppp secret',
    ...secrets.map(
      (s) =>
        `add name="${s.name || ''}" profile="${s.profile || ''}" disabled=${isDisabled(s) ? 'yes' : 'no'} comment="${s.comment || ''}"`
    ),
    '',
    '/queue simple',
    ...queues.map(
      (q) =>
        `add name="${q.name || ''}" target="${q.target || ''}" max-limit="${q['max-limit'] || ''}" disabled=${isDisabled(q) ? 'yes' : 'no'}`
    ),
    '',
    '/ip address',
    ...addresses.map(
      (a) =>
        `add address="${a.address || ''}" interface="${a.interface || ''}" disabled=${isDisabled(a) ? 'yes' : 'no'}`
    ),
  ];
  return lines.join('\n');
}

function computeLineDiff(beforeText = '', afterText = '') {
  const beforeLines = String(beforeText || '').split(/\r?\n/);
  const afterLines = String(afterText || '').split(/\r?\n/);
  const beforeSet = new Set(beforeLines);
  const afterSet = new Set(afterLines);

  const removed = beforeLines.filter((line) => line && !afterSet.has(line));
  const added = afterLines.filter((line) => line && !beforeSet.has(line));
  const unchangedCount = afterLines.filter((line) => line && beforeSet.has(line)).length;

  const diffLines = [
    ...removed.map((line) => `- ${line}`),
    ...added.map((line) => `+ ${line}`),
  ];

  return {
    changed: added.length > 0 || removed.length > 0,
    addedCount: added.length,
    removedCount: removed.length,
    unchangedCount,
    added,
    removed,
    diffLines,
  };
}

async function captureRouterBackup({
  tenantId,
  routerId,
  capturedBy = 'manual',
  sendCommand = (...args) => manager.sendCommand(...args),
}) {
  const router = await MikroTikConnection.findOne({ _id: routerId, tenant: tenantId }).lean();
  if (!router) throw httpError(404, 'MikroTik router not found.');

  const ctx = { tenantId: String(tenantId), serverId: String(router._id), timeoutMs: 12000, retryCount: 0 };
  const [identityRows, profiles, secrets, queues, addresses] = await Promise.all([
    sendCommand('/system/identity/print', [], ctx).catch(() => []),
    sendCommand('/ppp/profile/print', [], ctx).catch(() => []),
    sendCommand('/ppp/secret/print', [], ctx).catch(() => []),
    sendCommand('/queue/simple/print', [], ctx).catch(() => []),
    sendCommand('/ip/address/print', [], ctx).catch(() => []),
  ]);

  const identity = Array.isArray(identityRows) && identityRows[0]?.name ? identityRows[0].name : router.name;
  const rsc = renderRouterSnapshotRsc({
    router,
    identity,
    profiles: Array.isArray(profiles) ? profiles : [],
    secrets: Array.isArray(secrets) ? secrets : [],
    queues: Array.isArray(queues) ? queues : [],
    addresses: Array.isArray(addresses) ? addresses : [],
  });

  const checksum = crypto.createHash('sha256').update(rsc).digest('hex');
  const backup = await RouterConfigBackup.create({
    tenantId,
    routerId: router._id,
    routerName: router.name || router.host,
    format: 'rsc',
    checksum,
    sizeBytes: Buffer.byteLength(rsc, 'utf8'),
    configEncrypted: rsc,
    summary: {
      secretCount: Array.isArray(secrets) ? secrets.length : 0,
      profileCount: Array.isArray(profiles) ? profiles.length : 0,
      queueCount: Array.isArray(queues) ? queues.length : 0,
      addressCount: Array.isArray(addresses) ? addresses.length : 0,
    },
    capturedBy: String(capturedBy || 'manual'),
  });

  return {
    _id: backup._id,
    routerId: backup.routerId,
    routerName: backup.routerName,
    checksum: backup.checksum,
    sizeBytes: backup.sizeBytes,
    summary: backup.summary,
    capturedBy: backup.capturedBy,
    createdAt: backup.createdAt,
  };
}

async function listRouterBackups({ tenantId, routerId = null, limit = 50 }) {
  const filter = { tenantId };
  if (routerId) filter.routerId = routerId;
  return RouterConfigBackup.find(filter)
    .sort({ createdAt: -1 })
    .limit(Math.min(200, Math.max(1, Number(limit) || 50)))
    .lean();
}

async function getRouterBackupContent({ tenantId, backupId }) {
  const doc = await RouterConfigBackup.findOne({ _id: backupId, tenantId })
    .select('+configEncrypted')
    .lean();
  if (!doc) throw httpError(404, 'Router backup not found.');
  return {
    _id: doc._id,
    routerId: doc.routerId,
    routerName: doc.routerName,
    checksum: doc.checksum,
    sizeBytes: doc.sizeBytes,
    summary: doc.summary,
    createdAt: doc.createdAt,
    content: decryptField(doc.configEncrypted),
  };
}

async function diffRouterBackups({ tenantId, fromBackupId, toBackupId }) {
  const [fromDoc, toDoc] = await Promise.all([
    getRouterBackupContent({ tenantId, backupId: fromBackupId }),
    getRouterBackupContent({ tenantId, backupId: toBackupId }),
  ]);
  const diff = computeLineDiff(fromDoc.content, toDoc.content);
  return {
    from: { _id: fromDoc._id, checksum: fromDoc.checksum, createdAt: fromDoc.createdAt },
    to: { _id: toDoc._id, checksum: toDoc.checksum, createdAt: toDoc.createdAt },
    ...diff,
  };
}

async function auditRouterDrift({
  tenantId,
  routerId,
  sendCommand = (...args) => manager.sendCommand(...args),
}) {
  const router = await MikroTikConnection.findOne({ _id: routerId, tenant: tenantId }).lean();
  if (!router) throw httpError(404, 'MikroTik router not found.');

  const ctx = { tenantId: String(tenantId), serverId: String(router._id), timeoutMs: 12000, retryCount: 0 };
  const [assignments, secretsRaw, queuesRaw] = await Promise.all([
    NetworkAssignment.find({
      tenantId,
      routerId: router._id,
      status: { $in: ['active', 'suspended', 'error'] },
    }).lean(),
    sendCommand('/ppp/secret/print', [], ctx).catch(() => []),
    sendCommand('/queue/simple/print', [], ctx).catch(() => []),
  ]);

  const secretByName = new Map(
    (Array.isArray(secretsRaw) ? secretsRaw : [])
      .filter((s) => s?.name)
      .map((s) => [String(s.name).trim(), s])
  );
  const queueByIp = new Map(
    (Array.isArray(queuesRaw) ? queuesRaw : [])
      .map((q) => [extractIp(q?.target), q])
      .filter(([ip]) => Boolean(ip))
  );

  const missingOnRouter = [];
  const stateMismatches = [];
  const managedPppoe = new Set();
  const managedStatic = new Set();

  for (const a of assignments) {
    const expectedDisabled = a.desiredState === 'suspended' || a.status === 'suspended';

    if (a.accessType === 'pppoe' && a.username) {
      managedPppoe.add(a.username);
      const live = secretByName.get(a.username);
      if (!live) {
        missingOnRouter.push({ assignmentId: a._id, accessType: 'pppoe', identifier: a.username });
      } else if (isDisabled(live) !== expectedDisabled) {
        stateMismatches.push({
          assignmentId: a._id,
          accessType: 'pppoe',
          identifier: a.username,
          expectedState: expectedDisabled ? 'suspended' : 'active',
          routerState: isDisabled(live) ? 'suspended' : 'active',
        });
      }
    }

    if (a.accessType === 'static' && a.ipAddress) {
      managedStatic.add(a.ipAddress);
      const live = queueByIp.get(a.ipAddress);
      if (!live) {
        missingOnRouter.push({ assignmentId: a._id, accessType: 'static', identifier: a.ipAddress });
      } else if (isDisabled(live) !== expectedDisabled) {
        stateMismatches.push({
          assignmentId: a._id,
          accessType: 'static',
          identifier: a.ipAddress,
          expectedState: expectedDisabled ? 'suspended' : 'active',
          routerState: isDisabled(live) ? 'suspended' : 'active',
        });
      }
    }
  }

  const unmanagedOnRouter = [];
  for (const [username, secret] of secretByName.entries()) {
    if (!managedPppoe.has(username)) {
      unmanagedOnRouter.push({ accessType: 'pppoe', identifier: username, disabled: isDisabled(secret) });
    }
  }
  for (const [ip, queue] of queueByIp.entries()) {
    if (!managedStatic.has(ip)) {
      unmanagedOnRouter.push({ accessType: 'static', identifier: ip, name: queue.name || '', disabled: isDisabled(queue) });
    }
  }

  return {
    router: { _id: router._id, name: router.name || router.host, host: router.host },
    auditedAt: new Date().toISOString(),
    inSync:
      missingOnRouter.length === 0 &&
      stateMismatches.length === 0 &&
      unmanagedOnRouter.length === 0,
    counts: {
      assignmentsChecked: assignments.length,
      missingOnRouter: missingOnRouter.length,
      stateMismatches: stateMismatches.length,
      unmanagedOnRouter: unmanagedOnRouter.length,
    },
    missingOnRouter,
    stateMismatches,
    unmanagedOnRouter,
  };
}

module.exports = {
  computeLineDiff,
  captureRouterBackup,
  listRouterBackups,
  getRouterBackupContent,
  diffRouterBackups,
  auditRouterDrift,
};
