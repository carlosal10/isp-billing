'use strict';
const policy = require('./linkedPppControlPolicy');
const A = require('../models/NetworkAssignment');
const O = require('../models/NetworkOperation');
const Customer = require('../models/customers');
const Outbox = require('../models/AccessOutbox');
const { synchronizeBilling, isBillable } = require('./subscriberAccessService');
const { processNetworkOperations } = require('./networkOperationService');
const manager = require('../utils/mikrotikConnectionManager');
function scopeQuery(scope) {
  return { tenantId: scope.tenantId, routerId: scope.routerId, accessType: 'pppoe', authenticationMode: 'local', provisioningMode: 'link',
    desiredState: { $ne: 'absent' }, status: { $ne: 'released' },
    $or: [{ 'metadata.linkedPppControl': true }, { _id: { $in: scope.existingAssignmentIds } }] };
}
async function syncPaymentIntent(customer) {
  if (!customer || customer.status === 'archived') return;
  for (const scope of policy.scopes().filter(s => s.tenantId === String(customer.tenantId))) {
    const rows = await A.find({ ...scopeQuery(scope), customerId: customer._id });
    for (const a of rows) if (policy.approved(a)) await synchronizeBilling(customer, true, a._id);
  }
}
async function reconcile(a, { process = processNetworkOperations, send = (...args) => manager.sendCommand(...args) } = {}) {
  if (!policy.approved(a)) return null;
  const customer = await Customer.findOne({ _id: a.customerId, tenantId: a.tenantId });
  if (!customer || customer.status === 'archived') return null;
  const outbox = await Outbox.findOne({ tenantId: a.tenantId, customerId: a.customerId, status: 'pending' }).lean();
  if (a.billingState !== (isBillable(customer) ? 'allowed' : 'blocked')) await synchronizeBilling(customer, true, a._id);
  const linkedScope = { tenantId: String(a.tenantId), routerId: String(a.routerId), assignmentId: String(a._id) };
  await process({ linkedScope, limit: 2, send: (path, words, options) => send(path, words, { ...options, linkedPppCapability: policy.CAPABILITY }) });
  const current = await A.findOne({ _id: a._id, tenantId: a.tenantId, routerId: a.routerId });
  // Clear only this customer's exact generation, and only after RouterOS confirmation.
  if (outbox && current && current.lastSynchronizedAt && current.desiredState === current.observedState &&
      ['present', 'suspended'].includes(current.observedState) &&
      current.status === (current.observedState === 'present' ? 'active' : 'suspended') &&
      !await A.exists({ tenantId: a.tenantId, customerId: a.customerId, _id: { $ne: a._id }, status: { $ne: 'released' } }) &&
      !await O.exists({ ...linkedScope, operationType: { $in: ['assignment.provision', 'assignment.reconcile'] }, status: { $in: ['pending', 'processing'] } })) {
    await Outbox.updateOne({ _id: outbox._id, tenantId: a.tenantId, generation: outbox.generation, status: 'pending' },
      { $set: { status: 'complete', completedAt: new Date(), lastError: null } });
  }
  return current;
}
let timer = null, running = false, stopping = true;
const cursors = new Map();
async function tick() {
  if (running || stopping) return;
  running = true;
  try {
    for (const scope of policy.scopes()) {
      if (stopping) break;
      const k = scope.tenantId + ':' + scope.routerId, cursor = cursors.get(k);
      const rows = await A.find({ ...scopeQuery(scope), ...(cursor ? { $and: [{ _id: { $gt: cursor } }] } : {}) }).sort({ _id: 1 }).limit(20);
      cursors.set(k, rows.length === 20 ? rows.at(-1)._id : null);
      for (const a of rows) {
        if (stopping) break;
        try { await reconcile(a); } catch { console.warn('[linked-ppp-control] Reconciliation remains pending'); }
      }
    }
  } finally { running = false; }
}
function start() {
  if (timer || !policy.scopes().length) return;
  stopping = false;
  const run = () => { void tick().catch(() => console.warn('[linked-ppp-control] Worker unavailable')); };
  timer = setInterval(run, 5000); timer.unref(); run();
}
function stop() { stopping = true; if (timer) clearInterval(timer); timer = null; cursors.clear(); }
module.exports = { scopeQuery, syncPaymentIntent, reconcile, start, stop };
