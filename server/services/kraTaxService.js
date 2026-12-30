'use strict';

const crypto = require('crypto');
const Tenant = require('../models/Tenant');
const Invoice = require('../models/Invoice');
const Customer = require('../models/customers');
const { decryptField } = require('../security/fieldEncryption');

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function round2(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

function isValidKraPin(pin) {
  return /^[AP]\d{9}[A-Z]$/.test(String(pin || '').trim().toUpperCase());
}

function computeVatBreakdown({
  amount,
  vatEnabled = true,
  vatRatePercent = 16,
  pricingMode = 'inclusive',
}) {
  const raw = Math.max(0, Number(amount || 0));
  const rate = vatEnabled ? Math.max(0, Number(vatRatePercent || 0)) : 0;

  if (!vatEnabled || rate <= 0) {
    return {
      vatEnabled: false,
      vatRatePercent: 0,
      pricingMode,
      taxableAmount: round2(raw),
      vatAmount: 0,
      grossTotal: round2(raw),
    };
  }

  if (pricingMode === 'exclusive') {
    const taxableAmount = round2(raw);
    const vatAmount = round2((taxableAmount * rate) / 100);
    const grossTotal = round2(taxableAmount + vatAmount);
    return {
      vatEnabled: true,
      vatRatePercent: rate,
      pricingMode: 'exclusive',
      taxableAmount,
      vatAmount,
      grossTotal,
    };
  }

  const grossTotal = round2(raw);
  const taxableAmount = round2(grossTotal / (1 + rate / 100));
  const vatAmount = round2(grossTotal - taxableAmount);
  return {
    vatEnabled: true,
    vatRatePercent: rate,
    pricingMode: 'inclusive',
    taxableAmount,
    vatAmount,
    grossTotal,
  };
}

function buildEtimsInvoicePayload({ tenant, customer, invoice }) {
  const tp = tenant?.taxProfile || {};
  const snapshot = invoice.taxBreakdown || {};
  const rate = snapshot.vatRatePercent;
  const mode = snapshot.pricingMode;
  const validMoney = value => Number.isFinite(value) && value >= 0 && round2(value) === value;
  const invalid = () => httpError(409, 'Issued invoice tax snapshot does not reconcile; manual review required.');
  if (!['issued', 'partially_paid', 'paid', 'overdue'].includes(invoice.status) ||
      invoice.currency !== 'KES' || !invoice.invoiceNumber || !invoice.issueDate ||
      !Number.isFinite(new Date(invoice.issueDate).getTime()) ||
      !isValidKraPin(snapshot.supplierKraPin) || snapshot.supplierKraPin !== tp.kraPin ||
      (snapshot.customerKraPin && !isValidKraPin(snapshot.customerKraPin)) ||
      !['inclusive', 'exclusive'].includes(mode) || !Number.isFinite(rate) || rate <= 0 || rate > 100 ||
      ![invoice.subtotal, invoice.taxTotal, invoice.total, snapshot.taxableAmount].every(validMoney) ||
      invoice.total <= 0 || invoice.discountTotal !== 0 || invoice.subtotal !== snapshot.taxableAmount ||
      invoice.total !== round2(invoice.subtotal + invoice.taxTotal)) throw invalid();
  // Unsupported categories and discounts are gated rather than guessed.
  const lineItems = invoice.lineItems;
  if (!Array.isArray(lineItems) || !lineItems.length) throw invalid();
  const breakdown = {
    vatEnabled: true, taxableAmount: invoice.subtotal, vatAmount: invoice.taxTotal,
    grossTotal: invoice.total,
  };
  const lineBreakdowns = lineItems.map(item => {
    if (!item.description || !Number.isFinite(item.quantity) || item.quantity <= 0 ||
        !validMoney(item.unitPrice) || !validMoney(item.amount) ||
        round2(item.quantity * item.unitPrice) !== item.amount) throw invalid();
    return computeVatBreakdown({ amount: item.amount, vatEnabled: true,
      vatRatePercent: rate, pricingMode: mode });
  });
  for (const field of ['taxableAmount', 'vatAmount', 'grossTotal']) {
    if (round2(lineBreakdowns.reduce((sum, item) => sum + item[field], 0)) !== breakdown[field]) throw invalid();
  }

  return {
    tin: snapshot.supplierKraPin,
    bhfId: tp.etimsBranchId || '00',
    invcNo: invoice.invoiceNumber || String(invoice._id),
    custTin: snapshot.customerKraPin || '',
    custNm: customer?.name || 'Walk-in Customer',
    salesTyCd: 'N',
    rcptTyCd: 'S',
    pmtTyCd: '05',
    salesSttsCd: '02',
    cfmDt: new Date(invoice.issueDate || Date.now()).toISOString().replace(/[-:T.Z]/g, '').slice(0, 14),
    totItemCnt: lineItems.length,
    taxblAmtB: breakdown.vatEnabled ? breakdown.taxableAmount : 0,
    taxAmtB: breakdown.vatEnabled ? breakdown.vatAmount : 0,
    taxblAmtA: breakdown.vatEnabled ? 0 : breakdown.taxableAmount,
    totTaxblAmt: breakdown.taxableAmount,
    totTaxAmt: breakdown.vatAmount,
    totAmt: breakdown.grossTotal,
    itemList: lineItems.map((item, idx) => {
      const itemBreakdown = lineBreakdowns[idx];
      return {
        itemSeq: idx + 1,
        itemCd: `ISP-${idx + 1}`,
        itemNm: item.description || 'Internet Subscription',
        qty: Number(item.quantity || 1),
        prc: round2(item.unitPrice ?? itemBreakdown.grossTotal),
        splyAmt: itemBreakdown.grossTotal,
        taxTyCd: breakdown.vatEnabled ? 'B' : 'A',
        taxblAmt: itemBreakdown.taxableAmount,
        taxAmt: itemBreakdown.vatAmount,
        totAmt: itemBreakdown.grossTotal,
      };
    }),
  };
}

// No production transport exists in this candidate. A provider-certified
// adapter must be explicitly wired after acceptance (tests inject a fixture).
const eligibleState = {
  $or: [
    { 'etims.status': 'not_submitted', 'etims.cuInvoiceNumber': '' },
    { 'etims.status': { $in: ['simulated', 'submitted'] }, 'etims.cuInvoiceNumber': /^SBX-/ },
  ],
  'etims.claimId': { $in: ['', null] },
};
const reconciliationMessage = 'Provider outcome requires reconciliation; do not retry automatically.';
const durableWrite = { runValidators: true, writeConcern: { w: 'majority', j: true } };

async function submitInvoiceToEtims({ tenantId, invoiceId, httpPost }) {
  const [tenant, invoice] = await Promise.all([
    Tenant.findById(tenantId).select('+taxProfile.etimsApiKey').lean(),
    Invoice.findOne({ _id: invoiceId, tenantId }).lean(),
  ]);
  if (!tenant) throw httpError(404, 'Tenant not found.');
  if (!invoice) throw httpError(404, 'Invoice not found.');

  const tp = tenant.taxProfile || {};
  if (!tp.etimsEnabled) throw httpError(400, 'KRA eTIMS is not enabled for this tenant.');
  if (!isValidKraPin(tp.kraPin)) throw httpError(400, 'Tenant KRA PIN is missing or invalid.');
  const simulated = tp.etimsMode === 'sandbox';
  if (!simulated) {
    let endpoint;
    try { endpoint = new URL(tp.etimsEndpoint); } catch { /* invalid */ }
    if (!['oscu', 'vscu'].includes(tp.etimsMode) || !endpoint ||
        endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) {
      throw httpError(400, 'A valid HTTPS eTIMS endpoint and live adapter mode are required.');
    }
    if (typeof httpPost !== 'function') throw httpError(503, 'Certified eTIMS adapter not configured.');
  }
  const prior = invoice.etims || {};
  if (prior.claimId || !((prior.status === 'not_submitted' && prior.cuInvoiceNumber === '') ||
      (['simulated', 'submitted'].includes(prior.status) && /^SBX-/.test(prior.cuInvoiceNumber || '')))) {
    throw httpError(409, 'Invoice already submitted or requires provider reconciliation.');
  }
  const customer = await Customer.findOne({ _id: invoice.customer, tenantId }).select('name').lean();
  if (!customer) throw httpError(409, 'Invoice customer could not be confirmed.');
  const payload = buildEtimsInvoicePayload({ tenant, customer, invoice });
  const payloadDigest = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  const idempotencyKey = crypto.createHash('sha256').update('swiftbridge-etims-v1:' + invoice.tenantId + ':' + invoice._id).digest('hex');
  // Compare exact issued snapshot as well as the update timestamp.
  const snapshotFilter = {
    status: { $in: ['issued', 'partially_paid', 'paid', 'overdue'] },
    $expr: { $and: ['invoiceNumber', 'currency', 'issueDate', 'customer', 'subtotal',
      'discountTotal', 'taxTotal', 'total', 'taxBreakdown', 'lineItems'].map(key =>
      ({ $eq: ['$' + key, { $literal: invoice[key] }] })) },
  };
  const selector = { _id: invoice._id, tenantId, updatedAt: invoice.updatedAt, ...eligibleState, ...snapshotFilter };
  const resultWith = etims => ({
    invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber,
    etimsMode: tp.etimsMode, simulated, taxBreakdown: invoice.taxBreakdown, etims, payload,
  });

  if (simulated) {
    const etims = {
      status: 'simulated', cuInvoiceNumber: 'SBX-' + (tp.etimsBranchId || '00') + '-' + payloadDigest.slice(0, 10).toUpperCase(),
      receiptSignature: '', qrUrl: '', submittedAt: null, lastError: '',
    };
    const write = await Invoice.updateOne(selector, { $set: { etims } }, durableWrite);
    if (write.matchedCount !== 1) throw httpError(409, 'Invoice changed; reload before simulation.');
    return resultWith(etims);
  }

  // Configuration errors precede durable claim and external side effects.
  const apiKey = tp.etimsApiKey ? decryptField(tp.etimsApiKey) : '';
  const claimId = crypto.randomUUID();
  const started = new Date();
  const claimed = await Invoice.updateOne(selector, { $set: {
    etims: { status: 'submitting', claimId, claimStartedAt: started,
      idempotencyKey, payloadDigest, lastError: '' },
    updatedAt: started,
  } }, { ...durableWrite, timestamps: false });
  if (claimed.matchedCount !== 1) throw httpError(409, 'Invoice changed or another submission already claimed it.');
  const owned = { _id: invoice._id, tenantId, 'etims.status': 'submitting', 'etims.claimId': claimId };
  const markUncertain = async (evidence = {}) => {
    const fields = { 'etims.status': 'reconciliation_required', 'etims.lastError': reconciliationMessage };
    for (const [key, value] of Object.entries(evidence)) fields['etims.' + key] = value;
    await Invoice.updateOne(owned, { $set: fields }, durableWrite);
  };

  let evidence;
  try {
    const res = await httpPost(tp.etimsEndpoint, {
      headers: {
        'Idempotency-Key': idempotencyKey,
        ...(apiKey ? { Authorization: 'Bearer ' + apiKey, 'X-API-Key': apiKey } : {}),
      },
      body: payload,
      signal: AbortSignal.timeout(15000),
    });
    const receipt = res?.data?.rcptNo ?? res?.cuInvoiceNumber;
    const signature = res?.data?.rcptSign ?? res?.receiptSignature;
    const validReceipt = typeof receipt === 'number'
      ? Number.isSafeInteger(receipt) && receipt > 0
      : typeof receipt === 'string' && receipt.trim() && receipt.trim().length <= 256 && !/^SBX-/i.test(receipt.trim());
    if (String(res?.resultCd || '') !== '000' || !validReceipt ||
        typeof signature !== 'string' || !signature.trim() || signature.trim().length > 2048) throw new Error('Unconfirmed acknowledgement');
    // Unverified URL fields are deliberately not persisted.
    evidence = { cuInvoiceNumber: String(receipt).trim(), receiptSignature: signature.trim(), acknowledgedAt: new Date() };
  } catch {
    try { await markUncertain(); } catch { /* durable claim remains blocked even if write fails */ }
    throw httpError(502, reconciliationMessage);
  }

  const etims = { status: 'submitted', claimId, claimStartedAt: started, idempotencyKey, payloadDigest,
    ...evidence, qrUrl: '', submittedAt: evidence.acknowledgedAt, lastError: '' };
  try {
    const saved = await Invoice.updateOne({ ...owned, updatedAt: started, ...snapshotFilter }, { $set: { etims } }, durableWrite);
    if (saved.matchedCount === 1) return resultWith(etims);
    // Concurrent modification: retain acknowledgement without certifying invoice.
    await markUncertain(evidence);
  } catch {
    // No blind retry after an uncertain persistence response.
    try { await markUncertain(evidence); } catch { /* durable claim remains blocked */ }
  }
  throw httpError(502, reconciliationMessage);
}

async function generateVatReturnSummary({ tenantId, fromDate, toDate }) {
  const filter = {
    tenantId,
    status: { $in: ['issued', 'partially_paid', 'paid', 'overdue'] },
  };
  if (fromDate || toDate) {
    filter.issueDate = {};
    if (fromDate) filter.issueDate.$gte = new Date(fromDate);
    if (toDate) filter.issueDate.$lte = new Date(toDate);
  }

  const invoices = await Invoice.find(filter)
    .select('invoiceNumber issueDate subtotal taxTotal total taxBreakdown etims status')
    .lean();

  let taxableSales = 0;
  let exemptSales = 0;
  let outputVat = 0;
  let grossSales = 0;
  let etimsSubmittedCount = 0;
  let etimsSimulatedCount = 0;
  let etimsReconciliationRequiredCount = 0;
  let etimsInFlightCount = 0;
  let etimsLegacyUnverifiedCount = 0;

  for (const inv of invoices) {
    const vat = Number(inv.taxTotal || 0);
    const total = Number(inv.total || 0);
    const taxable =
      inv.taxBreakdown?.taxableAmount !== undefined && inv.taxBreakdown.taxableAmount > 0
        ? Number(inv.taxBreakdown.taxableAmount)
        : Math.max(0, total - vat);

    grossSales += total;
    outputVat += vat;
    if (vat > 0) taxableSales += taxable;
    else exemptSales += total;

    const isSimulation = inv.etims?.status === 'simulated' || String(inv.etims?.cuInvoiceNumber || '').startsWith('SBX-');
    if (isSimulation) etimsSimulatedCount += 1;
    else if (inv.etims?.status === 'submitting') etimsInFlightCount += 1;
    else if (['failed', 'reconciliation_required'].includes(inv.etims?.status)) etimsReconciliationRequiredCount += 1;
    else if (inv.etims?.status === 'submitted') {
      if (inv.etims.claimId && inv.etims.acknowledgedAt && inv.etims.cuInvoiceNumber &&
          inv.etims.receiptSignature) etimsSubmittedCount += 1;
      else etimsLegacyUnverifiedCount += 1;
    }
  }

  return {
    period: { fromDate: fromDate || null, toDate: toDate || null },
    invoiceCount: invoices.length,
    etimsSubmittedCount,
    etimsSimulatedCount,
    etimsReconciliationRequiredCount,
    etimsInFlightCount,
    etimsLegacyUnverifiedCount,
    etimsPendingCount: invoices.length - etimsSubmittedCount,
    taxableSales: round2(taxableSales),
    exemptSales: round2(exemptSales),
    outputVat: round2(outputVat),
    grossSales: round2(grossSales),
  };
}

module.exports = {
  round2,
  isValidKraPin,
  computeVatBreakdown,
  buildEtimsInvoicePayload,
  submitInvoiceToEtims,
  generateVatReturnSummary,
};
