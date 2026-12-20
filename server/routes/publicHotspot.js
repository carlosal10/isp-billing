'use strict';

const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const HotspotPlan = require('../models/HotspotPlan');
const HotspotAccess = require('../models/HotspotAccess');
const PaymentConfig = require('../models/PaymentConfig');
const PromoCode = require('../models/PromoCode');
const { decryptPaymentConfig, decryptField } = require('../security/fieldEncryption');
const { paymentInitiationLimiter } = require('../middleware/riskRateLimits');
const { sendSTKPush } = require('../utils/stkPush');
const {
  resolvePublicTenant,
  normalizeTenantSlug,
  normalizeMac,
  parseDurationMs,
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
    const plans = await HotspotPlan.find({
      tenantId: tenant._id,
      isActive: { $ne: false },
    })
      .sort({ planPrice: 1, createdAt: -1 })
      .lean();

    return res.json({
      tenant: publicBranding(tenant),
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
    const { code, mac, phone } = req.body || {};
    const result = await redeemVoucher({
      tenantId: tenant._id,
      code,
      macAddress: mac,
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
router.post('/:tenantSlug/checkout/stk', paymentInitiationLimiter, async (req, res) => {
  try {
    const tenant = await resolvePublicTenant(req.params.tenantSlug);
    const { planId, phone, mac, promoCode } = req.body || {};

    const msisdn = normalizePhone(phone);
    if (!msisdn) {
      return res.status(400).json({ error: 'Enter a valid Kenyan mobile number (07XXXXXXXX or 2547XXXXXXXX).' });
    }

    const plan = await HotspotPlan.findOne({
      _id: planId,
      tenantId: tenant._id,
      isActive: { $ne: false },
    }).lean();
    if (!plan) return res.status(404).json({ error: 'Selected hotspot plan not found.' });

    let finalAmount = Number(plan.planPrice || 0);
    let appliedPromo = null;
    if (promoCode) {
      const promoResult = await validateAndApplyPromo({
        tenantId: tenant._id,
        code: promoCode,
        planId: plan._id,
        amount: finalAmount,
      });
      finalAmount = promoResult.finalAmount;
      appliedPromo = promoResult.promo;
    }

    const username = `HS${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const password = crypto.randomBytes(4).toString('hex').toUpperCase();
    const expiresAt = new Date(Date.now() + parseDurationMs(plan.planDuration));
    const cleanMac = normalizeMac(mac);

    // Free plan or 100% promo discount grants immediate access
    if (finalAmount <= 0) {
      if (appliedPromo) {
        await PromoCode.updateOne({ _id: appliedPromo._id }, { $inc: { usedCount: 1 } });
      }
      const access = await HotspotAccess.create({
        tenantId: tenant._id,
        phone: msisdn,
        macAddress: cleanMac || null,
        planId: plan._id,
        promoCode: appliedPromo?.code || null,
        username,
        passwordEncrypted: password,
        amountPaid: 0,
        deviceLimit: plan.deviceLimit ?? 1,
        status: 'active',
        expiresAt,
      });
      return res.json({
        ok: true,
        status: 'active',
        accessId: access._id,
        username,
        password,
        expiresAt,
        plan: { name: plan.planName, duration: plan.planDuration, speed: plan.planSpeed },
      });
    }

    const storedConfig = await PaymentConfig.findOne({
      ispId: String(tenant._id),
      provider: 'mpesa',
    }).lean();
    const cfg = decryptPaymentConfig(storedConfig);

    const payMethod = cfg?.payMethod === 'buygoods' ? 'buygoods' : 'paybill';
    const environment = cfg?.environment === 'production' ? 'production' : 'sandbox';
    const shortcode =
      payMethod === 'buygoods'
        ? cfg?.buyGoodsTill || process.env.MPESA_TILL
        : cfg?.paybillShortcode || process.env.MPESA_SHORTCODE;
    const passkey =
      payMethod === 'buygoods'
        ? cfg?.buyGoodsPasskey || process.env.MPESA_TILL_PASSKEY
        : cfg?.paybillPasskey || process.env.MPESA_PASSKEY;
    const consumerKey = cfg?.consumerKey || process.env.MPESA_CONSUMER_KEY;
    const consumerSecret = cfg?.consumerSecret || process.env.MPESA_CONSUMER_SECRET;

    if (!shortcode || !passkey || !consumerKey || !consumerSecret) {
      return res.status(400).json({ error: 'M-Pesa is not configured for this hotspot.' });
    }

    const stk = await sendSTKPush({
      phone: msisdn,
      amount: finalAmount,
      accountReference: `HS-${plan.planName}`.replace(/[^A-Za-z0-9-]/g, '').slice(0, 12),
      transactionDesc: `${plan.planName} Wi-Fi`.slice(0, 13),
      config: {
        consumerKey,
        consumerSecret,
        shortcode,
        passkey,
        payMethod,
        environment,
        callbackUrl: cfg?.callbackUrl,
      },
    });

    if (appliedPromo) {
      await PromoCode.updateOne({ _id: appliedPromo._id }, { $inc: { usedCount: 1 } });
    }

    const access = await HotspotAccess.create({
      tenantId: tenant._id,
      phone: msisdn,
      macAddress: cleanMac || null,
      planId: plan._id,
      promoCode: appliedPromo?.code || null,
      username,
      passwordEncrypted: password,
      checkoutRequestId: stk?.CheckoutRequestID || null,
      amountPaid: finalAmount,
      deviceLimit: plan.deviceLimit ?? 1,
      status: 'pending',
      expiresAt,
    });

    return res.json({
      ok: true,
      status: 'pending',
      accessId: access._id,
      checkoutRequestId: stk?.CheckoutRequestID || null,
      amount: finalAmount,
      message: stk?.CustomerMessage || 'Check your phone to complete the M-Pesa payment.',
    });
  } catch (err) {
    return sendErr(res, err, 'Failed to initiate M-Pesa STK checkout');
  }
});

// GET /api/public/hotspot/:tenantSlug/checkout/:accessId/status
router.get('/:tenantSlug/checkout/:accessId/status', async (req, res) => {
  try {
    const tenant = await resolvePublicTenant(req.params.tenantSlug);
    const access = await HotspotAccess.findOne({
      _id: req.params.accessId,
      tenantId: tenant._id,
    })
      .select('+passwordEncrypted')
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

    if (access.status === 'active') {
      response.username = access.username;
      response.password = access.passwordEncrypted ? decryptField(access.passwordEncrypted) : null;
    }

    return res.json(response);
  } catch (err) {
    return sendErr(res, err, 'Failed to check hotspot payment status');
  }
});

module.exports = router;
