'use strict';

const express = require('express');
const router = express.Router();
const requireRole = require('../middleware/requireRole');
const PromoCode = require('../models/PromoCode');
const Tenant = require('../models/Tenant');
const { buildBaseUrl } = require('../utils/env');
const {
  createVoucherBatch,
  voucherProvisioningEnabled,
  listVoucherBatches,
  getVoucherBatchDetail,
  revokeVoucherBatch,
  revokeVoucher,
  exportBatchCsv,
  renderPrintableCardsHtml,
  generateMikrotikCaptiveBundle,
} = require('../services/hotspotVoucherService');

function sendErr(res, err, fallback = 'Request failed') {
  const code = err?.statusCode || (err?.code === 11000 ? 409 : 500);
  const message =
    err?.code === 11000
      ? 'A record with that code already exists.'
      : err?.message || fallback;
  return res.status(code).json({ error: message });
}

// --- Voucher Batches ---
router.get('/batches', async (req, res) => {
  try {
    const batches = await listVoucherBatches({ tenantId: req.tenantId });
    return res.json({ batches,provisioningEnabled:voucherProvisioningEnabled() });
  } catch (err) {
    return sendErr(res, err, 'Failed to list voucher batches');
  }
});

router.post('/batches', requireRole('owner', 'admin'), async (req, res) => {
  try {
    if(!voucherProvisioningEnabled())return res.status(503).json({error:'Voucher issuance is disabled pending device acceptance.'});
    if(String(req.body?.requestId||'').startsWith('purchase_'))return res.status(400).json({error:'Reserved request identifier.'});
    if(req.body?.resellerId)return res.status(400).json({error:'Use the reseller purchase workflow to issue reseller vouchers.'});
    res.setHeader('Cache-Control','no-store');
    const result = await createVoucherBatch({
      tenantId: req.tenantId,
      name: req.body?.name,
      planId: req.body?.planId,
      quantity: req.body?.quantity,
      prefix: req.body?.prefix,
      codeLength: req.body?.codeLength,
      expiresAt: req.body?.expiresAt,
      resellerId: req.body?.resellerId,
      requestId: req.body?.requestId,
      createdBy: req.user?.sub || req.user?.email || null,
    });
    return res.status(201).json(result);
  } catch (err) {
    return sendErr(res, err, 'Failed to create voucher batch');
  }
});

router.get('/batches/:id', requireRole('owner','admin'), async (req, res) => {
  try {
    res.setHeader('Cache-Control','no-store');
    const detail = await getVoucherBatchDetail({
      tenantId: req.tenantId,
      batchId: req.params.id,
    });
    return res.json(detail);
  } catch (err) {
    return sendErr(res, err, 'Failed to load voucher batch');
  }
});

router.post('/batches/:id/revoke', requireRole('owner', 'admin'), async (req, res) => {
  try {
    const result = await revokeVoucherBatch({
      tenantId: req.tenantId,
      batchId: req.params.id,
    });
    return res.json(result);
  } catch (err) {
    return sendErr(res, err, 'Failed to revoke voucher batch');
  }
});

