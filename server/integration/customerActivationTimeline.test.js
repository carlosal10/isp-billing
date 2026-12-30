'use strict';
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { configureTestEnvironment, createTestDatabase } = require('../testing/environment');
configureTestEnvironment();
const mongoose = require('mongoose');
const express = require('express');
const Customer = require('../models/customers');
const Plan = require('../models/plan');
const Invoice = require('../models/Invoice');
const Allocation = require('../models/InvoiceAllocation');
const Payment = require('../models/Payment');
const Assignment = require('../models/NetworkAssignment');
const Operation = require('../models/NetworkOperation');
const Access = require('../models/AccessOutbox');
const oid = () => new mongoose.Types.ObjectId();
const tenant = oid(), foreign = oid(), customer = oid(), unpaid = oid(), anonymized = oid();
const plan = oid(), invoice = oid(), unpaidInvoice = oid(), payment = oid(), foreignPayment = oid();
const past = new Date(Date.now() - 60000), future = new Date(Date.now() + 86400000);
let db, server, url;
before(async () => {
  db = await createTestDatabase(); await mongoose.connect(process.env.MONGO_URI);
  for (const model of Object.values(mongoose.models)) await model.init();
  const app = express();
  app.use((req, _res, next) => {
    req.tenantId = String(req.headers['x-test-tenant'] || tenant);
    req.user = { sub: String(oid()) };
    req.membership = { role: req.headers['x-test-role'] || 'owner' };
    next();
  });
  app.use('/customers', require('../routes/Customer'));
  server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  url = 'http://127.0.0.1:' + server.address().port + '/customers/';
  // Raw fixtures simulate older and inconsistent records while preserving unique indexes.
  await Customer.collection.insertMany([
    { _id: customer, tenantId: tenant, accountNumber: 'customer', status: 'inactive' },
    { _id: unpaid, tenantId: tenant, accountNumber: 'unpaid', status: 'active', expiryDate: future },
    { _id: anonymized, tenantId: tenant, accountNumber: 'anonymous', status: 'anonymized', privacyProfile: { isAnonymized: true } },
  ]);
  await Plan.collection.insertOne({ _id: plan, tenantId: tenant, name: 'Synthetic plan', duration: '30' });
  const settledInvoice = { plan, status: 'paid', total: 1000, balanceDue: 0, amountPaid: 1000, currency: 'KES', servicePeriodEnd: future, updatedAt: past };
  await Invoice.collection.insertMany([
    { ...settledInvoice, _id: invoice, tenantId: tenant, customer, invoiceNumber: 'synthetic-1' },
    { ...settledInvoice, _id: unpaidInvoice, tenantId: tenant, customer: unpaid, invoiceNumber: 'synthetic-2' },
    { ...settledInvoice, tenantId: foreign, customer, invoiceNumber: 'foreign-invoice' },
  ]);
  await Payment.collection.insertMany([
    { _id: payment, tenantId: tenant, customer, invoice, status: 'Success', isFinanciallyApplied: true, currency: 'KES', validatedAt: past, expiryDate: future },
    { _id: foreignPayment, tenantId: foreign, customer: unpaid, invoice: unpaidInvoice, status: 'Success', isFinanciallyApplied: true, currency: 'KES', validatedAt: past },
  ]);
  const allocated = { sourceType: 'payment', status: 'applied', amount: 1000, currency: 'KES', appliedAt: past };
  await Allocation.collection.insertMany([
    { ...allocated, tenantId: tenant, customer, invoice, payment },
    { ...allocated, tenantId: foreign, customer: unpaid, invoice: unpaidInvoice, payment: foreignPayment },
  ]);
  const a = oid();
  await Assignment.collection.insertMany([
    { _id: a, tenantId: tenant, customerId: customer, routerId: oid(), status: 'provisioning', accessType: 'pppoe', authenticationMode: 'radius',
      desiredState: 'present', observedState: 'suspended', lastSynchronizedAt: past, provisioningPassword: 'SYNTHETIC_SECRET' },
    { tenantId: foreign, customerId: customer, routerId: oid(), status: 'active', accessType: 'pppoe', desiredState: 'present', observedState: 'present', lastSynchronizedAt: past },
  ]);
  const queue = { customerId: customer, assignmentId: a, operationType: 'assignment.reconcile', status: 'pending', updatedAt: past, desiredState: { password: 'SYNTHETIC_SECRET' } };
  await Operation.collection.insertMany([
    ...Array.from({ length: 11 }, (_, i) => ({ ...queue, tenantId: tenant, idempotencyKey: String(i) })),
    { ...queue, tenantId: foreign, idempotencyKey: 'foreign', status: 'failed' },
  ]);
  await Access.collection.insertOne({ tenantId: tenant, customerId: customer, status: 'pending', updatedAt: past, lastError: 'SYNTHETIC_SECRET' });
}, { timeout: 180000 });
after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect(); if (db) await db.stop();
});
async function request(id, headers = {}) {
  const response = await fetch(url + id + '/activation-timeline', { headers });
  return { status: response.status, body: await response.json() };
}
test('real tenant/customer queries exclude foreign rows and retain canonical settlement evidence', async () => {
  const { status, body } = await request(customer);
  assert.equal(status, 200);
  assert.equal(body.billing.settlement, 'current');
  assert.equal(body.billing.billingMismatch, true);
  assert.equal(body.recentInvoices.length, 1);
  assert.equal(body.currentAssignments.length, 1);
  assert.equal(body.currentAssignments[0].confirmation, 'differs-from-request');
  assert.equal(body.recentOperations.length, 10);
  assert.equal(body.limits.moreOperations, true);
  assert.ok(body.recentOperations.every(row => row.status === 'pending'));
  assert.equal(body.accessSync.status, 'pending');
  assert.ok(!JSON.stringify(body).includes('SYNTHETIC_SECRET'));
  assert.equal((await request(customer, { 'x-test-tenant': String(foreign) })).status, 404);
  assert.equal((await request(customer, { 'x-test-role': 'operator' })).status, 403);
});
test('foreign settlement allocations cannot activate a local customer; anonymized history hidden', async () => {
  const { status, body } = await request(unpaid);
  assert.equal(status, 200);
  assert.equal(body.billing.settlement, 'none-recorded');
  assert.equal(body.billing.billingMismatch, true);
  assert.equal(body.currentAssignments.length, 0);
  assert.equal((await request(anonymized)).status, 404);
});
