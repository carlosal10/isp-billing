'use strict';

const Router = require('../models/MikrotikConnection');
const manager = require('../utils/mikrotikConnectionManager');
const { connectionDiagnostic } = require('./routerConnectionDiagnostics');

const FRESH_MS = 45_000;
const FAILURE_FRESH_MS = 30_000;
const MAX_PROBES_PER_REPORT = 8;
const MAX_CONCURRENT_PROBES = 4;
const PROBE_TIMEOUT_MS = 8000;
const MAX_CACHED = 1024;

async function registeredRouters(tenantId) {
  return Router.find({ tenant: tenantId }).select('_id name host port updatedAt').sort({ _id: 1 }).lean();
}

function createRouterHealthReader({
  listRouters = registeredRouters,
  getPool = manager.getStatus,
  command = manager.sendCommand,
  now = Date.now,
  maxProbes = MAX_PROBES_PER_REPORT,
  maxParallel = MAX_CONCURRENT_PROBES,
} = {}) {
  const cache = new Map();
  const inFlight = new Map();
  let activeProbes = 0;
  const time = value => value == null ? 0 : new Date(value).getTime() || 0;
  const keyFor = (tenantId, routerId) => JSON.stringify([String(tenantId), String(routerId)]);

  function prune() {
    const cutoff = now() - FRESH_MS;
    for (const [key, item] of cache) if (item.at < cutoff) cache.delete(key);
    while (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value);
  }

  async function verify(tenantId, row) {
    if (activeProbes >= maxParallel) return { status: 'unverified', reason: 'probe_capacity', at: null };
    activeProbes++;
    try {
      const result = await command('/system/identity/print', ['=.proplist=name'], {
        tenantId, serverId: String(row._id), timeoutMs: PROBE_TIMEOUT_MS, retryCount: 1,
      });
      const rows = Array.isArray(result) ? result : result ? [result] : [];
      return rows.some(item => typeof item?.name === 'string' && item.name.trim())
        ? { status: 'connected', reason: null, at: now() }
        : { status: 'unverified', reason: 'empty_identity', at: now() };
    } catch (error) {
      const code = connectionDiagnostic(error).code;
      return {
        status: ['unreachable', 'dns', 'refused'].includes(code) ? 'unreachable' : 'unverified',
        reason: code, at: now(),
      };
    } finally {
      activeProbes--;
    }
  }

  async function collect(tenantId) {
    const registered = await listRouters(tenantId);
    // Use only IDs of registered routers in this workspace, never arbitrary
    // pooled hosts or the default router for another explicit selection.
    const snapshot = new Map(getPool().filter(p => String(p.tenantId) === String(tenantId))
      .map(p => [String(p.key), p]));
    prune();
    const entries = registered.map(row => {
      const id = String(row._id);
      const key = keyFor(tenantId, id);
      const pool = snapshot.get(String(tenantId) + ':' + id);
      const updated = time(row.updatedAt);
      const lastOk = time(pool?.lastOkAt);
      const validRecentSuccess = lastOk > 0 && lastOk >= updated && now() - lastOk <= FRESH_MS &&
        !pool?.lastErr && !pool?.fails;
      const saved = cache.get(key);
      const freshSaved = saved && saved.version === updated && saved.at >= updated &&
        now() - saved.at <= (saved.status === 'connected' ? FRESH_MS : FAILURE_FRESH_MS) &&
        !(saved.status === 'connected' && (pool?.fails || pool?.lastErr));
      // A socket may have closed normally after the last successful API
      // response. The response, not the open socket, is the health evidence.
      const evidence = validRecentSuccess && (!freshSaved || lastOk >= saved.at)
        ? { status: 'connected', at: lastOk, reason: null }
        : freshSaved ? saved : null;
      return { row, id, key, updated, queueLength: Number(pool?.queueLength || 0), evidence,
        lastCheck: Math.max(lastOk, saved?.at || 0) };
    });

    // Request-time, read-only probes are bounded and deduplicated. Large
    // fleets can be checked in batches on refresh without starving router
    // operations or holding the HTTP request for every router's timeout.
    const pending = entries.filter(item => !item.evidence && item.queueLength < 50)
      .sort((a,b) => a.lastCheck - b.lastCheck || a.id.localeCompare(b.id)).slice(0, maxProbes);
    for (let i = 0; i < pending.length; i += maxParallel) {
      await Promise.all(pending.slice(i, i + maxParallel).map(async item => {
        const evidence = await verify(tenantId, item.row);
        item.evidence = evidence;
        if (evidence.at !== null) {
          prune();
          cache.set(item.key, { ...evidence, version: item.updated });
        }
      }));
    }

    return entries.map(item => ({
      routerId: item.id, name: item.row.name || 'Router', host: item.row.host, port: item.row.port,
      status: item.evidence?.status || 'unverified',
      checkedAt: item.evidence?.at ? new Date(item.evidence.at).toISOString() : null,
      reason: item.evidence?.reason || (item.evidence ? null : item.queueLength >= 50 ? 'busy' : 'awaiting_probe'),
      queueLength: item.queueLength,
    }));
  }

  return async function read(tenantId) {
    const key = String(tenantId);
    if (inFlight.has(key)) return inFlight.get(key);
    const task = collect(tenantId);
    inFlight.set(key, task);
    try { return await task; }
    finally { inFlight.delete(key); }
  };
}

module.exports = { createRouterHealthReader, readTenantRouterHealth: createRouterHealthReader() };
