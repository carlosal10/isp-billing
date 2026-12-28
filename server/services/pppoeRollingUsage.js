'use strict';
const { createHash } = require('node:crypto');
const PERIOD_MS = 5 * 60_000;
const WINDOW_MS = 24 * 60 * 60_000;
const MAX_GAP_MS = 2 * PERIOD_MS + 60_000;
const MAX_ROWS = 250;
const validCounter = value => (typeof value === 'string' || typeof value === 'number') && /^\d{1,20}$/.test(String(value)) && (typeof value !== 'number' || Number.isSafeInteger(value)) && BigInt(value) <= 18446744073709551615n;

function uptimeSeconds(value) {
  const text = String(value || '').trim();
  const match = /^(?:(\d+)w)?(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text);
  if (match && text) return match.slice(1).reduce((n, x, i) => n + Number(x || 0) * [604800,86400,3600,60,1][i], 0);
  const clock = /^(?:(\d+)w)?(?:(\d+)d)?(\d+):(\d{2}):(\d{2})$/.exec(text);
  if (clock) return clock.slice(1).reduce((n,x,i) => n + Number(x || 0) * [604800,86400,3600,60,1][i],0);
  return null;
}
function snapshotRows(users) {
  if (!Array.isArray(users) || users.length > MAX_ROWS) throw new Error('PPPOE_SAMPLE_CAPACITY');
  const rows = [];
  const seen = new Set();
  for (const user of users) {
    const raw = user._raw || {};
    const id = raw['.id'], username = user.username, caller = raw['caller-id'];
    const uptime = uptimeSeconds(user.uptime);
    if (!id || !caller || !username || username.length > 128 || !Number.isSafeInteger(uptime) ||
        (raw.service && raw.service !== 'pppoe') || !validCounter(user['bytes-in']) || !validCounter(user['bytes-out'])) continue;
    const key = createHash('sha256').update(JSON.stringify([String(id),String(caller),username])).digest('hex');
    if (seen.has(key)) throw new Error('PPPOE_AMBIGUOUS_SAMPLE');
    seen.add(key);
    rows.push({key, username, uptimeSeconds:uptime, uploadBytes:String(user['bytes-in']), downloadBytes:String(user['bytes-out'])});
  }
  return rows;
}
// A sample pair contributes only measured monotonic deltas for the same
// session, wholly inside the window. Never count first observations or
// interpolate across window boundaries, outages, resets or reconnects.
function summarizeSamples(samples, now = Date.now()) {
  const cutoff = now - WINDOW_MS;
  const results = new Map();
  const ordered = samples.filter(s => +new Date(s.observedAt) >= cutoff && +new Date(s.observedAt) <= now)
    .sort((a,b) => +new Date(a.observedAt) - +new Date(b.observedAt));
  let prior = null;
  for (const sample of ordered) {
    const currentAt = +new Date(sample.observedAt);
    if (prior) {
      const previousAt = +new Date(prior.observedAt), elapsed = currentAt - previousAt;
      if (elapsed > 0 && elapsed <= MAX_GAP_MS) {
        const previous = new Map(prior.sessions.map(row => [row.key,row]));
        for (const row of sample.sessions) {
          const old = previous.get(row.key);
          if (!old || old.username !== row.username || row.uptimeSeconds < old.uptimeSeconds ||
              Math.abs((row.uptimeSeconds - old.uptimeSeconds) * 1000 - elapsed) > 45_000) continue;
          const upload = BigInt(row.uploadBytes) - BigInt(old.uploadBytes);
          const download = BigInt(row.downloadBytes) - BigInt(old.downloadBytes);
          if (upload < 0n || download < 0n) continue;
          const entry = results.get(row.username) || { upload:0n, download:0n, intervals:0, first:previousAt, last:currentAt };
          entry.upload += upload;
          entry.download += download;
          entry.intervals++;
          entry.last = currentAt;
          results.set(row.username,entry);
        }
      }
    }
    prior = sample;
  }
  return new Map([...results].map(([username,entry]) => [username, {
    uploadBytes:entry.upload.toString(), downloadBytes:entry.download.toString(),
    observedFrom:new Date(entry.first).toISOString(), observedTo:new Date(entry.last).toISOString(),
    intervals:entry.intervals, quality:'observed_minimum',
  }]));
}
module.exports = { PERIOD_MS, WINDOW_MS, MAX_ROWS, uptimeSeconds, snapshotRows, summarizeSamples };
