'use strict';
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { configureTestEnvironment, createTestDatabase } = require('../testing/environment');
configureTestEnvironment();
const mongoose = require('mongoose');
const Customer = require('../models/customers');
const Plan = require('../models/plan');
const Payment = require('../models/Payment');
const Invoice = require('../models/Invoice');
const Credit = require('../models/CreditNote');
const Ledger = require('../models/BillingLedgerEntry');
const Allocation = require('../models/InvoiceAllocation');
const finance = require('../services/billingFinanceService');
const reconciliation = require('../services/providerReconciliationService');
let replica, data, sequence = 0;
before(async () => {
  replica = await createTestDatabase(); await mongoose.connect(process.env.MONGO_URI);
  data = await require('../testing/seed').seedTestData();
  for (const model of Object.values(mongoose.models)) await model.init();
}, { timeout: 180000 });
after(async () => { await mongoose.disconnect(); if (replica) await replica.stop(); });
async function fixture() {
  const tenantId = data.tenants[0]._id, plan = data.plans[0];
  const customer = await Customer.create({ tenantId, plan: plan._id, name: 'Billing test', accountNumber: `BILL-${++sequence}`, connectionType: 'pppoe' });
  const invoice = await finance.issueInvoiceForPlan({ tenantId, customerId: customer._id, planId: plan._id });
  return { tenantId, plan, customer, invoice };
}
async function pay(f, amount, extra = {}) {
  const payment = await Payment.create({ tenantId: f.tenantId, customer: f.customer._id, plan: f.plan._id, invoice: f.invoice._id,
    accountNumber: f.customer.accountNumber, amount, method: 'manual', status: 'Success', validatedAt: new Date(), ...extra });
  await finance.syncPaymentFinancials({ paymentId: payment._id });
  return Payment.findById(payment._id);
}
test('real invoice creation resolves IDs and populated documents, posts correct ledger, rejects foreign records', async () => {
  const f = await fixture();
  assert.equal(f.invoice.total, 2500); assert.equal(f.invoice.balanceDue, 2500);
  assert.equal(await Ledger.countDocuments({ invoice: f.invoice._id, sourceType: 'invoice' }), 2);
  const populated = await finance.issueInvoiceForPlan({ tenantId: f.tenantId, customerId: f.customer, planId: f.plan });
  assert.equal(populated.total, 2500);
  for (const planId of [data.plans[1], data.plans[1]._id, String(data.plans[1]._id)]) {
    await assert.rejects(finance.issueInvoiceForPlan({ tenantId: f.tenantId, customerId: f.customer, planId }), /not found/);
  }
  const invoice = new Invoice({ tenantId: f.tenantId, customer: f.customer._id, plan: f.plan._id, dueDate: new Date(),
    lineItems: [{ description: 'Rounded service', quantity: 3, unitPrice: 33.335 }], discountTotal: 10, taxTotal: 14.4, taxBreakdown:{pricingMode:'exclusive'} });
  await invoice.validate(); assert.equal(invoice.total, 104.41);
  invoice.taxBreakdown.pricingMode='inclusive';
  await invoice.validate(); assert.equal(invoice.total,90.01);
  assert.equal(invoice.taxTotal,14.4);
});
test('partial payment, overpayment credit, application and reversal preserve invoice and ledger balances', async () => {
  const f = await fixture(), first = await pay(f, 1000);
  assert.equal((await Invoice.findById(f.invoice._id)).balanceDue, 1500);
  const second = await pay(f, 2000);
  assert.equal(second.allocatedAmount, 1500); assert.equal(second.unappliedAmount, 500);
  const next = await finance.issueInvoiceForPlan({ tenantId: f.tenantId, customerId: f.customer._id, planId: f.plan._id });
  assert.equal(next.balanceDue, 2000);
  assert.equal((await Credit.findOne({ sourcePayment: second._id })).remainingAmount, 0);
  await finance.reversePaymentStatus({ tenantId: f.tenantId, paymentId: second._id, nextStatus: 'Refunded', reason: 'Provider refund confirmed' });
  assert.equal((await Invoice.findById(f.invoice._id)).balanceDue, 1500);
  assert.equal((await Invoice.findById(next._id)).balanceDue, 2500);
  assert.equal((await Payment.findById(first._id)).isFinanciallyApplied, true);
  const rows = await Ledger.find({ customer: f.customer._id });
  assert.equal(Math.round(rows.reduce((sum, r) => sum + (r.direction === 'debit' ? r.amount : -r.amount), 0) * 100), 0);
  const balance = account => rows.filter(r => r.account === account).reduce((sum, r) => sum + (r.direction === 'debit' ? r.amount : -r.amount), 0);
  assert.equal(balance('cash'), 1000, 'Only the first payment remains in cash');
  assert.equal(balance('accounts_receivable'), 4000, 'Both invoices reopen by the reversed amount');
  assert.equal(balance('customer_credits'), 0, 'Reversed credit must not remain on the ledger');
});
for (const nextStatus of ['Refunded', 'Reversed', 'Chargeback']) {
  test(`${nextStatus} is atomic and concurrent retries produce one reversal`, async t => {
    const f = await fixture(), payment = await pay(f, 2500);
    const original = Ledger.insertMany;
    const fault = t.mock.method(Ledger, 'insertMany', async () => { throw new Error('Injected reversal failure'); });
    await assert.rejects(finance.reversePaymentStatus({ tenantId: f.tenantId, paymentId: payment._id, nextStatus }), /Injected reversal failure/);
    fault.mock.restore();
    assert.equal(Ledger.insertMany, original);
    assert.equal((await Payment.findById(payment._id)).status, 'Success');
    assert.equal((await Invoice.findById(f.invoice._id)).balanceDue, 0);
    await Promise.all([1, 2, 3].map(() => finance.reversePaymentStatus({ tenantId: f.tenantId, paymentId: payment._id, nextStatus })));
    assert.equal((await Invoice.findById(f.invoice._id)).balanceDue, 2500);
    assert.equal(await Allocation.countDocuments({ payment: payment._id, status: 'applied' }), 0);
    const count = await Ledger.countDocuments({ payment: payment._id });
    await finance.reversePaymentStatus({ tenantId: f.tenantId, paymentId: payment._id, nextStatus });
    assert.equal(await Ledger.countDocuments({ payment: payment._id }), count);
    await assert.rejects(finance.reversePaymentStatus({ tenantId: f.tenantId, paymentId: payment._id, nextStatus: nextStatus === 'Refunded' ? 'Chargeback' : 'Refunded' }), /already reversed/);
  });
}
test('settlement rejects a foreign invoice and a currency mismatch without allocations', async () => {
  const f = await fixture();
  for (const extra of [{ invoice: data.invoices[1]._id }, { currency: 'USD' }]) {
    await assert.rejects(pay(f, 2500, extra), /does not belong/);
  }
  assert.equal(await Allocation.countDocuments({ customer: f.customer._id }), 0);
});

