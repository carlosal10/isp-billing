'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { configureTestEnvironment } = require('../testing/environment');
configureTestEnvironment();
const Customer = require('../models/customers');
const Invoice = require('../models/Invoice');
const Allocation = require('../models/InvoiceAllocation');
const Payment = require('../models/Payment');
const CreditNote = require('../models/CreditNote');
const Assignment = require('../models/NetworkAssignment');
const Operation = require('../models/NetworkOperation');
const Access = require('../models/AccessOutbox');
const { readCustomerActivationTimeline } = require('../services/customerActivationTimeline');
const tenant = '507f1f77bcf86cd799439011', customer = '507f1f77bcf86cd799439012', other = '507f1f77bcf86cd799439013';
const invId = '507f1f77bcf86cd799439014', payId = '507f1f77bcf86cd799439015', assignmentId = '507f1f77bcf86cd799439016';
const date = offset => new Date(Date.now() + offset * 60000);
function query(data, inspect = {}) {
  return {
    select(value) { inspect.select?.(value); return this; },
    populate(spec) { assert.equal(spec.options.maxTimeMS, 5000); return this; },
    maxTimeMS(n) { assert.equal(n, 5000); return this; },
    sort(value) { inspect.sort?.(value); return this; },
    limit(n) { inspect.limit?.(n); return this; },
    lean: async () => data,
  };
}
function fixtures(t, options = {}) {
  const { anonymized = false, paid = true, notFound = false, settled = true } = options;
  const past = date(-60), future = date(1440), marker = 'DO-NOT-EXPOSE-SYNTHETIC-SECRET';
  const stored = { _id: customer, status: 'inactive', expiryDate: future, privacyProfile: { isAnonymized: anonymized }, password: marker };
  const inv = { _id: invId, status: paid ? 'paid' : 'partially_paid', total: 1000, balanceDue: paid ? 0 : 500,
    amountPaid: paid ? 1000 : 500, amountCredited: 0, currency: 'KES', updatedAt: past,
    servicePeriodEnd: future, plan: { tenantId: tenant, durationDays: 30 }, metadata: { secret: marker } };
  const limit = n => assert.equal(n, 11);
  t.mock.method(Customer, 'findOne', filter => {
    assert.equal(filter.tenantId, tenant);
    return query(notFound || filter._id !== customer ? null : stored, { select: fields => assert.ok(!fields.includes('pinHash')) });
  });
  t.mock.method(Invoice, 'find', filter => {
    assert.equal(filter.tenantId, tenant);
    assert.equal(filter.customer, customer);
    return filter.status === 'paid' ? query(paid ? [inv] : []) : query([inv], { limit, select: fields => assert.ok(!fields.includes('metadata')) });
  });
  for (const [Model, rows] of [
    [Allocation, settled ? [{ sourceType: 'payment', invoice: invId, payment: payId, amount: 1000, appliedAt: past, currency: 'KES' }] : []],
    [Payment, [{ _id: payId, invoice: invId, currency: 'KES', expiryDate: future }]],
    [CreditNote, []],
  ]) {
    t.mock.method(Model, 'find', filter => {
      assert.equal(filter.tenantId, tenant); assert.equal(filter.customer, customer);
      return query(rows);
    });
  }
  t.mock.method(Assignment, 'find', filter => {
    assert.deepEqual(filter, { tenantId: tenant, customerId: customer, status: { $ne: 'released' } });
    return query([
      { _id: assignmentId, accessType: 'pppoe', authenticationMode: 'radius', desiredState: 'present',
        manualState: 'present', billingState: 'allowed', observedState: 'suspended', lastSynchronizedAt: past, provisioningPassword: marker, radiusMigration: { backupName: marker, legacyCredential: { callerId: marker, approvedBy: marker, reviewDueAt: future } } },
      { _id: other, accessType: 'hotspot', desiredState: 'present', observedState: 'present', lastSynchronizedAt: null, username: marker },
    ], { limit, select: fields => assert.ok(!/provisioningPassword|radiusMigration|macAddress|username/.test(fields)) });
  });
  t.mock.method(Operation, 'find', filter => {
    assert.deepEqual(filter, { tenantId: tenant, customerId: customer });
    return query(Array.from({ length: 11 }, (_, i) => ({ _id: String(i), assignmentId, operationType: 'assignment.reconcile',
      status: 'pending', nextAttemptAt: future, completedAt: past, desiredState: { password: marker }, lastError: marker })),
    { limit, select: fields => assert.ok(!/lastError|desiredState|leaseToken/.test(fields)) });
  });
  t.mock.method(Access, 'findOne', filter => {
    assert.deepEqual(filter, { tenantId: tenant, customerId: customer });
    return query({ status: 'failed', attempts: 8, updatedAt: past, lastError: marker, completedAt: past });
  });
  return { marker };
}
test('activation timeline uses canonical verified settlement and separates requested from confirmed state via actual HTTP endpoint', async t => {
  const { marker } = fixtures(t);
  const app = express();
  app.use((req, _res, next) => {
    req.tenantId = tenant;
    req.user = { sub: 'synthetic' };
    req.membership = { role: req.headers['x-test-role'] || 'owner' };
    next();
  });
  app.use('/customers', require('../routes/Customer'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/customers/';
  try {
    const response = await fetch(endpoint + customer + '/activation-timeline?tenantId=' + other);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.equal(body.customerId, customer);
    assert.equal(body.billing.settlement, 'current');
    assert.equal(body.billing.storedStatus, 'inactive');
    assert.equal(body.billing.billingMismatch, true);
    assert.equal(body.currentAssignments[0].confirmed, 'suspended');
    assert.equal(body.currentAssignments[0].confirmation, 'differs-from-request');
    assert.equal(body.currentAssignments[1].confirmed, 'unknown');
    assert.equal(body.currentAssignments[1].confirmedAt, null);
    assert.equal(body.recentOperations.length, 10);
    assert.equal(body.limits.moreOperations, true);
    assert.equal(body.recentOperations[0].completedAt, null);
    assert.equal(body.accessSync.completedAt, null);
    assert.ok(!JSON.stringify(body).includes(marker));
    assert.equal((await fetch(endpoint + customer + '/activation-timeline', { headers: { 'x-test-role': 'operator' } })).status, 403);
    assert.equal((await fetch(endpoint + other + '/activation-timeline')).status, 404);
    assert.equal((await fetch(endpoint + 'name/activation-timeline')).status, 400);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
test('anonymized customer cannot yield historical assignments or invoices', async t => {
  fixtures(t, { anonymized: true });
  t.mock.method(Invoice, 'find', () => { throw new Error('Financial history must not be read'); });
  await assert.rejects(readCustomerActivationTimeline({ tenantId: tenant, customerId: customer }), { statusCode: 404 });
});
test('paid invoice flag without valid allocation does not grant verified settlement coverage', async t => {
  fixtures(t, { settled: false });
  const data = await readCustomerActivationTimeline({ tenantId: tenant, customerId: customer });
  assert.equal(data.recentInvoices[0].status, 'paid');
  assert.equal(data.billing.settlement, 'none-recorded');
  assert.equal(data.billing.verifiedEntitlementThrough, null);
});
test('partial invoice does not grant verified settlement coverage', async t => {
  fixtures(t, { paid: false });
  const data = await readCustomerActivationTimeline({ tenantId: tenant, customerId: customer });
  assert.equal(data.billing.settlement, 'none-recorded');
});
test('canonical billing mutation callers retain the original unbounded query contract', async t => {
  const { settledInvoiceEntitlements } = require('../services/settledInvoiceEntitlementService');
  t.mock.method(Invoice, 'find', filter => {
    assert.equal(filter.tenantId, tenant);
    return {
      populate(path, fields) {
        assert.equal(path, 'plan');
        assert.equal(fields, 'duration durationDays tenantId');
        return this;
      },
      maxTimeMS() { throw new Error('Diagnostic timeout must not alter billing mutation callers'); },
      lean: async () => [],
    };
  });
  assert.deepEqual(await settledInvoiceEntitlements({ tenantId: tenant, customerId: customer }), []);
});

test('diagnostic query budget exhaustion propagates failure rather than absent or unpaid evidence', async t => {
  fixtures(t);
  t.mock.method(Invoice, 'find', () => {
    const q = query([]);
    q.lean = async () => { throw Object.assign(new Error('Synthetic query timeout'), { code: 50 }); };
    return q;
  });
  await assert.rejects(readCustomerActivationTimeline({ tenantId: tenant, customerId: customer }), /Synthetic query timeout/);
});
