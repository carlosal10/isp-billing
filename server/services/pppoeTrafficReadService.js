'use strict';
// RouterOS /ppp/active is a session inventory; PPPoE server bindings map
// the session to a real interface whose stats hold the RX/TX counters.
const { byteCounter, mapPPPActiveRow, rosPrint } = require('./mikrotikSupport');
const normalizeMac = value => String(value || '').replace(/[^0-9a-f]/gi, '').toLowerCase();
const yes = value => value === true || ['true', 'yes', '1'].includes(String(value).toLowerCase());
function mergePppoeCounters(rows, links, stats) {
  const mapped = rows.map(mapPPPActiveRow);
  const byName = new Map();
  for (const stat of stats) {
    if (!stat.name || byName.has(stat.name)) {
      if (stat.name) byName.set(stat.name, null);
      continue;
    }
    byName.set(stat.name, stat);
  }
  const counts = new Map();
  for (const user of mapped) counts.set(user.username, (counts.get(user.username) || 0) + 1);
  return mapped.map((user, index) => {
    if (user['bytes-in'] != null && user['bytes-out'] != null) return user;
    const session = rows[index];
    if (session.service && session.service !== 'pppoe') return user;
    if (!user.username) return user;
    const caller = normalizeMac(session['caller-id']);
    let candidates = links.filter(link => link.user === user.username && link.name &&
      (link.running == null || yes(link.running)));
    // For shared usernames, use the caller MAC to avoid attaching one client's
    // traffic to another active session. If there is no unique match, show unknown.
    if (caller) candidates = candidates.filter(link => {
      const peer = normalizeMac(link['remote-address']);
      return peer ? peer === caller : counts.get(user.username) === 1;
    });
    else if (counts.get(user.username) !== 1) return user;
    if (candidates.length !== 1) return user;
    const stat = byName.get(candidates[0].name);
    if (!stat) return user;
    return { ...user,
      'bytes-in': user['bytes-in'] ?? byteCounter(stat['rx-byte'], stat['rx-bytes']),
      'bytes-out': user['bytes-out'] ?? byteCounter(stat['tx-byte'], stat['tx-bytes'])
    };
  });
}
async function listPppoeWithTraffic({ tenantId, serverId, print = rosPrint }) {
  const common = { heavy: true, cacheTtlMs: 10_000, allowStaleMs: 30_000, serverId };
  const rows = await print(tenantId, '/ppp/active/print', [], 10_000,
    { ...common, cacheKey: `pppoe_active:${tenantId}` });
  const mapped = rows.map(mapPPPActiveRow);
  if (!mapped.some(row => row['bytes-in'] == null || row['bytes-out'] == null)) return mapped;
  // Two bounded batched reads per refresh, never a separate request per customer.
  try {
    const links = await print(tenantId, '/interface/pppoe-server/print',
      ['=.proplist=name,user,remote-address,running'], 10_000,
      { ...common, cacheKey: `pppoe_bindings:${tenantId}` });
    if (!links.length) return mapped;
    const stats = await print(tenantId, '/interface/print',
      ['=stats=', '=.proplist=name,rx-byte,tx-byte', '?type=pppoe-in'], 10_000,
      { ...common, cacheKey: `pppoe_interface_stats:${tenantId}` });
    return mergePppoeCounters(rows, links, stats);
  } catch {
    // The subscription inventory remains useful even if stats are unavailable.
    return mapped;
  }
}
module.exports = { mergePppoeCounters, listPppoeWithTraffic };