test('allocation, payment-save and access-queue failures roll back the entire settlement', async t => {
  const Outbox = require('../models/AccessOutbox');
  const { financialTransaction } = require('../services/financialTransaction');
  for (const stage of ['allocation', 'payment', 'access']) {
    const f = await fixture();
    const payment = await Payment.create({ tenantId: f.tenantId, customer: f.customer._id, plan: f.plan._id, invoice: f.invoice._id, accountNumber: f.customer.accountNumber, amount: 2500, method: 'manual' });
    const originalSave = Payment.prototype.save;
    const fault = stage === 'allocation' ? t.mock.method(Allocation, 'insertMany', async () => { throw new Error('Injected allocation failure'); }) :
      stage === 'access' ? t.mock.method(Outbox, 'findOneAndUpdate', async () => { throw new Error('Injected access failure'); }) :
      t.mock.method(Payment.prototype, 'save', async function (...args) { if (this.isFinanciallyApplied) throw new Error('Injected payment failure'); return originalSave.apply(this, args); });
    await assert.rejects(financialTransaction(async () => {
      const row = await Payment.findById(payment._id); row.status = 'Success'; await row.save();
      await finance.syncPaymentFinancials({ paymentId: payment._id });
    }), /Injected/);
    fault.mock.restore();
    assert.equal((await Payment.findById(payment._id)).status, 'Pending');
    assert.equal((await Invoice.findById(f.invoice._id)).balanceDue, 2500);
    assert.equal(await Allocation.countDocuments({ payment: payment._id }), 0);
    assert.equal(await Ledger.countDocuments({ payment: payment._id }), 0);
    assert.equal(await Outbox.countDocuments({ customerId: f.customer._id }), 0);
    payment.status = 'Success'; await payment.save(); await finance.syncPaymentFinancials({ paymentId: payment._id });
    assert.equal((await Invoice.findById(f.invoice._id)).balanceDue, 0);
  }
});
test('provider statements are tenant scoped, replayable, reconciled and auditable', async () => {
  const f = await fixture(); await pay(f, 2500, { method: 'stripe', transactionId: 'pi_statement_fixture' });
  const input = { tenantId: f.tenantId, actor: 'test-owner', provider: 'stripe', start: new Date(Date.now() - 60000), end: new Date(Date.now() + 60000),
    rows: [{ reference: 'pi_statement_fixture', amount: 2500, currency: 'KES', occurredAt: new Date() },
      { reference: 'pi_missing_fixture', amount: 100, currency: 'KES', occurredAt: new Date() }] };
  const statement = await reconciliation.importStatement(input);
  assert.equal(String((await reconciliation.importStatement(input))._id), String(statement._id));
  const report = await reconciliation.getStatementReport(f.tenantId, statement._id);
  assert.equal(report.rows.find(r => r.reference === 'pi_statement_fixture').status, 'matched');
  const missing = report.rows.find(r => r.reference === 'pi_missing_fixture'); assert.equal(missing.status, 'missing-payment');
  await reconciliation.acknowledgeDiscrepancy({ tenantId: f.tenantId, id: statement._id, key: missing.key, reason: 'Investigated duplicate provider export', actor: 'test-owner' });
  assert.ok((await reconciliation.getStatementReport(f.tenantId, statement._id)).rows.find(r => r.key === missing.key).acknowledgement);
  await assert.rejects(reconciliation.getStatementReport(data.tenants[1]._id, statement._id), /not found/);
});

