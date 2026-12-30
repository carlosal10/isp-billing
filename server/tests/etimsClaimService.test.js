'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Tenant = require('../models/Tenant');
const Customer = require('../models/customers');
const Invoice = require('../models/Invoice');
const { submitInvoiceToEtims } = require('../services/kraTaxService');

const ids = { tenantId: '000000000000000000000001', invoiceId: '000000000000000000000002' };
const query = result => ({select() { return this; }, async lean() { return result; }});
function fixtures(t, { mode = 'oscu', rejectClaim = false, failAck = false, failRecovery = false } = {}) {
  const row = {
    _id: ids.invoiceId, tenantId: ids.tenantId, customer: '000000000000000000000003',
    invoiceNumber: 'TEST-001', issueDate: new Date('2026-01-01'), updatedAt: new Date('2026-01-02'),
    currency: 'KES', status: 'issued', subtotal: 10000, taxTotal: 1600, total: 11600,
    discountTotal: 0, balanceDue: 11600,
    taxBreakdown: { taxableAmount: 10000, vatRatePercent: 16, pricingMode: 'inclusive',
      supplierKraPin: 'P051234567X', customerKraPin: '' },
    lineItems: [{ description: 'Fixture service', amount: 11600, quantity: 1, unitPrice: 11600 }],
    etims: { status: 'not_submitted', cuInvoiceNumber: '' },
  };
  const tp = { etimsEnabled: true, etimsMode: mode,
    kraPin: 'P051234567X', etimsEndpoint: 'https://fixture.example.test/submit' };
  t.mock.method(Tenant, 'findById', id => { assert.equal(id, ids.tenantId); return query({ taxProfile: tp }); });
  t.mock.method(Customer, 'findOne', filter => { assert.deepEqual(filter, {_id: row.customer, tenantId: row.tenantId}); return query({name: 'Fixture'}); });
  t.mock.method(Invoice, 'findOne', filter => { assert.deepEqual(filter, {_id: ids.invoiceId, tenantId: ids.tenantId}); return query(structuredClone(row)); });
  const writes = [];
  t.mock.method(Invoice, 'updateOne', async (filter, update, options) => {
    writes.push({ filter, update, options });
    assert.equal(filter._id, row._id);
    assert.equal(filter.tenantId, row.tenantId);
    assert.deepEqual(options.writeConcern, {w: 'majority', j: true});
    const set = update.$set;
    assert.ok(Object.keys(set).every(key => key === 'updatedAt' || key === 'etims' || key.startsWith('etims.')));
    if (set.etims?.status === 'submitting') {
      assert.ok(filter.$expr.$and.some(eq => eq.$eq[0] === '$lineItems'));
      assert.ok(filter.$or);
      if (rejectClaim) return { matchedCount: 0 };
      row.etims = set.etims;
      row.updatedAt = set.updatedAt;
    } else if (set.etims?.status === 'submitted') {
      assert.equal(filter['etims.claimId'], row.etims.claimId);
      if (failAck) return { matchedCount: 0 };
      row.etims = set.etims;
    } else if (set['etims.status'] === 'reconciliation_required') {
      assert.equal(filter['etims.claimId'], row.etims.claimId);
      if (failRecovery) throw Error('synthetic persistence failure');
      for (const [key, value] of Object.entries(set)) row.etims[key.slice(6)] = value;
    } else row.etims = set.etims;
    return { matchedCount: 1 };
  });
  return {row, tp, writes};
}
const success = { resultCd: '000', data: { rcptNo: 123, rcptSign: 'fixture-signature' } };

test('service makes durable claim before fixture adapter and persists acknowledgement metadata only', async t => {
  const {row, writes} = fixtures(t);
  const result = await submitInvoiceToEtims({...ids, httpPost: async (_url, {headers, body, signal}) => {
    assert.equal(row.etims.status, 'submitting');
    assert.equal(writes.length, 1);
    assert.equal(headers['Idempotency-Key'], row.etims.idempotencyKey);
    assert.match(row.etims.payloadDigest, /^[a-f0-9]{64}$/);
    assert.equal(body.totAmt, 11600);
    assert.equal(signal.aborted, false);
    return success;
  }});
  assert.equal(result.etims.status, 'submitted');
  assert.equal(row.etims.cuInvoiceNumber, '123');
  assert.equal(row.etims.qrUrl, '');
  assert.equal(row.total, 11600);
  assert.equal(writes.length, 2);
  await assert.rejects(submitInvoiceToEtims({...ids, httpPost: async () => assert.fail('replay')}), {statusCode:409});
});

test('lost CAS and absent certified transport make no provider call', async t => {
  const {writes} = fixtures(t, {rejectClaim: true});
  await assert.rejects(submitInvoiceToEtims(ids), {statusCode:503});
  assert.equal(writes.length, 0);
  await assert.rejects(submitInvoiceToEtims({...ids, httpPost: async () => assert.fail('lost claim')}), {statusCode:409});
  assert.equal(writes.length, 1);
});

test('uncertain transport never exposes raw error, retains claim and blocks sandbox retry', async t => {
  const {row, tp} = fixtures(t);
  await assert.rejects(submitInvoiceToEtims({...ids, httpPost: async () => { throw Error('fixture confidential details'); }}), err => {
    assert.equal(err.statusCode, 502);
    assert.doesNotMatch(err.message, /confidential/);
    return true;
  });
  assert.equal(row.etims.status, 'reconciliation_required');
  tp.etimsMode = 'sandbox';
  await assert.rejects(submitInvoiceToEtims(ids), {statusCode:409});
});

test('acknowledged but concurrently changed invoice remains pending manual reconciliation', async t => {
  const {row} = fixtures(t, {failAck:true});
  await assert.rejects(submitInvoiceToEtims({...ids, httpPost: async () => success}), {statusCode:502});
  assert.equal(row.etims.status, 'reconciliation_required');
  assert.equal(row.etims.cuInvoiceNumber, '123');
  assert.ok(row.etims.acknowledgedAt);
});

test('failed reconciliation persistence leaves a durable non-retryable claim', async t => {
  const {row} = fixtures(t, {failAck:true,failRecovery:true});
  await assert.rejects(submitInvoiceToEtims({...ids, httpPost: async () => success}), {statusCode:502});
  assert.equal(row.etims.status, 'submitting');
  await assert.rejects(submitInvoiceToEtims({...ids, httpPost: async () => assert.fail('replay')}), {statusCode:409});
});

test('sandbox simulation never invokes adapter or changes ledger', async t => {
  const {row,writes} = fixtures(t, {mode:'sandbox'});
  const result = await submitInvoiceToEtims({...ids, httpPost: async () => assert.fail('simulation called provider')});
  assert.equal(result.simulated, true);
  assert.equal(row.etims.status, 'simulated');
  assert.match(row.etims.cuInvoiceNumber, /^SBX-/);
  assert.equal(row.etims.receiptSignature, '');
  assert.equal(row.balanceDue, 11600);
  assert.equal(writes.length, 1);
});
