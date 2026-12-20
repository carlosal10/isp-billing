'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

if (!process.env.DATA_ENCRYPTION_KEY) {
  process.env.DATA_ENCRYPTION_KEY = 'd'.repeat(64);
}

const Tenant = require('../models/Tenant');
const Customer = require('../models/customers');
const Plan = require('../models/plan');
const Invoice = require('../models/Invoice');
const {
  isValidKraPin,
  computeVatBreakdown,
  submitInvoiceToEtims,
  generateVatReturnSummary,
} = require('../services/kraTaxService');

let mongoServer;
let tenant;
let invoice;

test.before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  tenant = await Tenant.create({
    name: 'NairobiFiber Ltd',
    subdomain: 'nairobifiber',
    taxProfile: {
      kraPin: 'P051234567X',
      vatEnabled: true,
      vatRatePercent: 16,
      pricingMode: 'inclusive',
      etimsEnabled: true,
      etimsMode: 'sandbox',
      etimsBranchId: '00',
      etimsApiKey: 'super-secret-etims-key',
    },
  });
  const plan = await Plan.create({
    tenantId: tenant._id,
    name: '50Mbps Biz',
    description: '50M business fiber',
    price: 11600,
    duration: '30 days',
    speed: 50,
    rateLimit: '50M/50M',
  });
  const customer = await Customer.create({
    tenantId: tenant._id,
    name: 'Acme Kenya Ltd',
    kraPin: 'P059876543Z',
    accountNumber: 'NF-200',
    connectionType: 'static',
    plan: plan._id,
  });
  invoice = await Invoice.create({
    tenantId: tenant._id,
    customer: customer._id,
    plan: plan._id,
    invoiceNumber: 'INV-NF-0001',
    dueDate: new Date(Date.now() + 7 * 86400 * 1000),
    subtotal: 11600,
    taxTotal: 0,
    total: 11600,
    balanceDue: 11600,
    status: 'issued',
    lineItems: [{ description: '50Mbps Biz Fiber', quantity: 1, unitPrice: 11600, amount: 11600 }],
  });
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

test('isValidKraPin validates Kenyan KRA PINs and computeVatBreakdown handles inclusive and exclusive 16% VAT', () => {
  assert.equal(isValidKraPin('P051234567X'), true);
  assert.equal(isValidKraPin('A001234567B'), true);
  assert.equal(isValidKraPin('INVALID'), false);

  const inc = computeVatBreakdown({ amount: 11600, vatEnabled: true, vatRatePercent: 16, pricingMode: 'inclusive' });
  assert.equal(inc.taxableAmount, 10000);
  assert.equal(inc.vatAmount, 1600);
  assert.equal(inc.grossTotal, 11600);

  const exc = computeVatBreakdown({ amount: 10000, vatEnabled: true, vatRatePercent: 16, pricingMode: 'exclusive' });
  assert.equal(exc.taxableAmount, 10000);
  assert.equal(exc.vatAmount, 1600);
  assert.equal(exc.grossTotal, 11600);
});

test('submitInvoiceToEtims signs invoice, encrypts API key at rest, and feeds VAT3 return summary', async () => {
  const rawTenant = await Tenant.findById(tenant._id).select('+taxProfile.etimsApiKey').lean();
  assert.ok(rawTenant.taxProfile.etimsApiKey.startsWith('enc:v1:'));

  const result = await submitInvoiceToEtims({
    tenantId: tenant._id,
    invoiceId: invoice._id,
  });

  assert.equal(result.etims.status, 'submitted');
  assert.ok(result.etims.cuInvoiceNumber.startsWith('SBX-00-'));
  assert.ok(result.etims.qrUrl.includes('etims-sbx.kra.go.ke'));
  assert.equal(result.taxBreakdown.taxableAmount, 10000);
  assert.equal(result.taxBreakdown.supplierKraPin, 'P051234567X');
  assert.equal(result.taxBreakdown.customerKraPin, 'P059876543Z');

  const summary = await generateVatReturnSummary({ tenantId: tenant._id });
  assert.equal(summary.invoiceCount, 1);
  assert.equal(summary.etimsSubmittedCount, 1);
  assert.equal(summary.taxableSales, 10000);
  assert.equal(summary.outputVat, 1600);
  assert.equal(summary.grossSales, 11600);
});