test('M-Pesa settings migrate once, preserve encrypted secrets, and reject ambiguous shortcode ownership', async () => {
  const Legacy = require('../models/MpesaSettings'), Config = require('../models/PaymentConfig');
  const { getMpesaConfig, resolveMpesaShortcode } = require('../services/mpesaConfigurationService');
  await Legacy.create({ ispId: String(data.tenants[0]._id), businessName: 'Legacy ISP', paybillShortcode: '654321', consumerSecret: 'local-test-secret' });
  const config = await getMpesaConfig(data.tenants[0]._id);
  const raw = await Config.collection.findOne({ _id: config._id });
  assert.ok(raw.consumerSecret.startsWith('enc:'));
  assert.equal(String((await getMpesaConfig(data.tenants[0]._id))._id), String(config._id));
  assert.equal((await resolveMpesaShortcode('654321')).ispId, String(data.tenants[0]._id));
  await Config.create({ ispId: String(data.tenants[1]._id), provider: 'mpesa', paybillShortcode: '654321' });
  assert.equal(await resolveMpesaShortcode('654321'), null);
});
test('correlated M-Pesa callback settles once, quarantines amount mismatch and ignores late failure', async () => {
  const f = await fixture(), Events = require('../models/PaymentGatewayEvent');
  const { upsertStkCorrelation } = require('../services/paymentGatewayCorrelationService');
  const { processGatewayEvent } = require('../services/paymentGatewayProcessingService');
  const payment = await Payment.create({ tenantId: f.tenantId, customer: f.customer._id, plan: f.plan._id, invoice: f.invoice._id,
    accountNumber: f.customer.accountNumber, amount: 2500, method: 'mpesa', checkoutRequestId: 'checkout-fixture', merchantRequestId:'merchant-fixture', phoneNumber: '254712345678' });
  await upsertStkCorrelation({ tenantId: f.tenantId, paymentId: payment._id, checkoutRequestId: 'checkout-fixture', merchantRequestId:'merchant-fixture', amount: 2500 });
  async function event(key, amount, ResultCode = 0, phone='254712345678',receipt='MPESA-FIXTURE',date='20991231000000') {
    return Events.create({ provider: 'mpesa', kind: 'stk-callback', dedupeKey: key, payload: { Body: { stkCallback: {
      CheckoutRequestID: 'checkout-fixture', MerchantRequestID:'merchant-fixture', ResultCode, CallbackMetadata: { Item: [
        { Name: 'MpesaReceiptNumber', Value: receipt }, { Name: 'Amount', Value: amount }, { Name: 'PhoneNumber', Value: phone }, {Name:'TransactionDate',Value:date},
      ] },
    } } } });
  }
  const mismatch = await event('mpesa-mismatch', 2499); await processGatewayEvent(mismatch,{verifyStk:async()=>true});
  assert.equal((await Events.findById(mismatch._id)).eventStatus, 'rejected');
  assert.equal((await Payment.findById(payment._id)).status, 'Pending');
  const wrongPhone=await event('mpesa-wrong-phone',2500,0,'254712345679');await processGatewayEvent(wrongPhone,{verifyStk:async()=>true});
  assert.equal((await Events.findById(wrongPhone._id)).eventStatus,'rejected');
  const success = await event('mpesa-success', 2500);
  await Promise.all([1, 2, 3].map(() => processGatewayEvent(success,{verifyStk:async()=>true})));
  assert.equal((await Invoice.findById(f.invoice._id)).balanceDue, 0);
  assert.equal(await Allocation.countDocuments({ payment: payment._id, status: 'applied' }), 1);
  const settled=await Payment.findById(payment._id);assert(settled.validatedAt.getUTCFullYear()<2099);
  const conflicting=await event('mpesa-conflicting-receipt',2500,0,'254712345678','DIFFERENT-RECEIPT');await processGatewayEvent(conflicting,{verifyStk:async()=>true});
  assert.equal((await Events.findById(conflicting._id)).eventStatus,'rejected');
  assert.equal((await Payment.findById(payment._id)).transactionId,'MPESA-FIXTURE');
  await processGatewayEvent(await event('mpesa-late-failure', 2500, 1032),{verifyStk:async()=>true});
  assert.equal((await Payment.findById(payment._id)).status, 'Success');
});

