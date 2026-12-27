'use strict';

const PaymentGatewayCorrelation = require('../models/PaymentGatewayCorrelation');

async function upsertStkCorrelation({
  tenantId,
  paymentId,
  customerId = null,
  planId = null,
  accountNumber = null,
  phoneNumber = null,
  amount = null,
  checkoutRequestId = null,
  merchantRequestId = null,
  source = null,
  callbackUrl = null,
}) {
  if (!tenantId || !paymentId) return null;
  if (!checkoutRequestId && !merchantRequestId) return null;

  const base = {
    provider: 'mpesa',
    kind: 'stk-push',
    tenantId,
    paymentId,
    customerId: customerId || null,
    planId: planId || null,
    accountNumber: accountNumber || null,
    phoneNumber: phoneNumber || null,
    amount: Number.isFinite(Number(amount)) ? Number(amount) : null,
    checkoutRequestId: checkoutRequestId || null,
    merchantRequestId: merchantRequestId || null,
    source: source || null,
    callbackUrl: callbackUrl || null,
  };

  // Never reassign a provider-issued correlation to a different payment,
  // customer or tenant. Both unique indexes arbitrate concurrent inserts.
  const selector = {provider:'mpesa',tenantId,paymentId,checkoutRequestId:checkoutRequestId||null,merchantRequestId:merchantRequestId||null};
  try{return await PaymentGatewayCorrelation.findOneAndUpdate(selector,{$setOnInsert:base},
    {returnDocument:'after',upsert:true,setDefaultsOnInsert:true});}
  catch(err){if(err?.code!==11000)throw err;const same=await PaymentGatewayCorrelation.findOne(selector);if(same)return same;throw err;}

}

async function findStkCorrelation({ checkoutRequestId = null, merchantRequestId = null }) {
  // A pair is resolved only if BOTH provider identifiers match the same
  // stored record; never fall through to a different merchant binding.
  if(checkoutRequestId&&merchantRequestId)return PaymentGatewayCorrelation.findOne({provider:'mpesa',checkoutRequestId,merchantRequestId}).lean();
  if(checkoutRequestId)return PaymentGatewayCorrelation.findOne({provider:'mpesa',checkoutRequestId}).lean();
  if(merchantRequestId)return PaymentGatewayCorrelation.findOne({provider:'mpesa',merchantRequestId}).lean();

  return null;
}

async function markStkCorrelationCallback({ correlationId = null, checkoutRequestId = null, merchantRequestId = null }) {
  const selector = correlationId
    ? { _id: correlationId }
    : checkoutRequestId
      ? { provider: 'mpesa', checkoutRequestId }
      : merchantRequestId
        ? { provider: 'mpesa', merchantRequestId }
        : null;

  if (!selector) return null;

  return PaymentGatewayCorrelation.findOneAndUpdate(
    selector,
    {
      $set: {
        consumedAt: new Date(),
        lastCallbackAt: new Date(),
      },
    },
    { new: true }
  ).lean();
}

module.exports = {
  upsertStkCorrelation,
  findStkCorrelation,
  markStkCorrelationCallback,
};
