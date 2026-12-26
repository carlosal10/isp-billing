'use strict';

const crypto = require('crypto');
const PaymentConfig = require('../models/PaymentConfig');
const { decryptPaymentConfig } = require('../security/fieldEncryption');

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function normalizePhone(phone) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (/^0?[17]\d{8}$/.test(digits)) digits = `254${digits.slice(-9)}`;
  return digits;
}

async function defaultHttpJson(url, { method = 'POST', headers = {}, body } = {}) {
  const res = await fetch(url, {
    method,
    redirect:'error',
    signal:AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {
    // non-json response
  }
  if (!res.ok) {
    throw httpError(502, 'Payment gateway rejected request ('+res.status+')');
  }
  return data;
}

async function loadProviderConfig(tenantId, provider) {
  const doc = await PaymentConfig.findOne({ ispId: String(tenantId), provider }).lean();
  if (!doc) throw httpError(400, `Payment provider "${provider}" is not configured for this tenant.`);
  return decryptPaymentConfig(doc);
}

async function initiateAirtelMoneyCollection({
  config,
  phone,
  amount,
  reference,
  httpJson = defaultHttpJson,
}) {
  if (!config?.clientId || !config?.clientSecret) {
    throw httpError(400, 'Airtel Money clientId and clientSecret are required.');
  }
  const baseUrl =
    config.environment === 'production'
      ? 'https://openapi.airtel.africa'
      : 'https://openapiuat.airtel.africa';

  const auth = await httpJson(`${baseUrl}/auth/oauth2/token`, {
    body: {
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: 'client_credentials',
    },
  });
  const token = auth?.access_token;
  if (!token) throw httpError(502, 'Airtel Money OAuth did not return an access token.');

  const msisdn = normalizePhone(phone).replace(/^254/, '');
  const txId = `AM-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  const result = await httpJson(`${baseUrl}/merchant/v1/payments/`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Country': config.country || 'KE',
      'X-Currency': config.currency || 'KES',
    },
    body: {
      reference: String(reference || txId).slice(0, 32),
      subscriber: { country: config.country || 'KE', currency: config.currency || 'KES', msisdn },
      transaction: {
        amount: Number(amount),
        country: config.country || 'KE',
        currency: config.currency || 'KES',
        id: txId,
      },
    },
  });

  return { provider: 'airtel_money', transactionId: txId, response: result };
}

async function initiateKopoKopoStk({
  config,
  phone,
  amount,
  reference,
  firstName = 'Subscriber',
  lastName = 'ISP',
  httpJson = defaultHttpJson,
}) {
  if (!config?.clientId || !config?.clientSecret || !config?.tillNumber) {
    throw httpError(400, 'KopoKopo clientId, clientSecret, and tillNumber are required.');
  }
  const baseUrl =
    config.environment === 'production'
      ? 'https://api.kopokopo.com'
      : 'https://sandbox.kopokopo.com';

  const auth = await httpJson(`${baseUrl}/oauth/token`, {
    body: {
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: 'client_credentials',
    },
  });
  const token = auth?.access_token;
  if (!token) throw httpError(502, 'KopoKopo OAuth did not return an access token.');

  const result = await httpJson(`${baseUrl}/api/v1/incoming_payments`, {
    headers: { Authorization: `Bearer ${token}` },
    body: {
      payment_channel: 'M-PESA STK Push',
      till_number: config.tillNumber,
      subscriber: {
        first_name: firstName,
        last_name: lastName,
        phone_number: `+${normalizePhone(phone)}`,
      },
      amount: { currency: 'KES', value: String(amount) },
      metadata: { reference: String(reference || '') },
      _links: { callback_url: config.callbackUrl || '' },
    },
  });

  return { provider: 'kopokopo', response: result };
}

async function initiatePaystackCheckout({
  config,
  email,
  amount,
  reference,
  httpJson = defaultHttpJson,
}) {
  if (!config?.secretKey) throw httpError(400, 'Paystack secretKey is required.');
  if (!email) throw httpError(400, 'Customer email is required for Paystack checkout.');

  const result = await httpJson('https://api.paystack.co/transaction/initialize', {
    headers: { Authorization: `Bearer ${config.secretKey}` },
    body: {
      email,
      amount: Math.round(Number(amount) * 100), // Paystack expects minor units (cents/kobo)
      currency: config.currency || 'KES',
      reference: reference || `PS-${Date.now()}`,
      callback_url: config.callbackUrl || undefined,
    },
  });

  return {
    provider: 'paystack',
    authorizationUrl: result?.data?.authorization_url || null,
    reference: result?.data?.reference || reference,
    response: result,
  };
}

async function initiatePesapalOrder({
  config,
  email,
  phone,
  amount,
  reference,
  description = 'Internet Subscription',
  httpJson = defaultHttpJson,
}) {
  if (!config?.consumerKey || !config?.consumerSecret) {
    throw httpError(400, 'Pesapal consumerKey and consumerSecret are required.');
  }
  const baseUrl =
    config.environment === 'production'
      ? 'https://pay.pesapal.com/v3'
      : 'https://cybqa.pesapal.com/pesapalv3';

  const auth = await httpJson(`${baseUrl}/api/Auth/RequestToken`, {
    body: {
      consumer_key: config.consumerKey,
      consumer_secret: config.consumerSecret,
    },
  });
  const token = auth?.token;
  if (!token) throw httpError(502, 'Pesapal auth did not return a token.');

  const orderId = reference || `PP-${Date.now()}`;
  const result = await httpJson(`${baseUrl}/api/Transactions/SubmitOrderRequest`, {
    headers: { Authorization: `Bearer ${token}` },
    body: {
      id: orderId,
      currency: config.currency || 'KES',
      amount: Number(amount),
      description,
      callback_url: config.callbackUrl || '',
      billing_address: {
        email_address: email || '',
        phone_number: normalizePhone(phone),
        country_code: config.country || 'KE',
      },
    },
  });

  return {
    provider: 'pesapal',
    orderTrackingId: result?.order_tracking_id || null,
    redirectUrl: result?.redirect_url || null,
    response: result,
  };
}

async function initiateFlutterwaveCheckout({
  config,
  email,
  phone,
  name = 'Subscriber',
  amount,
  reference,
  httpJson = defaultHttpJson,
}) {
  if (!config?.secretKey) throw httpError(400, 'Flutterwave secretKey is required.');
  const txRef = reference || `FLW-${Date.now()}`;
  const result = await httpJson('https://api.flutterwave.com/v3/payments', {
    headers: { Authorization: `Bearer ${config.secretKey}` },
    body: {
      tx_ref: txRef,
      amount: Number(amount),
      currency: config.currency || 'KES',
      redirect_url: config.callbackUrl || '',
      customer: {
        email: email || `${normalizePhone(phone)}@subscriber.local`,
        phonenumber: normalizePhone(phone),
        name,
      },
    },
  });

  return {
    provider: 'flutterwave',
    txRef,
    paymentLink: result?.data?.link || null,
    response: result,
  };
}

async function initiateMpesaReversal({
  config,
  transactionId,
  amount,
  remarks = 'Customer refund',
  occasion = 'Billing refund',
  httpJson = defaultHttpJson,
}) {
  if (!config?.consumerKey || !config?.consumerSecret || !config?.initiatorName || !config?.securityCredential) {
    throw httpError(
      400,
      'M-Pesa reversal requires consumerKey, consumerSecret, initiatorName, and securityCredential.'
    );
  }
  const baseUrl =
    config.environment === 'production'
      ? 'https://api.safaricom.co.ke'
      : 'https://sandbox.safaricom.co.ke';

  const basic = Buffer.from(`${config.consumerKey}:${config.consumerSecret}`).toString('base64');
  const auth = await httpJson(`${baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
    method: 'GET',
    headers: { Authorization: `Basic ${basic}` },
  });
  const token = auth?.access_token;
  if (!token) throw httpError(502, 'Daraja OAuth did not return an access token.');

  const shortcode = config.paybillShortcode || config.buyGoodsTill;
  const result = await httpJson(`${baseUrl}/mpesa/reversal/v1/request`, {
    headers: { Authorization: `Bearer ${token}` },
    body: {
      Initiator: config.initiatorName,
      SecurityCredential: config.securityCredential,
      CommandID: 'TransactionReversal',
      TransactionID: String(transactionId),
      Amount: Number(amount),
      ReceiverParty: String(shortcode || ''),
      RecieverIdentifierType: '11',
      ResultURL: config.callbackUrl || '',
      QueueTimeOutURL: config.callbackUrl || '',
      Remarks: String(remarks).slice(0, 100),
      Occasion: String(occasion).slice(0, 100),
    },
  });

  return {
    provider: 'mpesa_reversal',
    conversationId: result?.ConversationID || null,
    originatorConversationId: result?.OriginatorConversationID || null,
    response: result,
  };
}

module.exports = {
  loadProviderConfig,
  initiateAirtelMoneyCollection,
  initiateKopoKopoStk,
  initiatePaystackCheckout,
  initiatePesapalOrder,
  initiateFlutterwaveCheckout,
  initiateMpesaReversal,
};