test('C2B receipt survives a failed first attempt and duplicate event IDs without double posting', async t => {
  const f = await fixture(), Config = require('../models/PaymentConfig'), Events = require('../models/PaymentGatewayEvent');
  const { processGatewayEvent } = require('../services/paymentGatewayProcessingService');
  await Config.findOneAndUpdate({ ispId: String(f.tenantId), provider: 'mpesa' }, { $set: { paybillShortcode: '765432' } }, { upsert: true });
  const payload = { TransID: 'C2B-REPLAY-FIXTURE', TransAmount: '2500', BusinessShortCode: '765432', BillRefNumber: f.customer.accountNumber, TransTime: '20260928093000', MSISDN: '254712345678' };
  const first = await Events.create({ provider: 'mpesa', kind: 'c2b-confirmation', dedupeKey: 'c2b-first', payload });
  const insert = Ledger.insertMany;
  const failure = t.mock.method(Ledger, 'insertMany', async function(rows, options) { if (rows[0]?.sourceType === 'payment') throw new Error('C2B ledger unavailable'); return insert.call(this, rows, options); });
  await assert.rejects(processGatewayEvent(first,{verifyC2b:async()=>true}), /C2B ledger unavailable/);
  failure.mock.restore();
  assert.equal(await Payment.countDocuments({ transactionId: payload.TransID }), 0);
  await processGatewayEvent(first,{verifyC2b:async()=>true});
  const payment = await Payment.findOne({ transactionId: payload.TransID });
  assert.equal(payment.isFinanciallyApplied, true);
  const before = await Ledger.countDocuments({ payment: payment._id });
  const duplicate = await Events.create({ provider: 'mpesa', kind: 'c2b-confirmation', dedupeKey: 'c2b-duplicate', payload });
  await processGatewayEvent(duplicate,{verifyC2b:async()=>true});
  assert.equal(await Ledger.countDocuments({ payment: payment._id }), before);
  assert.equal((await Invoice.findById(f.invoice._id)).balanceDue, 0);
});

