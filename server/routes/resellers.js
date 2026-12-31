'use strict';

const express = require('express');
const router = express.Router();
const requireRole = require('../middleware/requireRole');
const {
  createReseller,
  listResellers,
  updateReseller,
  topUpResellerFloat,
  purchaseVoucherBatchForReseller,
  listResellerLedger,
} = require('../services/resellerService');

router.use(requireRole('owner', 'admin'));

function sendErr(res, err, fallback = 'Reseller operation failed') {
  const code = err?.statusCode || (err?.code === 11000 ? 409 : 500);
  const message =
    err?.code === 11000
      ? 'A reseller with that code already exists.'
      : err?.message || fallback;
  return res.status(code).json({ error: message });
}

router.get('/', async (req, res) => {
  try {
    const resellers = await listResellers({ tenantId: req.tenantId });
    return res.json({ resellers });
  } catch (err) {
    return sendErr(res, err, 'Failed to list resellers');
  }
});

router.post('/', async (req, res) => {
  try {
    const reseller = await createReseller({
      ...req.body,
      tenantId: req.tenantId,
    });
    return res.status(201).json({ reseller });
  } catch (err) {
    return sendErr(res, err, 'Failed to create reseller');
  }
});

router.patch('/:id', async (req, res) => {
  try {
    const reseller = await updateReseller({
      tenantId: req.tenantId,
      resellerId: req.params.id,
      patch: req.body || {},
    });
    return res.json({ reseller });
  } catch (err) {
    return sendErr(res, err, 'Failed to update reseller');
  }
});

router.post('/:id/topup', async (req, res) => {
  try {
    const result = await topUpResellerFloat({
      tenantId: req.tenantId,
      resellerId: req.params.id,
      amount: req.body?.amount,
      reference: req.body?.reference,
      note: req.body?.note,
      actor: req.user?.email || req.user?.sub || null,
      requestId: req.body?.requestId,
    });
    return res.status(201).json(result);
  } catch (err) {
    return sendErr(res, err, 'Failed to top up reseller float');
  }
});

router.post('/:id/vouchers/purchase', async (req, res) => {
  try {
    if(!require('../services/hotspotVoucherService').voucherProvisioningEnabled())return res.status(503).json({error:'Voucher issuance is disabled pending device acceptance.'});
    const result = await purchaseVoucherBatchForReseller({
      tenantId: req.tenantId,
      resellerId: req.params.id,
      planId: req.body?.planId,
      quantity: req.body?.quantity,
      batchName: req.body?.batchName,
      prefix: req.body?.prefix,
      actor: req.user?.email || req.user?.sub || null,
      requestId: req.body?.requestId,
    });
    return res.status(201).json(result);
  } catch (err) {
    return sendErr(res, err, 'Failed to issue reseller voucher batch');
  }
});

router.get('/:id/ledger', async (req, res) => {
  try {
    const entries = await listResellerLedger({
      tenantId: req.tenantId,
      resellerId: req.params.id,
      limit: req.query.limit,
    });
    return res.json({ entries });
  } catch (err) {
    return sendErr(res, err, 'Failed to load reseller ledger');
  }
});

module.exports = router;
