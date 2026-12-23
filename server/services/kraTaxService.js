'use strict';

const crypto = require('crypto');
const Tenant = require('../models/Tenant');
const Invoice = require('../models/Invoice');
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
  const breakdown = computeVatBreakdown({
    amount: invoice.total,
    vatEnabled: Boolean(tp.vatEnabled),
    vatRatePercent: tp.vatRatePercent ?? 16,
    pricingMode: tp.pricingMode || 'inclusive',
  });

  const lineItems = Array.isArray(invoice.lineItems) && invoice.lineItems.length
    ? invoice.lineItems
    : [{ description: 'Internet Service', quantity: 1, unitPrice: invoice.total, amount: invoice.total }];

  return {
    tin: tp.kraPin || '',
    bhfId: tp.etimsBranchId || '00',
    invcNo: invoice.invoiceNumber || String(invoice._id),
    custTin: customer?.kraPin || '',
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
      const itemBreakdown = computeVatBreakdown({
        amount: item.amount ?? Number(item.unitPrice || 0) * Number(item.quantity || 1),
        vatEnabled: Boolean(tp.vatEnabled),
        vatRatePercent: tp.vatRatePercent ?? 16,
        pricingMode: tp.pricingMode || 'inclusive',
      });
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

async function defaultEtimsPost(url, { headers, body }) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let parsed = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // plain text
  }
  if (!response.ok) {
    throw httpError(response.status, `eTIMS HTTP ${response.status}: ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`);
  }
  return parsed;
}

async function submitInvoiceToEtims({ tenantId, invoiceId, httpPost = defaultEtimsPost }) {
  const [tenant, invoice] = await Promise.all([
    Tenant.findById(tenantId).select('+taxProfile.etimsApiKey').lean(),
    Invoice.findOne({ _id: invoiceId, tenantId }).populate('customer'),
  ]);
  if (!tenant) throw httpError(404, 'Tenant not found.');
  if (!invoice) throw httpError(404, 'Invoice not found.');

  const tp = tenant.taxProfile || {};
  if (!tp.etimsEnabled) {
    throw httpError(400, 'KRA eTIMS is not enabled for this tenant.');
  }
  if (!isValidKraPin(tp.kraPin)) {
    throw httpError(400, 'Tenant KRA PIN is missing or invalid (expected format e.g. P051234567X).');
  }
  const simulated = tp.etimsMode === 'sandbox';
  if (!simulated && !String(tp.etimsEndpoint || '').trim()) {
    throw httpError(400, 'A live eTIMS endpoint is required outside sandbox mode.');
  }
  if (!simulated && invoice.etims?.status === 'submitted' && !String(invoice.etims.cuInvoiceNumber || '').startsWith('SBX-')) {
    throw httpError(409, 'Invoice already submitted. Reconcile its provider receipt before submitting again.');
  }

  const payload = buildEtimsInvoicePayload({
    tenant,
    customer: invoice.customer,
    invoice,
  });

  const breakdown = computeVatBreakdown({
    amount: invoice.total,
    vatEnabled: Boolean(tp.vatEnabled),
    vatRatePercent: tp.vatRatePercent ?? 16,
    pricingMode: tp.pricingMode || 'inclusive',
  });

  let cuInvoiceNumber = '';
  let receiptSignature = '';
  let qrUrl = '';

  if (simulated) {
    const hash = crypto
      .createHash('sha256')
      .update(`${tp.kraPin}|${payload.invcNo}|${payload.totAmt}`)
      .digest('hex')
      .toUpperCase();
    cuInvoiceNumber = `SBX-${tp.etimsBranchId || '00'}-${hash.slice(0, 10)}`;
    receiptSignature = hash.slice(0, 16);
    // A local simulation is not a provider-verifiable receipt.
    qrUrl = '';
  } else {
    const apiKey = tp.etimsApiKey ? decryptField(tp.etimsApiKey) : '';
    const res = await httpPost(tp.etimsEndpoint, {
      headers: {
        ...(apiKey ? { Authorization: `Bearer ${apiKey}`, 'X-API-Key': apiKey } : {}),
      },
      body: payload,
    });
    if (String(res?.resultCd || '') !== '000') {
      throw httpError(502, 'eTIMS did not acknowledge success. Reconcile provider status before retrying.');
    }
    const receipt = res?.data?.rcptNo ?? res?.cuInvoiceNumber;
    const signature = res?.data?.rcptSign ?? res?.receiptSignature;
    const validReceipt = (typeof receipt === 'string' && receipt.trim()) ||
      (typeof receipt === 'number' && Number.isSafeInteger(receipt) && receipt > 0);
    if (!validReceipt || typeof signature !== 'string' || !signature.trim()) {
      throw httpError(502, 'eTIMS acknowledgement is missing a receipt number or signature. Reconcile provider status before retrying.');
    }
    cuInvoiceNumber = String(receipt).trim();
    receiptSignature = signature.trim();
    qrUrl =
      res?.data?.qrUrl ||
      `https://etims.kra.go.ke/common/link/etims/receipt/indexEtimsReceiptData?Data=${encodeURIComponent(
        `${tp.kraPin}${tp.etimsBranchId || '00'}${receiptSignature}`
      )}`;
  }

  invoice.subtotal = breakdown.taxableAmount;
  invoice.taxTotal = breakdown.vatAmount;
  invoice.total = breakdown.grossTotal;
  invoice.taxBreakdown = {
    taxableAmount: breakdown.taxableAmount,
    vatRatePercent: breakdown.vatRatePercent,
    pricingMode: breakdown.pricingMode,
    supplierKraPin: tp.kraPin,
    customerKraPin: invoice.customer?.kraPin || '',
  };
  invoice.etims = {
    status: simulated ? 'simulated' : 'submitted',
    cuInvoiceNumber,
    receiptSignature,
    qrUrl,
    submittedAt: simulated ? null : new Date(),
    lastError: '',
  };
  await invoice.save();

  return {
    invoiceId: invoice._id,
    invoiceNumber: invoice.invoiceNumber,
    etimsMode: tp.etimsMode,
    simulated,
    taxBreakdown: invoice.taxBreakdown,
    etims: invoice.etims,
    payload,
  };
}

async function generateVatReturnSummary({ tenantId, fromDate, toDate }) {
  const filter = {
    tenantId,
    status: { $ne: 'voided' },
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
    else if (inv.etims?.status === 'submitted') etimsSubmittedCount += 1;
  }

  return {
    period: { fromDate: fromDate || null, toDate: toDate || null },
    invoiceCount: invoices.length,
    etimsSubmittedCount,
    etimsSimulatedCount,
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
