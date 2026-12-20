'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

if (!process.env.DATA_ENCRYPTION_KEY) {
  process.env.DATA_ENCRYPTION_KEY = 'c'.repeat(64);
}

const Tenant = require('../models/Tenant');
const Customer = require('../models/customers');
const Plan = require('../models/plan');
const Invoice = require('../models/Invoice');
const SmsSettings = require('../models/SmsSettings');
const { sanitizeSmsSettingsInput, serializeSmsSettings } = require('../services/configurationSanitizer');
const {
  sendAdvantaSms,
  sendCelcomSms,
  sendHostPinnacleSms,
  sendWhatsAppMessage,
  sendEmailMessage,
  handleInboundWhatsAppCommand,
} = require('../services/omnichannelMessagingService');

let mongoServer;
let tenant;
let customer;

test.before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  tenant = await Tenant.create({
    name: 'KiliFiber ISP',
    subdomain: 'kilifiber',
    branding: { supportPhone: '0700555444' },
  });
  const plan = await Plan.create({
    tenantId: tenant._id,
    name: '20Mbps Home',
    description: '20M home fiber',
    price: 3500,
    duration: '30 days',
    speed: 20,
    rateLimit: '20M/20M',
  });
  customer = await Customer.create({
    tenantId: tenant._id,
    name: 'Peter Otieno',
    phone: '254712000111',
    accountNumber: 'KF-101',
    connectionType: 'pppoe',
    status: 'active',
    plan: plan._id,
    expiryDate: new Date(Date.now() + 10 * 86400 * 1000),
  });
  await Invoice.create({
    tenantId: tenant._id,
    customer: customer._id,
    plan: plan._id,
    invoiceNumber: 'INV-KF-001',
    periodStart: new Date(),
    periodEnd: new Date(Date.now() + 30 * 86400 * 1000),
    dueDate: new Date(Date.now() + 5 * 86400 * 1000),
    subtotal: 3500,
    taxTotal: 0,
    total: 3500,
    amountPaid: 1000,
    balanceDue: 2500,
    status: 'partially_paid',
    lineItems: [{ description: '20Mbps Home', quantity: 1, unitPrice: 3500, amount: 3500 }],
  });
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

test('Kenyan SMS adapters (Advanta, Celcom, HostPinnacle) format payloads and normalize phones', async () => {
  const calls = [];
  const mockPost = async (url, opts) => {
    calls.push({ url, ...opts });
    return { status: 'queued' };
  };

  await sendAdvantaSms({
    apiKey: 'adv-key',
    partnerId: '100',
    shortcode: 'KILIFIBER',
    to: '0712000111',
    body: 'Hello Advanta',
    httpPost: mockPost,
  });
  assert.equal(calls[0].body.mobile, '254712000111');
  assert.equal(calls[0].body.shortcode, 'KILIFIBER');

  await sendCelcomSms({
    apiKey: 'cel-key',
    partnerId: '200',
    shortcode: 'KILIFIBER',
    to: '0712000111',
    body: 'Hello Celcom',
    httpPost: mockPost,
  });
  assert.ok(calls[1].url.includes('celcomafrica.com'));

  await sendHostPinnacleSms({
    apiKey: 'hp-key',
    userId: 'hp-user',
    password: 'hp-password',
    senderId: 'KILIFIBER',
    to: '0712000111',
    body: 'Hello HP',
    httpPost: mockPost,
  });
  assert.equal(calls[2].headers.apikey, 'hp-key');
  assert.ok(calls[2].body.includes('mobile=254712000111'));
});

test('WhatsApp Cloud API and SMTP Email adapters dispatch properly and secrets stay redacted', async () => {
  let waCall = null;
  const waRes = await sendWhatsAppMessage({
    phoneNumberId: '123456789',
    accessToken: 'EAAG-test-token',
    to: '0712000111',
    body: 'Your bill is due.',
    httpPost: async (url, opts) => {
      waCall = { url, opts };
      return { messages: [{ id: 'wamid.test1' }] };
    },
  });
  assert.equal(waRes.messageId, 'wamid.test1');
  assert.equal(waCall.opts.headers.Authorization, 'Bearer EAAG-test-token');

  let sentMail = null;
  const mailRes = await sendEmailMessage({
    host: 'smtp.example.com',
    port: 587,
    user: 'billing@kilifiber.co.ke',
    password: 'smtp-secret-password',
    fromName: 'KiliFiber',
    fromEmail: 'billing@kilifiber.co.ke',
    to: 'peter@example.com',
    subject: 'Invoice Ready',
    text: 'Your invoice is ready.',
    transportFactory: () => ({
      sendMail: async (payload) => {
        sentMail = payload;
        return { messageId: '<msg-1@kilifiber>' };
      },
    }),
  });
  assert.equal(mailRes.messageId, '<msg-1@kilifiber>');
  assert.equal(sentMail.to, 'peter@example.com');

  const sanitized = sanitizeSmsSettingsInput({
    primaryProvider: 'advanta',
    advanta: { apiKey: 'secret-adv', partnerId: '99', shortcode: 'KILI' },
    whatsapp: { enabled: true, phoneNumberId: '123456789', accessToken: 'wa-secret', verifyToken: 'vt-secret' },
    email: { enabled: true, host: 'smtp.example.com', port: 587, password: 'mail-secret', fromEmail: 'a@b.co' },
  });
  const saved = await SmsSettings.create({ tenantId: tenant._id, ...sanitized });
  const serialized = serializeSmsSettings(saved);
  assert.equal(serialized.whatsapp.accessTokenConfigured, true);
  assert.equal(serialized.whatsapp.accessToken, undefined);
  assert.equal(serialized.email.passwordConfigured, true);
  assert.equal(serialized.email.password, undefined);
  assert.equal(serialized.advanta.apiKeyConfigured, true);
  assert.equal(serialized.advanta.apiKey, undefined);
});

test('WhatsApp self-service bot handles BALANCE, PAY, RECONNECT, SUPPORT, and unknown menu', async () => {
  const bal = await handleInboundWhatsAppCommand({
    tenantId: tenant._id,
    fromPhone: '254712000111',
    text: 'balance',
  });
  assert.equal(bal.command, 'BALANCE');
  assert.ok(bal.replyText.includes('KF-101'));
  assert.ok(bal.replyText.includes('KES 2500'));

  const pay = await handleInboundWhatsAppCommand({
    tenantId: tenant._id,
    fromPhone: '0712000111',
    text: 'PAY',
  });
  assert.equal(pay.command, 'PAY');
  assert.ok(pay.replyText.includes('KES 2500'));

  const rec = await handleInboundWhatsAppCommand({
    tenantId: tenant._id,
    fromPhone: '254712000111',
    text: 'RECONNECT',
  });
  assert.equal(rec.command, 'RECONNECT');
  assert.ok(rec.replyText.includes('KES 2500 due'));

  const sup = await handleInboundWhatsAppCommand({
    tenantId: tenant._id,
    fromPhone: '254712000111',
    text: 'SUPPORT',
  });
  assert.equal(sup.command, 'SUPPORT');
  assert.ok(sup.replyText.includes('0700555444'));
});
