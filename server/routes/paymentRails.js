'use strict';

const express = require('express');
const router = express.Router();
const { requireRole } = require('../middleware/requireRole');
const { paymentInitiationLimiter } = require('../middleware/riskRateLimits');
const {
  loadProviderConfig,
  initiateAirtelMoneyCollection,
  initiateKopoKopoStk,
  initiatePaystackCheckout,
  initiatePesapalOrder,
  initiateFlutterwaveCheckout,
  initiateMpesaReversal,
} = require('../services/paymentRailsService');

router.use(requireRole('owner', 'admin'));

function sendErr(res, err, fallback = 'Payment rail request failed') {
  return res.status(err?.statusCode || 500).json({ error: err?.message || fallback });
}

router.post('/initiate', paymentInitiationLimiter, async (req, res) => {
  try {
    const provider = String(req.body?.provider || '').trim().toLowerCase();
    const amount = Number(req.body?.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: 'Amount must be greater than zero.' });
    }

    const config = await loadProviderConfig(req.tenantId, provider);
    if(config.environment!=='sandbox'||process.env.PAYMENT_RAILS_SANDBOX_ENABLED!=='true')return res.status(503).json({error:'This rail requires sandbox reconciliation acceptance before live checkout'});
    let result;
    if (provider === 'airtel_money') {
      result = await initiateAirtelMoneyCollection({
        config,
        phone: req.body?.phone,
        amount,
        reference: req.body?.reference,
      });
    } else if (provider === 'kopokopo') {
      result = await initiateKopoKopoStk({
        config,
        phone: req.body?.phone,
        amount,
        reference: req.body?.reference,
        firstName: req.body?.firstName,
        lastName: req.body?.lastName,
      });
    } else if (provider === 'paystack') {
      result = await initiatePaystackCheckout({
        config,
        email: req.body?.email,
        amount,
        reference: req.body?.reference,
      });
    } else if (provider === 'pesapal') {
      result = await initiatePesapalOrder({
        config,
        email: req.body?.email,
        phone: req.body?.phone,
        amount,
        reference: req.body?.reference,
        description: req.body?.description,
      });
    } else if (provider === 'flutterwave') {
      result = await initiateFlutterwaveCheckout({
        config,
        email: req.body?.email,
        phone: req.body?.phone,
        name: req.body?.name,
        amount,
        reference: req.body?.reference,
      });
    } else {
      return res.status(400).json({ error: `Unsupported payment rail "${provider}".` });
    }

    return res.status(201).json({ ok: true, ...result });
  } catch (err) {
    return sendErr(res, err, 'Payment initiation failed');
  }
});

router.post('/mpesa/reversal', paymentInitiationLimiter, async (req, res) => {
  return res.status(503).json({error:'Provider reversal requires an independently verified original ledger transaction and settlement workflow'});

});

module.exports = router;