router.get('/batches/:id/export.csv', requireRole('owner','admin'), async (req, res) => {
  try {
    res.setHeader('Cache-Control','no-store');
    const { filename, csv } = await exportBatchCsv({
      tenantId: req.tenantId,
      batchId: req.params.id,
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(csv);
  } catch (err) {
    return sendErr(res, err, 'Failed to export voucher CSV');
  }
});

router.get('/batches/:id/cards', requireRole('owner','admin'), async (req, res) => {
  try {
    res.setHeader('Cache-Control','no-store');
    const [{ batch, vouchers }, tenant] = await Promise.all([
      getVoucherBatchDetail({ tenantId: req.tenantId, batchId: req.params.id }),
      Tenant.findById(req.tenantId).lean(),
    ]);
    const html = renderPrintableCardsHtml({ tenant, batch, vouchers });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  } catch (err) {
    return sendErr(res, err, 'Failed to render printable voucher cards');
  }
});

router.post('/:id/revoke', requireRole('owner', 'admin'), async (req, res) => {
  try {
    const voucher = await revokeVoucher({
      tenantId: req.tenantId,
      voucherId: req.params.id,
    });
    return res.json({ voucher });
  } catch (err) {
    return sendErr(res, err, 'Failed to revoke voucher');
  }
});

// --- Promo Codes ---
router.get('/promos', async (req, res) => {
  try {
    const promos = await PromoCode.find({ tenantId: req.tenantId })
      .sort({ createdAt: -1 })
      .lean();
    return res.json({ promos });
  } catch (err) {
    return sendErr(res, err, 'Failed to load promo codes');
  }
});

router.post('/promos', requireRole('owner', 'admin'), async (req, res) => {
  try {
    const code = String(req.body?.code || '').trim().toUpperCase();
    const discountType = req.body?.discountType === 'fixed' ? 'fixed' : 'percent';
    const discountValue = Number(req.body?.discountValue);
    if (!code) return res.status(400).json({ error: 'Promo code is required.' });
    if (!Number.isFinite(discountValue) || discountValue <= 0) {
      return res.status(400).json({ error: 'Discount value must be greater than zero.' });
    }
    if (discountType === 'percent' && discountValue > 100) {
      return res.status(400).json({ error: 'Percentage discount cannot exceed 100%.' });
    }

    const promo = await PromoCode.create({
      tenantId: req.tenantId,
      code,
      description: String(req.body?.description || '').trim(),
      discountType,
      discountValue,
      maxUses: Math.max(0, Number(req.body?.maxUses || 0)),
      minAmount: Math.max(0, Number(req.body?.minAmount || 0)),
      planIds: Array.isArray(req.body?.planIds) ? req.body.planIds : [],
      validFrom: req.body?.validFrom ? new Date(req.body.validFrom) : null,
      validUntil: req.body?.validUntil ? new Date(req.body.validUntil) : null,
      isActive: req.body?.isActive !== false,
    });
    return res.status(201).json({ promo });
  } catch (err) {
    return sendErr(res, err, 'Failed to create promo code');
  }
});

router.patch('/promos/:id', requireRole('owner', 'admin'), async (req, res) => {
  try {
    const patch = {};
    if (req.body?.description !== undefined) patch.description = String(req.body.description).trim();
    if (req.body?.isActive !== undefined) patch.isActive = Boolean(req.body.isActive);
    if (req.body?.maxUses !== undefined) patch.maxUses = Math.max(0, Number(req.body.maxUses || 0));
    if (req.body?.validUntil !== undefined) {
      patch.validUntil = req.body.validUntil ? new Date(req.body.validUntil) : null;
    }

    const promo = await PromoCode.findOneAndUpdate(
      { _id: req.params.id, tenantId: req.tenantId },
      { $set: patch },
      { new: true, runValidators: true }
    ).lean();
    if (!promo) return res.status(404).json({ error: 'Promo code not found.' });
    return res.json({ promo });
  } catch (err) {
    return sendErr(res, err, 'Failed to update promo code');
  }
});

router.delete('/promos/:id', requireRole('owner', 'admin'), async (req, res) => {
  try {
    const deleted = await PromoCode.findOneAndDelete({
      _id: req.params.id,
      tenantId: req.tenantId,
    }).lean();
    if (!deleted) return res.status(404).json({ error: 'Promo code not found.' });
    return res.json({ deleted: true });
  } catch (err) {
    return sendErr(res, err, 'Failed to delete promo code');
  }
});

// --- MikroTik Captive Portal Kit ---
router.get('/captive-kit', requireRole('owner','admin'), async (req, res) => {
  try {
    const tenant = await Tenant.findById(req.tenantId).lean();
    if (!tenant) return res.status(404).json({ error: 'Tenant not found.' });

    const portalBaseUrl =
      String(req.query.portalBaseUrl || '').trim() ||
      buildBaseUrl() ||
      process.env.CLIENT_URL ||
      'https://app.swiftbridge.local';
    const extraHosts = String(req.query.extraHosts || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const bundle = generateMikrotikCaptiveBundle({
      tenant,
      portalBaseUrl,
      extraWalledGardenHosts: extraHosts,
    });
    return res.json(bundle);
  } catch (err) {
    return sendErr(res, err, 'Failed to generate MikroTik captive portal kit');
  }
});

module.exports = router;
