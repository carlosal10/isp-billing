'use strict';

const Customer = require('../models/customers');
const Invoice = require('../models/Invoice');
const Assignment = require('../models/NetworkAssignment');
const Operation = require('../models/NetworkOperation');
const AccessOutbox = require('../models/AccessOutbox');
const { settledInvoiceEntitlements } = require('./settledInvoiceEntitlementService');

const RECENT_LIMIT = 10;
const READ_BUDGET_MS = 5000;
const validId = value => typeof value === 'string' && /^[0-9a-f]{24}$/i.test(value);
const failure = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const dates = value => value instanceof Date && Number.isFinite(+value) ? value.toISOString() : null;
const known = (value, choices) => choices.includes(value) ? value : 'unknown';
const money = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const opTypes = ['assignment.provision', 'assignment.reconcile', 'assignment.release', 'fup.apply', 'fup.restore'];

async function readCustomerActivationTimeline({ tenantId, customerId, now = new Date() }) {
  if (!validId(tenantId) || !validId(customerId)) throw failure(400, 'Invalid customer or workspace id');
  const customer = await Customer.findOne({ _id: customerId, tenantId })
    .select('_id status expiryDate networkWorkflowVersion privacyProfile.isAnonymized').maxTimeMS(READ_BUDGET_MS).lean();
  // Never reconstruct a privacy-anonymized identity from its historical assignments.
  if (!customer || customer.status === 'anonymized' || customer.privacyProfile?.isAnonymized === true) {
    throw failure(404, 'Customer not found');
  }

  const scope = { tenantId, customerId };
  const [entitlements, invoices, assignments, operations, access] = await Promise.all([
    settledInvoiceEntitlements({ ...scope, queryMaxTimeMS: READ_BUDGET_MS }),
    Invoice.find({ tenantId, customer: customerId })
      .select('_id status total amountPaid amountCredited balanceDue currency issueDate dueDate updatedAt servicePeriodEnd')
      .sort({ updatedAt: -1, _id: -1 }).limit(RECENT_LIMIT + 1).maxTimeMS(READ_BUDGET_MS).lean(),
    Assignment.find({ ...scope, status: { $ne: 'released' } })
      .select('_id accessType authenticationMode status manualState billingState desiredState observedState fup.desired createdAt lastSynchronizedAt updatedAt')
      .sort({ createdAt: -1, _id: -1 }).limit(RECENT_LIMIT + 1).maxTimeMS(READ_BUDGET_MS).lean(),
    Operation.find(scope)
      .select('_id assignmentId operationType status attempts createdAt updatedAt completedAt nextAttemptAt')
      .sort({ updatedAt: -1, _id: -1 }).limit(RECENT_LIMIT + 1).maxTimeMS(READ_BUDGET_MS).lean(),
    AccessOutbox.findOne(scope)
      .select('status attempts updatedAt completedAt nextAttemptAt').maxTimeMS(READ_BUDGET_MS).lean(),
  ]);

  const storedExpiry = dates(customer.expiryDate);
  const verifiedExpiry = dates(entitlements[0]?.expiryDate);
  const storedStatus = known(customer.status, ['active', 'inactive', 'archived']);
  const storedAccessAllowed = storedStatus === 'active' && !!storedExpiry && +customer.expiryDate > +now;
  const settlement = verifiedExpiry ? (+entitlements[0].expiryDate > +now ? 'current' : 'expired') : 'none-recorded';
  const billing = {
    storedStatus,
    storedExpiry,
    storedAccessAllowed,
    settlement,
    verifiedEntitlementThrough: verifiedExpiry,
    settlementInvoiceId: verifiedExpiry ? String(entitlements[0].invoiceId) : null,
    // The read-only calculation uses the same verified settlement rule as billing recomputation.
    // Archived customers intentionally retain their financial history without access.
    billingMismatch: storedStatus !== 'archived' && storedAccessAllowed !== (settlement === 'current'),
  };

  const work = row => ({
    status: known(row.status, ['pending', 'processing', 'complete', 'failed', 'dead-letter']),
    attempts: Number.isInteger(row.attempts) && row.attempts >= 0 ? row.attempts : null,
    updatedAt: dates(row.updatedAt),
    completedAt: row.status === 'complete' ? dates(row.completedAt) : null,
    nextAttemptAt: ['pending', 'processing'].includes(row.status) ? dates(row.nextAttemptAt) : null,
  });
  const recentInvoices = invoices.slice(0, RECENT_LIMIT).map(row => ({
    id: String(row._id),
    status: known(row.status, ['draft', 'issued', 'partially_paid', 'paid', 'overdue', 'voided']),
    total: money(row.total), amountPaid: money(row.amountPaid), amountCredited: money(row.amountCredited), balanceDue: money(row.balanceDue),
    currency: /^[A-Z]{3}$/.test(row.currency || '') ? row.currency : null,
    issueDate: dates(row.issueDate), dueDate: dates(row.dueDate), updatedAt: dates(row.updatedAt), servicePeriodEnd: dates(row.servicePeriodEnd),
  }));
  const currentAssignments = assignments.slice(0, RECENT_LIMIT).map(row => {
    const observationTime = dates(row.lastSynchronizedAt);
    const hasConfirmation = !!observationTime && +row.lastSynchronizedAt <= +now &&
      ['present', 'absent', 'suspended'].includes(row.observedState);
    const requested = known(row.desiredState, ['present', 'absent', 'suspended']);
    return {
      id: String(row._id),
      accessType: known(row.accessType, ['pppoe', 'static', 'hotspot']),
      authenticationMode: known(row.authenticationMode, ['local', 'radius']),
      status: known(row.status, ['draft', 'provisioning', 'active', 'suspended', 'error']),
      manualState: known(row.manualState, ['present', 'suspended']),
      billingState: known(row.billingState, ['allowed', 'blocked']),
      fupState: known(row.fup?.desired, ['normal', 'throttled', 'blocked']),
      requested,
      lastRecordedObservation: known(row.observedState, ['present', 'absent', 'suspended', 'unknown', 'error']),
      confirmed: hasConfirmation ? row.observedState : 'unknown',
      confirmedAt: hasConfirmation ? observationTime : null,
      // A record may be old; this is provisioning evidence, not live internet connectivity.
      confirmation: !hasConfirmation || requested === 'unknown' ? 'unverified' : requested === row.observedState ? 'matches-request' : 'differs-from-request',
      createdAt: dates(row.createdAt), updatedAt: dates(row.updatedAt),
    };
  });
  return {
    customerId: String(customer._id),
    generatedAt: now.toISOString(),
    billing,
    recentInvoices,
    currentAssignments,
    recentOperations: operations.slice(0, RECENT_LIMIT).map(row => ({
      id: String(row._id), assignmentId: row.assignmentId ? String(row.assignmentId) : null,
      kind: known(row.operationType, opTypes), createdAt: dates(row.createdAt), ...work(row),
    })),
    accessSync: access ? work(access) : null,
    limits: {
      recent: RECENT_LIMIT,
      moreInvoices: invoices.length > RECENT_LIMIT,
      moreAssignments: assignments.length > RECENT_LIMIT,
      moreOperations: operations.length > RECENT_LIMIT,
    },
  };
}

module.exports = { readCustomerActivationTimeline };