test('STK correlation cannot be reassigned across workspaces or resolved from mismatched provider IDs',async()=>{
 const {upsertStkCorrelation,findStkCorrelation}=require('../services/paymentGatewayCorrelationService');
 const first=await fixture(),secondTenant=data.tenants[1]._id;
 const p=await Payment.create({tenantId:first.tenantId,customer:first.customer._id,plan:first.plan._id,accountNumber:first.customer.accountNumber,amount:2500,method:'mpesa'});
 const p2=await Payment.create({tenantId:secondTenant,customer:data.customers[1]._id,plan:data.plans[1]._id,accountNumber:data.customers[1].accountNumber,amount:2500,method:'mpesa'});
 const base={tenantId:first.tenantId,paymentId:p._id,checkoutRequestId:'immutable-checkout-fixture',merchantRequestId:'immutable-merchant-fixture',amount:2500};
 const a=await upsertStkCorrelation(base);const repeat=await upsertStkCorrelation(base);
 assert.equal(String(a._id),String(repeat._id));
 await assert.rejects(upsertStkCorrelation({...base,tenantId:secondTenant,paymentId:p2._id}),err=>err.code===11000);
 assert.equal(String((await findStkCorrelation(base)).tenantId),String(first.tenantId));
 assert.equal(await findStkCorrelation({...base,merchantRequestId:'different'}),null);
});

test('concurrent STK preparation reuses one pending payment and persists acceptance atomically',async()=>{
 const {createStkAttempt,startCorrelatedStk}=require('../services/stkInitiationService');
 const {findStkCorrelation}=require('../services/paymentGatewayCorrelationService');
 const f=await fixture(),fields={tenantId:f.tenantId,customer:f.customer._id,plan:f.plan._id,invoice:f.invoice._id,amount:2500,phoneNumber:'254112345678',accountNumber:f.customer.accountNumber};
 const starts=await Promise.all([createStkAttempt(fields),createStkAttempt(fields),createStkAttempt(fields)]);
 assert.equal(starts.filter(x=>x.created).length,1);
 assert.equal(new Set(starts.map(x=>String(x.payment._id))).size,1);
 let calls=0;
 const payment=starts[0].payment;
 const result=await startCorrelatedStk({payment,source:'integration-fixture',callbackUrl:'https://example.test/api/payment/callback',dispatch:async()=>{calls++;return {ResponseCode:0,CheckoutRequestID:'atomic-checkout-fixture',MerchantRequestID:'atomic-merchant-fixture'};}});
 assert.equal(result.accepted,true);assert.equal(calls,1);
 const stored=await Payment.findById(payment._id);
 assert.equal(stored.gatewayInitiationState,'accepted');
 assert.equal(String((await findStkCorrelation(result)).paymentId),String(payment._id));
 assert.equal((await createStkAttempt(fields)).created,false);
});

