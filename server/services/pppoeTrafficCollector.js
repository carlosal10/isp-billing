'use strict';
const Router = require('../models/MikrotikConnection');
const Sample = require('../models/PppoeTrafficSample');
const manager = require('../utils/mikrotikConnectionManager');
const { listPppoeWithTraffic } = require('./pppoeTrafficReadService');
const { PERIOD_MS, WINDOW_MS, snapshotRows, summarizeSamples } = require('./pppoeRollingUsage');
const enabled = () => process.env.PPPOE_USAGE_POLL_ENABLED === 'true';
let timer = null, active = null, stopped = true;
async function capture(router, command = manager.sendCommand) {
  const tenantId = String(router.tenant), serverId = String(router._id);
  // No stale cached response: a failed read must not become a zero sample.
  const print = async (_tenant,path,words,timeoutMs) => {
    const rows = await command(path,words,{tenantId,serverId,timeoutMs,retryCount:1});
    return Array.isArray(rows) ? rows : rows ? [rows] : [];
  };
  const users = await listPppoeWithTraffic({tenantId,serverId,print});
  const observedAt = new Date();
  const sessions = snapshotRows(users);
  const bucket = new Date(Math.floor(+observedAt / PERIOD_MS) * PERIOD_MS);
  await Sample.updateOne({tenantId,routerId:serverId,bucket},
    {$setOnInsert:{observedAt,sessions}},{upsert:true}).catch(e => { if (e.code !== 11000) throw e; });
}
async function collect() {
  // Select exact registered router IDs from their workspace. Bound the number
  // of simultaneous connections and yield between them. No Internet probes.
  const cursor = Router.find({}).select('_id tenant').sort({_id:1}).lean().cursor();
  let group = [];
  try {
    for await (const router of cursor) {
      if (stopped) break;
      group.push(capture(router).catch(() => console.warn('[pppoe-usage] measurement unavailable')));
      if (group.length === 4) { await Promise.all(group); group = []; }
    }
    await Promise.all(group);
  } finally { await cursor.close(); }
}
async function start() {
  if (!enabled() || !stopped) return;
  await Sample.createIndexes();
  if (!stopped) return;
  stopped = false;
  const tick = () => {
    if (stopped) return;
    active = collect().catch(() => console.warn('[pppoe-usage] collection unavailable')).finally(() => {
      active = null;
      if (!stopped) { timer = setTimeout(tick,PERIOD_MS); timer.unref(); }
    });
  };
  timer = setTimeout(tick,1000); timer.unref();
}
async function stop() {
  stopped = true;
  clearTimeout(timer);
  if (active) await active;
}
const cache = new Map();
async function resolveRouterId({tenantId,serverId}) {
  // Same selector as connection loader; exact ID is reused for live and history.
  const router = await Router.findOne({tenant:tenantId,...(serverId ? {_id:serverId}: {})})
    .select('_id').sort({primary:-1,_id:1}).lean();
  return router ? String(router._id) : null;
}
async function readRolling({tenantId,serverId}) {
  if (!enabled() || !serverId) return new Map();
  const key = JSON.stringify([String(tenantId),String(serverId)]);
  const now = Date.now();
  const cached = cache.get(key);
  if (cached && now - cached.at < 30_000) return cached.value;
  const samples = await Sample.find({tenantId,routerId:serverId,observedAt:{$gte:new Date(now-WINDOW_MS),$lte:new Date(now)}})
    .sort({observedAt:1}).limit(290).select('observedAt sessions').lean();
  const value = summarizeSamples(samples,now);
  while (cache.size >= 128) cache.delete(cache.keys().next().value);
  cache.set(key,{at:now,value});
  return value;
}
module.exports = { start, stop, readRolling, capture, resolveRouterId, enabled };
