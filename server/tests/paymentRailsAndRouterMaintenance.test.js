'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

if (!process.env.DATA_ENCRYPTION_KEY) {
  process.env.DATA_ENCRYPTION_KEY = 'e'.repeat(64);
}

const Tenant = require('../models/Tenant');
const Customer = require('../models/customers');
const MikroTikConnection = require('../models/MikrotikConnection');
const NetworkAssignment = require('../models/NetworkAssignment');
const RouterConfigBackup = require('../models/RouterConfigBackup');
const {
  initiateAirtelMoneyCollection,
  initiateKopoKopoStk,
  initiatePaystackCheckout,
  initiatePesapalOrder,
  initiateFlutterwaveCheckout,
  initiateMpesaReversal,
} = require('../services/paymentRailsService');
const {
  captureRouterBackup,
  diffRouterBackups,
  auditRouterDrift,
} = require('../services/routerDriftAndBackupService');

let mongoServer;
let tenant;
let routerDoc;

test.before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  tenant = await Tenant.create({ name: 'MultiRail ISP', subdomain: 'multirail' });
  routerDoc = await MikroTikConnection.create({
    tenant: tenant._id,
    name: 'Edge-CCR2004',
    host: '10.77.0.10',
    port: 8728,
    username: 'api-admin',
    password: 'router-secret-password',
  });
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

test('Payment rail adapters (Airtel Money, KopoKopo, Paystack, Pesapal, Flutterwave, M-Pesa reversal) format requests properly', async () => {
  const mockHttp = async (url) => {
    if (url.includes('oauth') || url.includes('RequestToken')) {
      return { access_token: 'tok-123', token: 'tok-123' };
    }
    return {
      status: 'ok',
      data: { authorization_url: 'https://paystack.test/auth', reference: 'REF-1', link: 'https://flw.test/pay' },
      order_tracking_id: 'ORD-1',
      redirect_url: 'https://pesapal.test/pay',
      ConversationID: 'CONV-1',
    };
  };

  const airtel = await initiateAirtelMoneyCollection({
    config: { clientId: 'a', clientSecret: 'b', environment: 'sandbox' },
    phone: '0733112233',
    amount: 1500,
    reference: 'INV-1',
    httpJson: mockHttp,
  });
  assert.equal(airtel.provider, 'airtel_money');
  assert.ok(airtel.transactionId.startsWith('AM-'));

  const kk = await initiateKopoKopoStk({
    config: { clientId: 'a', clientSecret: 'b', tillNumber: 'K12345', environment: 'sandbox' },
    phone: '0712345678',
    amount: 2500,
    reference: 'INV-2',
    httpJson: mockHttp,
  });
  assert.equal(kk.provider, 'kopokopo');

  const ps = await initiatePaystackCheckout({
    config: { secretKey: 'sk_test_123', currency: 'KES' },
    email: 'user@example.com',
    amount: 3000,
    reference: 'INV-3',
    httpJson: mockHttp,
  });
  assert.equal(ps.authorizationUrl, 'https://paystack.test/auth');

  const pp = await initiatePesapalOrder({
    config: { consumerKey: 'ck', consumerSecret: 'cs', environment: 'sandbox' },
    email: 'user@example.com',
    phone: '0712345678',
    amount: 3000,
    reference: 'INV-4',
    httpJson: mockHttp,
  });
  assert.equal(pp.orderTrackingId, 'ORD-1');

  const flw = await initiateFlutterwaveCheckout({
    config: { secretKey: 'flw_sec_123', currency: 'KES' },
    email: 'user@example.com',
    phone: '0712345678',
    amount: 3000,
    reference: 'INV-5',
    httpJson: mockHttp,
  });
  assert.equal(flw.paymentLink, 'https://flw.test/pay');

  const rev = await initiateMpesaReversal({
    config: {
      consumerKey: 'ck',
      consumerSecret: 'cs',
      initiatorName: 'apiop',
      securityCredential: 'enc-cred',
      paybillShortcode: '174379',
      environment: 'sandbox',
    },
    transactionId: 'QWE123456',
    amount: 1000,
    httpJson: mockHttp,
  });
  assert.equal(rev.conversationId, 'CONV-1');
});

test('Router encrypted config backup, diff viewer, and drift auditor work end-to-end', async () => {
  let version = 1;
  const mockSend = async (path) => {
    if (path === '/system/identity/print') return [{ name: 'Edge-CCR2004' }];
    if (path === '/ppp/profile/print') return [{ name: '10M', 'rate-limit': '10M/10M' }];
    if (path === '/ppp/secret/print') {
      return version === 1
        ? [{ name: 'alice', profile: '10M', disabled: 'false' }]
        : [
            { name: 'alice', profile: '10M', disabled: 'true' },
            { name: 'rogue_user', profile: '10M', disabled: 'false' },
          ];
    }
    if (path === '/queue/simple/print') return [];
    if (path === '/ip/address/print') return [{ address: '10.77.0.10/24', interface: 'wg0', disabled: 'false' }];
    return [];
  };

  const b1 = await captureRouterBackup({
    tenantId: tenant._id,
    routerId: routerDoc._id,
    capturedBy: 'owner@test',
    sendCommand: mockSend,
  });

  // Verify stored config is encrypted at rest
  const rawBackup = await RouterConfigBackup.findById(b1._id).select('+configEncrypted').lean();
  assert.ok(rawBackup.configEncrypted.startsWith('enc:v1:'));

  version = 2;
  const b2 = await captureRouterBackup({
    tenantId: tenant._id,
    routerId: routerDoc._id,
    capturedBy: 'owner@test',
    sendCommand: mockSend,
  });

  const diff = await diffRouterBackups({
    tenantId: tenant._id,
    fromBackupId: b1._id,
    toBackupId: b2._id,
  });
  assert.equal(diff.changed, true);
  assert.ok(diff.added.some((l) => l.includes('rogue_user')));

  // Create two billing assignments: alice (expected active, but router has disabled=true) + bob (missing on router)
  const [c1, c2] = await Customer.insertMany([
    { tenantId: tenant._id, name: 'Alice', accountNumber: 'DR-1', connectionType: 'pppoe' },
    { tenantId: tenant._id, name: 'Bob', accountNumber: 'DR-2', connectionType: 'pppoe' },
  ]);
  await NetworkAssignment.insertMany([
    {
      tenantId: tenant._id,
      customerId: c1._id,
      routerId: routerDoc._id,
      accessType: 'pppoe',
      username: 'alice',
      status: 'active',
      desiredState: 'present',
    },
    {
      tenantId: tenant._id,
      customerId: c2._id,
      routerId: routerDoc._id,
      accessType: 'pppoe',
      username: 'bob',
      status: 'active',
      desiredState: 'present',
    },
  ]);

  const drift = await auditRouterDrift({
    tenantId: tenant._id,
    routerId: routerDoc._id,
    sendCommand: mockSend,
  });

  assert.equal(drift.inSync, false);
  assert.equal(drift.counts.missingOnRouter, 1);
  assert.equal(drift.counts.stateMismatches, 1);
  assert.equal(drift.counts.unmanagedOnRouter, 1);
  assert.equal(drift.missingOnRouter[0].identifier, 'bob');
  assert.equal(drift.stateMismatches[0].identifier, 'alice');
  assert.equal(drift.unmanagedOnRouter[0].identifier, 'rogue_user');
});
