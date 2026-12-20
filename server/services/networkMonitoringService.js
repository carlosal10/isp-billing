'use strict';

const MikroTikConnection = require('../models/MikrotikConnection');
const RouterMetricSnapshot = require('../models/RouterMetricSnapshot');
const NocIncident = require('../models/NocIncident');
const manager = require('../utils/mikrotikConnectionManager');

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

async function pollRouterHealth({
  tenantId,
  routerId,
  sendCommand = (...args) => manager.sendCommand(...args),
}) {
  const router = await MikroTikConnection.findOne({ _id: routerId, tenant: tenantId }).lean();
  if (!router) throw httpError(404, 'MikroTik router not found.');

  const ctx = {
    tenantId: String(tenantId),
    serverId: String(router._id),
    timeoutMs: 8000,
    retryCount: 0,
  };
  const started = Date.now();

  try {
    const [resources, pppActive, hsActive, interfaces] = await Promise.all([
      sendCommand('/system/resource/print', [], ctx),
      sendCommand('/ppp/active/print', [], ctx).catch(() => []),
      sendCommand('/ip/hotspot/active/print', [], ctx).catch(() => []),
      sendCommand('/interface/print', [], ctx).catch(() => []),
    ]);

    const resRow = Array.isArray(resources) ? resources[0] || {} : {};
    const totalMem = Number(resRow['total-memory'] || 0);
    const freeMem = Number(resRow['free-memory'] || 0);
    const snapshot = await RouterMetricSnapshot.create({
      tenantId,
      routerId: router._id,
      status: 'online',
      cpuLoadPercent: Number(resRow['cpu-load'] || 0),
      memoryTotalBytes: totalMem,
      memoryUsedBytes: Math.max(0, totalMem - freeMem),
      uptime: String(resRow.uptime || ''),
      version: String(resRow.version || ''),
      activePppoeCount: Array.isArray(pppActive) ? pppActive.length : 0,
      activeHotspotCount: Array.isArray(hsActive) ? hsActive.length : 0,
      latencyMs: Date.now() - started,
      interfaces: (Array.isArray(interfaces) ? interfaces : []).slice(0, 20).map((iface) => ({
        name: String(iface.name || ''),
        running: ['true', 'yes', '1'].includes(String(iface.running || '').toLowerCase()),
        rxBytes: Number(iface['rx-byte'] || 0),
        txBytes: Number(iface['tx-byte'] || 0),
      })),
      recordedAt: new Date(),
    });

    return { snapshot: snapshot.toObject(), incidentCreated: false };
  } catch (err) {
    const errMsg = err?.message || 'Router unreachable';
    const snapshot = await RouterMetricSnapshot.create({
      tenantId,
      routerId: router._id,
      status: 'offline',
      latencyMs: Date.now() - started,
      error: errMsg,
      recordedAt: new Date(),
    });

    // Auto-create an open NOC outage incident if one isn't already open for this router
    const title = `Router Offline: ${router.name || router.host}`;
    const existingIncident = await NocIncident.findOne({
      tenantId,
      title,
      status: { $in: ['open', 'investigating', 'mitigated'] },
    }).lean();

    let incident = existingIncident;
    let incidentCreated = false;
    if (!existingIncident) {
      incident = await NocIncident.create({
        tenantId,
        incidentNumber: `INC-MON-${Date.now().toString(36).toUpperCase()}`,
        title,
        summary: `Automated health poll could not reach ${router.name || router.host} (${router.host}): ${errMsg}`,
        kind: 'outage',
        severity: 'critical',
        status: 'open',
        site: router.site || null,
        routerName: router.name || router.host,
        metadata: { source: 'health-poll', routerId: String(router._id) },
      });
      incidentCreated = Boolean(incident);
    }

    return {
      snapshot: snapshot.toObject(),
      incidentCreated,
      incidentId: incident?._id || null,
    };
  }
}

async function getRouterMetricsHistory({ tenantId, routerId, limit = 60 }) {
  return RouterMetricSnapshot.find({ tenantId, routerId })
    .sort({ recordedAt: -1 })
    .limit(Math.min(500, Math.max(1, Number(limit) || 60)))
    .lean();
}

async function getNetworkGeoTopology({ tenantId }) {
  const routers = await MikroTikConnection.find({ tenant: tenantId })
    .select('name host site connectionMode location lastVerifiedAt')
    .lean();

  const nodes = await Promise.all(
    routers.map(async (r) => {
      const latest = await RouterMetricSnapshot.findOne({ tenantId, routerId: r._id })
        .sort({ recordedAt: -1 })
        .lean();
      return {
        routerId: r._id,
        name: r.name,
        host: r.host,
        site: r.site || '',
        connectionMode: r.connectionMode || 'direct',
        location: r.location || null,
        latestMetric: latest || null,
      };
    })
  );

  return { nodes };
}

module.exports = {
  pollRouterHealth,
  getRouterMetricsHistory,
  getNetworkGeoTopology,
};
