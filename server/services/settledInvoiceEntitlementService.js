'use strict';

const Invoice = require('../models/Invoice');
const Allocation = require('../models/InvoiceAllocation');
const Payment = require('../models/Payment');
const CreditNote = require('../models/CreditNote');
const { coerceDate, resolvePlanDurationDays } = require('./paymentEntitlementService');

const DAY_MS = 86400000;
const id = value => String(value?._id || value || '');
const cents = value => Math.round(Number(value || 0) * 100);
const expiryEdit = payment => (payment?.editLog || []).some(row => row.changes?.expiryDate);

/**
 * Financial settlement and internet entitlement are separate. Only a positive
 * subscription invoice with its entire balance covered by currently applied,
 * tenant-owned allocations can grant service. A payment's predicted expiry
 * alone is not proof that the subscription is paid.
 */
async function settledInvoiceEntitlements({ tenantId, customerId, queryMaxTimeMS }) {
  // Optional read-side budget for observability. Billing mutation callers
  // retain their original query behavior and entitlement calculation.
  const bounded = query => Number.isSafeInteger(queryMaxTimeMS) && queryMaxTimeMS > 0
    ? query.maxTimeMS(queryMaxTimeMS) : query;
  const invoiceQuery = Invoice.find({
    tenantId, customer: customerId, status: 'paid', balanceDue: 0, total: { $gt: 0 },
  });
  const planQuery = Number.isSafeInteger(queryMaxTimeMS) && queryMaxTimeMS > 0
    ? invoiceQuery.populate({ path: 'plan', select: 'duration durationDays tenantId', options: { maxTimeMS: queryMaxTimeMS } })
    : invoiceQuery.populate('plan', 'duration durationDays tenantId');
  const invoices = await bounded(planQuery).lean();
  if (!invoices.length) return [];

  const allocations = await bounded(Allocation.find({
    tenantId, customer: customerId, invoice: { $in: invoices.map(row => row._id) }, status: 'applied',
  }).sort({ appliedAt: 1, _id: 1 })).lean();
  const payments = await bounded(Payment.find({
    tenantId, customer: customerId, _id: { $in: allocations.filter(row => row.sourceType === 'payment' && row.payment).map(row => row.payment) },
    isDeleted: { $ne: true }, status: { $in: ['Success', 'Validated'] }, isFinanciallyApplied: true,
  }).select('invoice currency validatedAt createdAt expiryDate editedAt editLog')).lean();
  const credits = await bounded(CreditNote.find({
    tenantId, customer: customerId, _id: { $in: allocations.filter(row => row.sourceType === 'credit-note' && row.creditNote).map(row => row.creditNote) },
    status: { $in: ['open', 'partially_applied', 'applied'] },
  }).select('currency')).lean();
  const paymentMap = new Map(payments.map(row => [id(row), row]));
  const creditMap = new Map(credits.map(row => [id(row), row]));
  const byInvoice = new Map();
  for (const row of allocations) {
    const source = row.sourceType === 'payment' ? paymentMap.get(id(row.payment)) :
      row.sourceType === 'credit-note' ? creditMap.get(id(row.creditNote)) : null;
    if (!source || source.currency !== row.currency || cents(row.amount) <= 0) continue;
    const key = id(row.invoice);
    if (!byInvoice.has(key)) byInvoice.set(key, []);
    byInvoice.get(key).push({ ...row, paymentRecord: row.sourceType === 'payment' ? source : null });
  }

  const result = [];
  for (const invoice of invoices) {
    if (!invoice.plan || id(invoice.plan.tenantId) !== id(tenantId)) continue;
    const rows = (byInvoice.get(id(invoice)) || []).filter(row => row.currency === invoice.currency);
    if (!rows.length || rows.reduce((sum, row) => sum + cents(row.amount), 0) < cents(invoice.total)) continue;
    const closing = rows.at(-1);
    // Explicitly billed service windows are authoritative. An owner can
    // adjust a fully paid period through an audited payment expiry edit.
    const contributing = rows.map(row => row.paymentRecord).filter(payment => payment && id(payment.invoice) === id(invoice));
    const adjusted = contributing.filter(payment => expiryEdit(payment) && coerceDate(payment.expiryDate))
      .sort((a,b) => +new Date(b.editedAt || 0) - +new Date(a.editedAt || 0))[0];
    const billedStart = coerceDate(invoice.servicePeriodStart);
    const billedEnd = coerceDate(invoice.servicePeriodEnd);
    const usableBilledEnd = billedEnd && (!billedStart || +billedEnd > +billedStart);
    // Older manual invoices were created with both service dates set to
    // the same default day. That is not a usable service window. Once
    // fully paid, recover the historically granted term from the actual
    // closing payment instead of immediately expiring a paid customer.
    const legacyManualPlaceholder = invoice.billingReason === 'manual' && billedStart && billedEnd && +billedStart === +billedEnd;
    let expiry = coerceDate(adjusted?.expiryDate) || (usableBilledEnd ? billedEnd : null);
    if (!expiry) {
      if (billedEnd && !usableBilledEnd && !legacyManualPlaceholder) continue;
      // Manual/legacy invoices may lack service-period dates. Use the actual
      // final contributing payment, not an unapplied overpayment or a
      // payment that references a different invoice.
      if (['adjustment', 'proration'].includes(invoice.billingReason)) continue;
      const payment = closing.paymentRecord;
      const sameInvoice = payment && id(payment.invoice) === id(invoice);
      if (sameInvoice) expiry = coerceDate(payment.expiryDate);
      if (!expiry) {
        const days = resolvePlanDurationDays(invoice.plan);
        const start = coerceDate(payment?.validatedAt || payment?.createdAt) || coerceDate(closing.appliedAt);
        if (start && Number.isFinite(days) && days > 0) expiry = new Date(+start + days * DAY_MS);
      }
    }
    if (!expiry) continue;
    result.push({ invoiceId: invoice._id, expiryDate: expiry, paymentId: adjusted?._id || contributing.at(-1)?._id || null });
  }
  return result.sort((a,b) => +b.expiryDate - +a.expiryDate);
}

module.exports = { settledInvoiceEntitlements };
