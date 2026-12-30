'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildEtimsInvoicePayload } = require('../services/kraTaxService');
const tenant = { taxProfile: {
  kraPin: 'P051234567X', etimsBranchId: '00', vatRatePercent: 20,
  pricingMode: 'exclusive', vatEnabled: false,
} };
const customer = { name: 'Fixture', kraPin: 'P000000000A' };
function issued(mode = 'inclusive') {
  const amount = mode === 'inclusive' ? 11600 : 10000;
  return {
    status: 'issued', currency: 'KES', invoiceNumber: 'FIXTURE-001',
    issueDate: new Date('2026-01-01T00:00:00.000Z'), subtotal: 10000,
    discountTotal: 0, taxTotal: 1600, total: 11600,
    taxBreakdown: { taxableAmount: 10000, vatRatePercent: 16, pricingMode: mode,
      supplierKraPin: 'P051234567X', customerKraPin: 'P059876543Z' },
    lineItems: [{ description: 'Internet Service', amount, quantity: 1, unitPrice: amount }],
  };
}
test('inclusive/exclusive issued payloads use the stored tax snapshot despite profile changes', () => {
  for (const mode of ['inclusive', 'exclusive']) {
    const invoice = issued(mode);
    const before = structuredClone(invoice);
    const result = buildEtimsInvoicePayload({ tenant, customer, invoice });
    assert.equal(result.custTin, 'P059876543Z');
    assert.equal(result.totAmt, 11600);
    assert.equal(result.totTaxAmt, 1600);
    assert.equal(result.totTaxblAmt, 10000);
    assert.equal(result.itemList[0].totAmt, 11600);
    assert.equal(result.itemList[0].taxAmt, 1600);
    assert.deepEqual(invoice, before);
  }
});
test('invalid issued snapshot rejects unsupported variations instead of reconstructing financial data', () => {
  const mutations = [
    inv => { inv.status = 'draft'; },
    inv => { inv.status = 'voided'; },
    inv => { inv.currency = 'USD'; },
    inv => { inv.discountTotal = 100; },
    inv => { inv.taxBreakdown.supplierKraPin = ''; },
    inv => { inv.taxBreakdown.vatRatePercent = 0; },
    inv => { inv.taxBreakdown.taxableAmount = 500; },
    inv => { inv.taxTotal = 99; },
    inv => { inv.lineItems[0].quantity = 2; },
    inv => { inv.lineItems[0].amount = -100; },
    inv => { inv.lineItems = []; },
  ];
  for (const mutate of mutations) {
    const invoice = issued();
    mutate(invoice);
    assert.throws(() => buildEtimsInvoicePayload({ tenant, customer, invoice }), { statusCode: 409 });
  }
});
test('rounding disagreement between lines and invoice tax fails closed', () => {
  const invoice = issued('exclusive');
  invoice.subtotal = 0.06;
  invoice.total = 0.07;
  invoice.taxTotal = 0.01;
  invoice.taxBreakdown.taxableAmount = 0.06;
  invoice.lineItems = Array.from({length: 2}, () =>
    ({ description: 'Small line', amount: 0.03, quantity: 1, unitPrice: 0.03 }));
  assert.throws(() => buildEtimsInvoicePayload({ tenant, customer, invoice }), { statusCode: 409 });
});
