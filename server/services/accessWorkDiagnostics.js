'use strict';
const mongoose = require('mongoose');
const AccessOutbox = require('../models/AccessOutbox');
const NetworkOperation = require('../models/NetworkOperation');
const Customer = require('../models/customers');
const Assignment = require('../models/NetworkAssignment');

const READ_BUDGET_MS = 5000;
const OVERDUE_MS = 10 * 60 * 1000;
const PAGE_SIZE = 25;
const MAX_PAGE = 50;
const OPEN = ['pending', 'processing'];
const NETWORK_KINDS = ['assignment.provision', 'assignment.reconcile', 'assignment.release', 'fup.apply', 'fup.restore'];
const STATES = ['present', 'absent', 'suspended'];
const validId = v => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v);
const objectId = v => validId(String(v ?? '')) ? String(v) : null;
const validDate = v => v instanceof Date && Number.isFinite(+v);
const iso = v => validDate(v) ? v.toISOString() : null;
const known = (v, choices) => choices.includes(v) ? v : 'unknown';
const fail = message => Object.assign(new Error(message), { statusCode: 400 });

// Shared with the Operations Health counts. A future retry / valid lease is
// not overdue, and malformed timestamps are unverified rather than due.
function overdueWorkFilter(now) {
  return {
    status: { $in: OPEN },
    nextAttemptAt: { $lt: new Date(+now - OVERDUE_MS) },
    $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }],
  };
}
function leaseState(row, now) {
  if (row.leaseUntil == null) return 'none-recorded';
  if (!validDate(row.leaseUntil)) return 'unverified';
  return row.leaseUntil > now ? 'active' : 'expired';
}
function classification(row, now) {
  if (['failed', 'dead-letter'].includes(row.status)) return 'failed';
  if (row.leaseUntil != null && !validDate(row.leaseUntil)) return 'unverified-schedule';
  if (validDate(row.leaseUntil) && row.leaseUntil > now) return 'leased';
  if (!validDate(row.nextAttemptAt)) return 'unverified-schedule';
  if (row.nextAttemptAt > now) return 'retry-scheduled';
  if (+row.nextAttemptAt < +now - OVERDUE_MS) return 'overdue';
  return 'due';
}

async function readAccessWork({ tenantId, query = {}, now = new Date() }) {
  if (!mongoose.isObjectIdOrHexString(tenantId)) throw fail('Invalid workspace');
  const queue = query.queue === undefined ? 'access' : query.queue;
  const view = query.view === undefined ? 'overdue' : query.view;
  if (!['access', 'network'].includes(queue)) throw fail('Invalid queue');
  if (!['overdue', 'failed', 'open'].includes(view)) throw fail('Invalid work filter');
  if (query.limit !== undefined && (typeof query.limit !== 'string' || !/^[1-9]\d?$/.test(query.limit) || Number(query.limit) > MAX_PAGE)) throw fail('Limit must be between 1 and 50');
  if (query.cursor !== undefined && !validId(query.cursor)) throw fail('Invalid work cursor');
  const limit = query.limit === undefined ? PAGE_SIZE : Number(query.limit);
  const scope = { tenantId };
  const terminal = queue === 'access' ? ['failed'] : ['failed', 'dead-letter'];
  const filter = { ...scope, ...(view === 'overdue' ? overdueWorkFilter(now)
    : { status: { $in: view === 'failed' ? terminal : [...OPEN, ...terminal] } }),
    ...(query.cursor ? { _id: { $gt: new mongoose.Types.ObjectId(query.cursor) } } : {}) };
  const fields = '_id customerId status attempts createdAt updatedAt nextAttemptAt leaseUntil';
  const Model = queue === 'access' ? AccessOutbox : NetworkOperation;
  const rows = await Model.find(filter)
    .select(queue === 'access' ? fields : fields + ' assignmentId operationType routerId')
    .sort({ _id: 1 }).hint({ tenantId: 1, _id: 1 }).limit(limit + 1).maxTimeMS(READ_BUDGET_MS).lean();
  const page = rows.slice(0, limit);
  const customerIds = [...new Set(page.map(row => objectId(row.customerId)).filter(Boolean))];
  const assignmentIds = queue === 'network' ? [...new Set(page.map(row => objectId(row.assignmentId)).filter(Boolean))] : [];

  // Do not populate unscoped references. Only return a customer link when
  // its record exists in the exact same workspace and is not anonymized.
  const [customers, assignments] = await Promise.all([
    customerIds.length ? Customer.find({ ...scope, _id: { $in: customerIds }, status: { $ne: 'anonymized' }, 'privacyProfile.isAnonymized': { $ne: true } })
      .select('_id status').limit(limit).maxTimeMS(READ_BUDGET_MS).lean() : [],
    assignmentIds.length ? Assignment.find({ ...scope, _id: { $in: assignmentIds } })
      .select('_id customerId routerId authenticationMode desiredState observedState lastSynchronizedAt status')
      .limit(limit).maxTimeMS(READ_BUDGET_MS).lean() : [],
  ]);
  const customerMap = new Map(customers.map(row => [objectId(row._id), row]));
  const assignmentMap = new Map(assignments.map(row => [objectId(row._id), row]));
  return {
    queue, view, generatedAt: now.toISOString(), limit,
    nextCursor: rows.length > limit ? objectId(page.at(-1)._id) : null,
    items: page.map(row => {
      const id = objectId(row._id);
      const customer = customerMap.get(objectId(row.customerId));
      const assignment = assignmentMap.get(objectId(row.assignmentId));
      // A malformed or unrelated assignment/customer/router reference is
      // not proof of the subject. Do not return its ID or state.
      const linked = !!customer && !!assignment &&
        objectId(assignment.customerId) === objectId(customer._id) &&
        objectId(row.routerId) !== null && objectId(assignment.routerId) === objectId(row.routerId);
      const confirmed = linked && STATES.includes(assignment.observedState) &&
        validDate(assignment.lastSynchronizedAt) && assignment.lastSynchronizedAt <= now;
      return {
        id, kind: queue === 'access' ? 'access-sync' : known(row.operationType, NETWORK_KINDS),
        status: known(row.status, [...OPEN, ...terminal]),
        classification: classification(row, now),
        attempts: Number.isSafeInteger(row.attempts) && row.attempts >= 0 ? row.attempts : null,
        createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt),
        nextAttemptAt: iso(row.nextAttemptAt), leaseUntil: iso(row.leaseUntil), leaseState: leaseState(row, now),
        customer: customer ? { id: objectId(customer._id), status: known(customer.status, ['active', 'inactive', 'archived']) } : null,
        assignment: linked ? {
          id: objectId(assignment._id),
          authenticationMode: known(assignment.authenticationMode, ['local', 'radius']),
          requested: known(assignment.desiredState, STATES),
          confirmed: confirmed ? assignment.observedState : 'unknown',
          confirmedAt: confirmed ? iso(assignment.lastSynchronizedAt) : null,
        } : null,
      };
    }),
  };
}

module.exports = { overdueWorkFilter, readAccessWork };