test('cash invoice settlement updates billing immediately while router access stays queued', async () => {
  const f = await fixture();
  const Outbox = require('../models/AccessOutbox');
  await Customer.updateOne({ _id: f.customer._id, tenantId: f.tenantId }, { $set: { status: 'inactive' }, $unset: { expiryDate: 1 } });
  const before = await Customer.findById(f.customer._id);
  assert.equal(before.status, 'inactive');
  const result = await finance.markInvoicePaidManually({ tenantId: f.tenantId, invoiceId: f.invoice._id, actor: 'test-owner' });
  assert.equal(result.invoice.balanceDue, 0);
  assert.equal(result.payment.method, 'manual');
  assert.ok(result.payment.transactionId);
  const customer = await Customer.findById(f.customer._id);
  assert.equal(customer.status, 'active');
  assert.ok(customer.expiryDate > new Date());
  const pending = await Outbox.findOne({ tenantId: f.tenantId, customerId: f.customer._id });
  assert.equal(pending.status, 'pending');
  const replay = await finance.markInvoicePaidManually({ tenantId: f.tenantId, invoiceId: f.invoice._id, actor: 'test-owner' });
  assert.equal(replay.payment, null);
  assert.equal(await Payment.countDocuments({ tenantId: f.tenantId, customer: f.customer._id }), 1);
  // Simulate an older settled invoice awaiting the previously disabled worker.
  await Customer.updateOne({ _id: f.customer._id, tenantId: f.tenantId }, { $set: { status: 'inactive' }, $unset: { expiryDate: 1 } });
  await require('../services/customerAccessService').recomputeCustomerBillingEntitlement({ tenantId: f.tenantId, customerId: f.customer._id });
  assert.equal((await Customer.findById(f.customer._id)).status, 'active');
  assert.equal((await Outbox.findById(pending._id)).status, 'pending');
  assert.equal(await Payment.countDocuments({ tenantId: f.tenantId, customer: f.customer._id }), 1);
  await finance.reversePaymentStatus({ tenantId: f.tenantId, paymentId: result.payment._id, nextStatus: 'Refunded' });
  assert.equal((await Customer.findById(f.customer._id)).status, 'inactive');
  assert.equal((await Outbox.findById(pending._id)).status, 'pending');
});

test('partial payments reduce the invoice but do not activate; full settlement and reversal update entitlement', async () => {
  const f = await fixture();
  const Outbox = require('../models/AccessOutbox');
  const write = require('../services/paymentWriteService');
  const provisionalExpiry = new Date(Date.now() + 180 * 86400000);
  const first = await pay(f, 1000, { expiryDate: provisionalExpiry });
  let customer = await Customer.findById(f.customer._id);
  assert.equal(first.isFinanciallyApplied, true);
  assert.equal((await Invoice.findById(f.invoice._id)).balanceDue, 1500);
  assert.equal(customer.status, 'inactive');
  assert.equal(customer.expiryDate, undefined);
  await assert.rejects(write.adjustPayment({ tenantId: f.tenantId, payload: { customerId: f.customer._id, extendDays: 30 } }), /paid subscription/);
  const second = await pay(f, 1500);
  customer = await Customer.findById(f.customer._id);
  assert.equal(customer.status, 'active');
  assert.ok(customer.expiryDate > new Date());
  assert.ok(customer.expiryDate < provisionalExpiry, 'A provisional expiry from an installment cannot grant extra days');
  const expiry = +customer.expiryDate;
  await finance.syncPaymentFinancials({ paymentId: second._id });
  assert.equal(+(await Customer.findById(f.customer._id)).expiryDate, expiry);
  await finance.reversePaymentStatus({ tenantId: f.tenantId, paymentId: first._id, nextStatus: 'Reversed' });
  assert.equal((await Invoice.findById(f.invoice._id)).balanceDue, 1000);
  assert.equal((await Customer.findById(f.customer._id)).status, 'inactive');
  assert.equal((await Outbox.findOne({ tenantId: f.tenantId, customerId: f.customer._id })).status, 'pending');
});

test('partial renewal preserves the previous paid-through date; final installment grants the exact billed period', async () => {
  const f = await fixture();
  const firstEnd = new Date(Date.now() + 7 * 86400000);
  const secondEnd = new Date(+firstEnd + 30 * 86400000);
  await Invoice.updateOne({ _id: f.invoice._id }, { $set: { servicePeriodEnd: firstEnd } });
  await pay(f, 2500);
  assert.equal(+(await Customer.findById(f.customer._id)).expiryDate, +firstEnd);
  const renewal = await finance.issueInvoiceForPlan({ tenantId: f.tenantId, customerId: f.customer._id, planId: f.plan._id,
    servicePeriodStart: firstEnd, servicePeriodEnd: secondEnd, billingReason: 'renewal' });
  const first = await pay({ ...f, invoice: renewal }, 500, { expiryDate: new Date(+secondEnd + 30 * 86400000) });
  assert.equal(+(await Customer.findById(f.customer._id)).expiryDate, +firstEnd);
  const final = await pay({ ...f, invoice: renewal }, 2000);
  assert.equal(+(await Customer.findById(f.customer._id)).expiryDate, +secondEnd);
  await finance.reversePaymentStatus({ tenantId: f.tenantId, paymentId: final._id, nextStatus: 'Refunded' });
  assert.equal(+(await Customer.findById(f.customer._id)).expiryDate, +firstEnd);
  assert.equal((await Payment.findById(first._id)).isFinanciallyApplied, true);
});

