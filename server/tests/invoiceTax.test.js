'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Invoice = require('../models/Invoice');

function invoice(overrides = {}) {
  return new Invoice({
    tenantId: new mongoose.Types.ObjectId(), customer: new mongoose.Types.ObjectId(),
    plan: new mongoose.Types.ObjectId(), dueDate: new Date(),
    lineItems: [{ description: 'Service', quantity: 1, unitPrice: 100 }],
    taxTotal: 16, ...overrides,
  });
}

test('explicit tax is added by default and remains stable on repeated validation', async () => {
  const row = invoice({ discountTotal: 10, amountPaid: 50 });
  for (let attempt = 0; attempt < 2; attempt++) {
    await row.validate();
    assert.equal(row.subtotal, 100);
    assert.equal(row.total, 106);
    assert.equal(row.balanceDue, 56);
  }
});

test('explicit inclusive pricing retains gross line price and extracts tax once', async () => {
  const row = invoice({
    lineItems: [{ description: 'Gross service', quantity: 1, unitPrice: 116 }],
    taxBreakdown: { pricingMode: 'inclusive' }, amountPaid: 116,
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    await row.validate();
    assert.equal(row.subtotal, 100);
    assert.equal(row.total, 116);
    assert.equal(row.balanceDue, 0);
  }
});

test('untaxed invoices retain their line total', async () => {
  const row = invoice({ taxTotal: 0 });
  await row.validate();
  assert.equal(row.total, 100);
  assert.equal(row.balanceDue, 100);
});
