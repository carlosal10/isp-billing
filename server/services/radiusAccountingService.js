'use strict';
const { z } = require('zod');
const { isIP } = require('node:net');
const Router = require('../models/MikrotikConnection');
const UsageEvent = require('../models/UsageEvent');
const Session = require('../models/RadiusSession');
const UsageCounter = require('../models/UsageCounter');
const NetworkAssignment = require('../models/NetworkAssignment');
const { financialTransaction } = require('./financialTransaction');
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const counter = z.string().regex(/^\d{1,20}$/).refine(v => BigInt(v) <= 18446744073709551615n);
const text = z.string().min(1).max(128).regex(/^[^\x00-\x1f\x7f]+$/);
const schema = z.object({
  routerId: z.string().regex(/^[a-f0-9]{24}$/i), sessionKey: text, username: text,
  accessType: z.enum(['pppoe','hotspot']).optional(),
  event: z.enum(['start', 'interim', 'stop']), occurredAt: z.string().datetime({ offset: true }),
  sessionSeconds: z.number().int().min(0).max(315360000),
  uploadBytes: counter, downloadBytes: counter,
  framedIp: z.string().refine(v => !!isIP(v)).optional(), terminateCause: z.string().max(128).optional(),
}).strict();
function normalizeAccounting(input, now = new Date()) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw fail(400, 'Invalid accounting snapshot. Counters must be unsigned 64-bit decimal strings.');
  const row = parsed.data, time = new Date(row.occurredAt);
  if (time > new Date(now.getTime() + 300000) || time < new Date(now.getTime() - 90 * 86400000)) throw fail(400, 'Accounting timestamp must be within the last 90 days and no more than five minutes ahead.');
  return { ...row, occurredAt: time, uploadBytes: BigInt(row.uploadBytes).toString(), downloadBytes: BigInt(row.downloadBytes).toString() };
}
const larger = (a, b) => BigInt(a || '0') >= BigInt(b) ? (a || '0') : b;
async function ingestAccounting(tenantId, input, sourceKeyId) {
  const row = normalizeAccounting(input);
  if (!await Router.exists({ _id: row.routerId, tenant: tenantId })) throw fail(404, 'Router not found in the API key workspace.');
  const query = { tenantId, routerId: row.routerId, sessionKey: row.sessionKey };
  const apply = () => financialTransaction(async () => {
    let session = await Session.findOne(query);
    if (session && session.username !== row.username) throw fail(409, 'Session key is already assigned to another username.');
    const previousTime = session?.lastEventAt;
    if (session && row.accessType && session.accessType !== row.accessType) throw fail(409, 'Session access type changed.');
    // The VPS forwards durable, timestamped snapshots. Late retransmissions
    // must never move a counter into the wrong time interval or reopen a session.
    if (previousTime && row.occurredAt < previousTime) return { id: String(session._id), status: session.status };
    if (previousTime && row.occurredAt > previousTime && row.sessionSeconds < (session.sessionSeconds || 0)) throw fail(409, 'Session clock reset requires a new accounting session key.');
    if (session?.status === 'stopped' && row.event !== 'stop') return { id: String(session._id), status: session.status };
    const previousUpload = session?.uploadBytes || '0';
    const previousDownload = session?.downloadBytes || '0';
    if (previousTime && row.occurredAt > previousTime && (BigInt(row.uploadBytes) < BigInt(previousUpload) || BigInt(row.downloadBytes) < BigInt(previousDownload))) throw fail(409, 'Counter reset requires a new accounting session key');
    if (!session) session = new Session({ ...query, username: row.username, status: 'active',
      startedAt: new Date(row.occurredAt.getTime() - row.sessionSeconds * 1000), accessType:row.accessType || 'pppoe' });
    // Cumulative counters are max-merged, never summed. Duplicates and delayed
    // packets cannot inflate totals, reduce counters or reopen a stopped session.
    session.uploadBytes = larger(session.uploadBytes, row.uploadBytes);
    session.downloadBytes = larger(session.downloadBytes, row.downloadBytes);
    session.sessionSeconds = Math.max(session.sessionSeconds || 0, row.sessionSeconds);
    if (!session.lastEventAt || row.occurredAt >= session.lastEventAt) {
      session.lastEventAt = row.occurredAt;
      if (row.framedIp) session.framedIp = row.framedIp;
    }
    if (row.event === 'stop') {
      session.status = 'stopped';
      if (!session.stoppedAt || row.occurredAt > session.stoppedAt) {
        session.stoppedAt = row.occurredAt; session.terminateCause = row.terminateCause || null;
      }
    }
    session.sourceKeyId = sourceKeyId;
    session.expiresAt = new Date(session.lastEventAt.getTime() + 90 * 86400000);
    await session.save();
    const assignments = await NetworkAssignment.find({ tenantId, routerId: row.routerId, username: row.username, status: { $ne: 'released' } }).select('_id customerId accessType').limit(2).lean();
    if (assignments.length > 1) throw fail(409, 'Username has multiple assignments on this router');
    const assignment = assignments[0];
    if (row.accessType && assignment && assignment.accessType !== row.accessType) throw fail(409, 'Accounting access type does not match the linked service.');
    const accessType = row.accessType || (assignment?.accessType === 'hotspot' ? 'hotspot' : 'pppoe');
    if (session.accessType !== accessType) { session.accessType = accessType; await session.save(); }
    if (assignment) await UsageEvent.updateMany({ tenantId, routerId: row.routerId, sessionKey: row.sessionKey, assignmentId: null }, { $set: { assignmentId: assignment._id, customerId: assignment.customerId } });
    const bucketStart = new Date(Date.UTC(row.occurredAt.getUTCFullYear(), row.occurredAt.getUTCMonth(), row.occurredAt.getUTCDate()));
    const delta = (current, previous) => BigInt(current) >= BigInt(previous) ? (BigInt(current) - BigInt(previous)).toString() : '0';
    const usageFilter = { tenantId, routerId: row.routerId, sessionKey: row.sessionKey, bucketStart };
    const usage = await UsageCounter.findOne(usageFilter);
    const add = (current, previous, existing) => (BigInt(existing || '0') + BigInt(delta(current, previous))).toString();
    if (usage) {
      await require('./usageEventMigrationService').initializeUsageEvents(usage);
      usage.inputBytes = add(row.uploadBytes, previousUpload, usage.inputBytes);
      usage.outputBytes = add(row.downloadBytes, previousDownload, usage.outputBytes);
      usage.customerId = assignment?.customerId || null; usage.assignmentId = assignment?._id || null;
      usage.counterResetDetected = usage.counterResetDetected || BigInt(row.uploadBytes) < BigInt(previousUpload) || BigInt(row.downloadBytes) < BigInt(previousDownload);
      usage.lastEventAt = row.occurredAt; await usage.save();
    } else {
      await UsageCounter.create({ ...usageFilter, eventsInitialized: true, customerId: assignment?.customerId || null, assignmentId: assignment?._id || null, serviceType: assignment?.accessType || 'pppoe', source: 'radius', lastEventAt: row.occurredAt, inputBytes: delta(row.uploadBytes, previousUpload), outputBytes: delta(row.downloadBytes, previousDownload), counterResetDetected: BigInt(row.uploadBytes) < BigInt(previousUpload) || BigInt(row.downloadBytes) < BigInt(previousDownload) });
    }
    const uploadDelta = delta(row.uploadBytes, previousUpload), downloadDelta = delta(row.downloadBytes, previousDownload);
    // First interim/stop counters cover the full session start-to-observation
    // interval; an old session is never retroactively placed wholly in today.
    // Include confirmed zero-delta intervals so reports can distinguish idle
    // traffic from missing accounting. Existing legacy events remain untouched.
    const intervalStartedAt = previousTime || new Date(row.occurredAt.getTime() - row.sessionSeconds * 1000);
    if (uploadDelta !== '0' || downloadDelta !== '0' || (previousTime && row.occurredAt > previousTime)) {
      await UsageEvent.create({ tenantId, routerId: row.routerId, assignmentId: assignment?._id || null,
        customerId: assignment?.customerId || null, sessionKey: row.sessionKey, source: 'radius',
        username:row.username, accessType, intervalStartedAt, occurredAt:row.occurredAt,
        uploadBytes: uploadDelta, downloadBytes: downloadDelta });
    }
    return { id: String(session._id), status: session.status };
  });
  try { return await apply(); } catch (error) { if (error.code === 11000) return apply(); throw error; }
}
async function listSessions(tenantId, routerId, now = new Date()) {
  if (!await Router.exists({ _id: routerId, tenant: tenantId })) throw fail(404, 'Router not found.');
  const rows = await Session.find({ tenantId, routerId }).sort({ lastEventAt: -1 }).limit(100).select('-sourceKeyId -__v').lean();
  return rows.map(row => ({ ...row, status: row.status === 'active' && now - row.lastEventAt > 15 * 60000 ? 'stale' : row.status }));
}
module.exports = { normalizeAccounting, ingestAccounting, listSessions };
