'use strict';

const express = require('express');
const router = express.Router();
const { requireRole } = require('../middleware/requireRole');
const Tenant = require('../models/Tenant');
const {
  isValidKraPin,
  computeVatBreakdown,
  submitInvoiceToEtims,
  generateVatReturnSummary,
} = require('../services/kraTaxService');

router.use(requireRole('owner', 'admin'));

function sendErr(res, err, fallback = 'Tax compliance request failed') {
  return res.status(err?.statusCode || 500).json({ error: err?.message || fallback });
}

router.get('/profile', async (req, res) => {
  try {
    const tenant = await Tenant.findById(req.tenantId).select('+taxProfile.etimsApiKey').lean();
    const tp = tenant?.taxProfile || {};
    return res.json({
      taxProfile: {
        kraPin: tp.kraPin || '',
        vatEnabled: tp.vatEnabled === true,
        vatRatePercent: tp.vatRatePercent ?? 16,
        pricingMode: tp.pricingMode || 'inclusive',
        etimsEnabled: tp.etimsEnabled === true,
        etimsMode: tp.etimsMode || 'sandbox',
        etimsEndpoint: tp.etimsEndpoint || '',
        etimsBranchId: tp.etimsBranchId || '00',
        etimsDeviceSerial: tp.etimsDeviceSerial || '',
        etimsApiKeyConfigured: Boolean(tp.etimsApiKey),
      },
    });
  } catch (err) {
    return sendErr(res, err, 'Failed to load tax profile');
  }
});

router.put('/profile', async (req, res) => {
  try {
    const body = req.body || {};
    const kraPin = String(body.kraPin || '').trim().toUpperCase();
    if (kraPin && !isValidKraPin(kraPin)) {
      return res.status(400).json({ error: 'Invalid KRA PIN format (expected e.g. P051234567X).' });
    }

    const update = {
      'taxProfile.kraPin': kraPin,
      'taxProfile.vatEnabled': Boolean(body.vatEnabled),
      'taxProfile.vatRatePercent': Math.min(100, Math.max(0, Number(body.vatRatePercent ?? 16))),
      'taxProfile.pricingMode': body.pricingMode === 'exclusive' ? 'exclusive' : 'inclusive',
      'taxProfile.etimsEnabled': Boolean(body.etimsEnabled),
      'taxProfile.etimsMode': ['sandbox', 'oscu', 'vscu'].includes(body.etimsMode)
        ? body.etimsMode
        : 'sandbox',
      'taxProfile.etimsEndpoint': String(body.etimsEndpoint || '').trim().slice(0, 500),
      'taxProfile.etimsBranchId': String(body.etimsBranchId || '00').trim().slice(0, 10),
      'taxProfile.etimsDeviceSerial': String(body.etimsDeviceSerial || '').trim().slice(0, 64),
    };
    if (typeof body.etimsApiKey === 'string' && body.etimsApiKey.trim()) {
      update['taxProfile.etimsApiKey'] = body.etimsApiKey.trim();
    }

    const updated = await Tenant.findByIdAndUpdate(
      req.tenantId,
      { $set: update },
      { new: true, runValidators: true }
    )
      .select('+taxProfile.etimsApiKey')
      .lean();

    const tp = updated?.taxProfile || {};
    return res.json({
      ok: true,
      taxProfile: {
        kraPin: tp.kraPin || '',
        vatEnabled: tp.vatEnabled === true,
        vatRatePercent: tp.vatRatePercent ?? 16,
        pricingMode: tp.pricingMode || 'inclusive',
        etimsEnabled: tp.etimsEnabled === true,
        etimsMode: tp.etimsMode || 'sandbox',
        etimsEndpoint: tp.etimsEndpoint || '',
        etimsBranchId: tp.etimsBranchId || '00',
        etimsDeviceSerial: tp.etimsDeviceSerial || '',
        etimsApiKeyConfigured: Boolean(tp.etimsApiKey),
      },
    });
  } catch (err) {
    return sendErr(res, err, 'Failed to save tax profile');
  }
});

router.post('/calculate', (req, res) => {
  const result = computeVatBreakdown({
    amount: req.body?.amount,
    vatEnabled: req.body?.vatEnabled !== false,
    vatRatePercent: req.body?.vatRatePercent ?? 16,
    pricingMode: req.body?.pricingMode || 'inclusive',
  });
  return res.json(result);
});

router.post('/invoices/:id/etims/submit', async (req, res) => {
  try {
    const result = await submitInvoiceToEtims({
      tenantId: req.tenantId,
      invoiceId: req.params.id,
    });
    return res.json({ ok: true, ...result });
  } catch (err) {
    return sendErr(res, err, 'eTIMS submission failed');
  }
});

router.get('/summary', async (req, res) => {
  try {
    const summary = await generateVatReturnSummary({
      tenantId: req.tenantId,
      fromDate: req.query.fromDate,
      toDate: req.query.toDate,
    });
    return res.json({ summary });
  } catch (err) {
    return sendErr(res, err, 'Failed to build VAT return summary');
  }
});

module.exports = router;