test('overpayment does not extend access until credit actually covers a later invoice', async () => {
  const f = await fixture();
  const firstEnd = new Date(Date.now() + 7 * 86400000);
  const secondEnd = new Date(+firstEnd + 30 * 86400000);
  await Invoice.updateOne({ _id: f.invoice._id }, { $set: { servicePeriodEnd: firstEnd } });
  const payment = await pay(f, 5000, { expiryDate: new Date(+secondEnd + 30 * 86400000) });
  assert.equal(payment.unappliedAmount, 2500);
  assert.equal(+(await Customer.findById(f.customer._id)).expiryDate, +firstEnd);
  const renewal = await finance.issueInvoiceForPlan({ tenantId: f.tenantId, customerId: f.customer._id, planId: f.plan._id,
    servicePeriodStart: firstEnd, servicePeriodEnd: secondEnd, billingReason: 'renewal' });
  assert.equal(renewal.balanceDue, 0);
  assert.equal(renewal.amountCredited, 2500);
  assert.equal(+(await Customer.findById(f.customer._id)).expiryDate, +secondEnd);
  await finance.reversePaymentStatus({ tenantId: f.tenantId, paymentId: payment._id, nextStatus: 'Refunded' });
  assert.equal((await Customer.findById(f.customer._id)).status, 'inactive');
});

test('audited expiry adjustment can extend a fully paid period but not an unpaid one', async () => {
  const f = await fixture();
  const write = require('../services/paymentWriteService');
  const initial = new Date(Date.now() + 7 * 86400000);
  await Invoice.updateOne({ _id: f.invoice._id }, { $set: { servicePeriodEnd: initial } });
  await pay(f, 2500);
  await write.adjustPayment({ tenantId: f.tenantId, payload: { customerId: f.customer._id, extendDays: 1, notes: 'Compensation test' } });
  assert.equal(+(await Customer.findById(f.customer._id)).expiryDate, +initial + 86400000);
});

test('fully paid legacy manual invoice with equal service dates preserves the paid term', async () => {
  const f = await fixture();
  const day = new Date(); day.setUTCHours(0, 0, 0, 0);
  await Invoice.updateOne({ _id: f.invoice._id }, { $set: { servicePeriodStart: day, servicePeriodEnd: day, billingReason: 'manual' } });
  const first = await pay(f, 1000);
  assert.equal((await Customer.findById(f.customer._id)).status, 'inactive');
  const settled = await finance.markInvoicePaidManually({ tenantId: f.tenantId, invoiceId: f.invoice._id, actor: 'test-owner' });
  assert.equal(settled.invoice.balanceDue, 0);
  assert.equal(+settled.invoice.servicePeriodStart, +day);
  assert.equal(+settled.invoice.servicePeriodEnd, +day);
  const days = require('../services/paymentEntitlementService').resolvePlanDurationDays(f.plan);
  const expected = +settled.payment.validatedAt + days * 86400000;
  const customer = await Customer.findById(f.customer._id);
  assert.equal(customer.status, 'active');
  assert.equal(+customer.expiryDate, expected);
  await require('../services/customerAccessService').recomputeCustomerBillingEntitlement({ tenantId: f.tenantId, customerId: f.customer._id });
  assert.equal(+(await Customer.findById(f.customer._id)).expiryDate, expected);
  await finance.reversePaymentStatus({ tenantId: f.tenantId, paymentId: first._id, nextStatus: 'Refunded' });
  assert.equal((await Customer.findById(f.customer._id)).status, 'inactive');
});

