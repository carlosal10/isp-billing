'use strict';

const express = require('express');
const router = express.Router();
const HotspotPlan = require('../models/HotspotPlan');
const HotspotAccess = require('../models/HotspotAccess');
const Router=require('../models/MikrotikConnection');
const mongoose=require('mongoose');
const { paymentInitiationLimiter } = require('../middleware/riskRateLimits');
const {
  resolvePublicTenant,
  normalizeTenantSlug,
  validateAndApplyPromo,
  redeemVoucher,
} = require('../services/hotspotVoucherService');

function normalizePhone(msisdn) {
  let s = String(msisdn || '').replace(/\D/g, '');
  if (/^0?[17]\d{8}$/.test(s)) s = `254${s.slice(-9)}`;
  if (!/^254[17]\d{8}$/.test(s)) return null;
  return s;
}

function publicBranding(tenant) {
  const b = tenant?.branding || {};
  return {
    name: tenant?.name || 'Wi-Fi Hotspot',
    slug: normalizeTenantSlug(tenant),
    logoUrl: b.logoUrl || '',
    primaryColor: b.primaryColor || '#0f766e',
    accentColor: b.accentColor || '#0284c7',
    supportPhone: b.supportPhone || '',
    supportWhatsapp: b.supportWhatsapp || '',
    supportEmail: b.supportEmail || '',
    portalWelcome: b.portalWelcome || 'Fast, reliable Wi-Fi access. Choose a plan or enter a voucher code.',
  };
}

function sendErr(res, err, fallback = 'Request failed') {
  const code = err?.statusCode || 500;
  return res.status(code).json({ error: err?.message || fallback });
}

// GET /api/public/hotspot/:tenantSlug/portal
router.get('/:tenantSlug/portal', async (req, res) => {
  try {
    const tenant = await resolvePublicTenant(req.params.tenantSlug);
    const routerId=typeof req.query.routerId==='string'?req.query.routerId:'';
    const hotspotServer=typeof req.query.hotspotServer==='string'?req.query.hotspotServer:'';
    const intendedSite=mongoose.isObjectIdOrHexString(routerId)&&!!hotspotServer&&hotspotServer.length<=128&&
      await Router.exists({_id:routerId,tenant:tenant._id});
    const plans = intendedSite?await HotspotPlan.find({
      tenantId: tenant._id, routerId, mikrotikServer:hotspotServer,
      isActive: { $ne: false },
    })
      .sort({ planPrice: 1, createdAt: -1 })
      .lean():[];

    return res.json({
      tenant: publicBranding(tenant),
      checkoutEnabled: false,
      voucherEnabled:Boolean(intendedSite&&plans.length&&require('../services/hotspotVoucherService').voucherActivationEnabled()),
      plans: plans.map((p) => ({
        _id: p._id,
        name: p.planName,
        price: p.planPrice,
        duration: p.planDuration,
        speed: p.planSpeed,
        description: p.description || '',
        deviceLimit: p.deviceLimit ?? 1,
        macBinding: p.macBinding !== false,
        dataCapMb: p.dataCapMb ?? 0,
      })),
    });
  } catch (err) {
    return sendErr(res, err, 'Failed to load hotspot portal');
  }
});

// POST /api/public/hotspot/:tenantSlug/promo/validate
router.post('/:tenantSlug/promo/validate', paymentInitiationLimiter, async (req, res) => {
  try {
    const tenant = await resolvePublicTenant(req.params.tenantSlug);
    const { code, planId } = req.body || {};
    const plan = await HotspotPlan.findOne({ _id: planId, tenantId: tenant._id }).lean();
    if (!plan) return res.status(404).json({ error: 'Selected plan not found.' });

    const result = await validateAndApplyPromo({
      tenantId: tenant._id,
      code,
      planId: plan._id,
      amount: plan.planPrice,
    });

    return res.json({
      valid: true,
      code: result.promo.code,
      discountType: result.promo.discountType,
      discountValue: result.promo.discountValue,
      baseAmount: result.baseAmount,
      discountAmount: result.discountAmount,
      finalAmount: result.finalAmount,
    });
  } catch (err) {
    return sendErr(res, err, 'Promo validation failed');
  }
});

// POST /api/public/hotspot/:tenantSlug/redeem
router.post('/:tenantSlug/redeem', paymentInitiationLimiter, async (req, res) => {
  try {
    const tenant = await resolvePublicTenant(req.params.tenantSlug);
    res.setHeader('Cache-Control','no-store');
    const { code, mac, phone, routerId, hotspotServer } = req.body || {};
    const result = await redeemVoucher({
      tenantId: tenant._id,
      code,
      macAddress: mac, routerId, hotspotServer,
      phone,
    });
    return res.json({
      ok: true,
      ...result,
    });
  } catch (err) {
    return sendErr(res, err, 'Voucher redemption failed');
  }
});

// POST /api/public/hotspot/:tenantSlug/checkout/stk
router.post('/:tenantSlug/checkout/stk', paymentInitiationLimiter, async (req,res)=>{
  try{
    await resolvePublicTenant(req.params.tenantSlug);
    // Do not charge or report active access without a verified payment-to-router
    // entitlement lifecycle. The voucher workflow remains independent.
    return res.status(503).json({error:'Hotspot checkout is not enabled. Use a voucher or contact your ISP.'});
  }catch(err){return sendErr(res,err,'Hotspot checkout unavailable');}
});

// GET /api/public/hotspot/:tenantSlug/checkout/:accessId/status
router.get('/:tenantSlug/checkout/:accessId/status', async (req, res) => {
  try {
    const tenant = await resolvePublicTenant(req.params.tenantSlug);
    const access = await HotspotAccess.findOne({
      _id: req.params.accessId,
      tenantId: tenant._id,
    })
      .populate('planId', 'planName planDuration planSpeed deviceLimit')
      .lean();

    if (!access) return res.status(404).json({ error: 'Checkout session not found.' });

    const response = {
      accessId: access._id,
      status: access.status,
      expiresAt: access.expiresAt,
      plan: access.planId
        ? {
            name: access.planId.planName,
            duration: access.planId.planDuration,
            speed: access.planId.planSpeed,
          }
        : null,
    };

    // This public status endpoint is not a credential-delivery channel.
    // An ObjectId and tenant slug are not a secure access capability.

    return res.json(response);
  } catch (err) {
    return sendErr(res, err, 'Failed to check hotspot payment status');
  }
});

module.exports = router;