test('real settled invoice drives only the approved managed RADIUS identity through partial, paid, reversal and renewal', async()=>{
 const original=process.env.MANAGED_RADIUS_SYNC_ENABLED;
 const originalWake=process.env.MANAGED_RADIUS_WAKE_ENABLED;
 process.env.MANAGED_RADIUS_SYNC_ENABLED='true';
 process.env.MANAGED_RADIUS_WAKE_ENABLED='false'; // Local synthetic DB, never send SSH or UDP.
 try{
   const {randomBytes,createDecipheriv}=require('node:crypto');
   const A=require('../models/NetworkAssignment'),B=require('../models/ManagedRadiusBinding');
   const Router=require('../models/MikrotikConnection'),S=require('../models/RadiusServer');
   const {encryptField}=require('../security/fieldEncryption');
   const {issueSnapshot,tokenDigest}=require('../services/managedRadiusSnapshotService');
   const {aad}=require('../services/managedRadiusPolicyEnvelope');
   for(const model of [A,B,Router,S])await model.init();
   const f=await fixture();
   const router=await Router.create({tenant:f.tenantId,name:'RADIUS invoice fixture',host:'10.77.0.99',port:8728,username:'api',password:'FixtureOnlyPass123',connectionMode:'wireguard'});
   const radius=await S.create({tenantId:f.tenantId,name:'RADIUS invoice fixture',host:'10.77.0.1',sharedSecret:randomBytes(32).toString('hex'),connectionMode:'wireguard'});
   const assignment=await A.create({tenantId:f.tenantId,customerId:f.customer._id,routerId:router._id,radiusServerId:radius._id,accessType:'pppoe',authenticationMode:'radius',username:'fixture-billing-radius',pppProfile:'Basic',provisioningPassword:encryptField('FixtureUser123'),billingState:'blocked',manualState:'present',desiredState:'suspended',status:'provisioning'});
   const token=randomBytes(32).toString('base64'),material=randomBytes(32).toString('base64');
   const binding=await B.create({tenantId:f.tenantId,routerId:router._id,radiusServerId:radius._id,sourceIp:router.host,approvedBy:new mongoose.Types.ObjectId(),approvedAssignmentIds:[assignment._id],enabled:true,gatewayTokenDigest:tokenDigest(token),policyKey:material});
   async function policy(){
     const out=await issueSnapshot({bindingId:String(binding._id),token,requestNonce:randomBytes(16).toString('hex')},{sourceCheck:async()=>true});
     const raw=Buffer.from(out.sealed,'base64');
     const d=createDecipheriv('aes-256-gcm',Buffer.from(material,'base64'),Buffer.from(out.nonce,'base64'));d.setAAD(aad(out));d.setAuthTag(raw.subarray(-16));
     return {revision:out.revision,generation:out.generation,policy:JSON.parse(Buffer.concat([d.update(raw.subarray(0,-16)),d.final()]))};
   }
   const first=await pay(f,1000);const p1=await policy();
   assert.equal(p1.policy.accounts.length,0);
   assert.equal((await A.findById(assignment._id)).desiredState,'suspended');
   await pay(f,1500);const p2=await policy();
   assert.equal(p2.policy.accounts.length,1);assert.equal(p2.policy.accounts[0].username,assignment.username);
   assert.ok(p2.revision>p1.revision&&p2.generation>p1.generation);
   assert.equal((await A.findById(assignment._id)).desiredState,'present');
   await finance.reversePaymentStatus({tenantId:f.tenantId,paymentId:first._id,nextStatus:'Reversed'});
   const p3=await policy();assert.equal(p3.policy.accounts.length,0);assert.equal((await A.findById(assignment._id)).desiredState,'suspended');
   await pay(f,1000);const p4=await policy();assert.equal(p4.policy.accounts.length,1);assert.equal((await A.findById(assignment._id)).desiredState,'present');
 }finally{
   if(original===undefined)delete process.env.MANAGED_RADIUS_SYNC_ENABLED;else process.env.MANAGED_RADIUS_SYNC_ENABLED=original;
   if(originalWake===undefined)delete process.env.MANAGED_RADIUS_WAKE_ENABLED;else process.env.MANAGED_RADIUS_WAKE_ENABLED=originalWake;
 }
});
