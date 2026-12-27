'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
if(!process.env.DATA_ENCRYPTION_KEY)process.env.DATA_ENCRYPTION_KEY='a'.repeat(64);

const Tenant = require('../models/Tenant');
const HotspotPlan = require('../models/HotspotPlan');
const Router=require('../models/MikrotikConnection');
const HotspotVoucher = require('../models/HotspotVoucher');
const {
  createReseller,
  topUpResellerFloat,
  purchaseVoucherBatchForReseller,
  listResellerLedger,
} = require('../services/resellerService');

let mongoServer;
let tenant;
let plan;

test.before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  tenant = await Tenant.create({
    name: 'BrandNet ISP',
    subdomain: 'brandnet',
    branding: {
      primaryColor: '#1d4ed8',
      supportPhone: '0700999888',
      receiptFooter: 'Thank you for choosing BrandNet!',
    },
  });
  const router=await Router.create({tenant:tenant._id,name:'Fixture hotspot router',host:'10.77.0.10',username:'fixture',password:'fixture-only'});
  plan = await HotspotPlan.create({
    routerId:router._id,
    tenantId: tenant._id,
    planName: 'Daily 24h',
    planPrice: 100,
    planDuration: '1d',
    planSpeed: '5M/5M',
    mikrotikServer: 'hs1',
    mikrotikProfile: 'hs-daily',
  });
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

test('Tenant persists white-label branding fields', async () => {
  const loaded = await Tenant.findById(tenant._id).lean();
  assert.equal(loaded.branding.primaryColor, '#1d4ed8');
  assert.equal(loaded.branding.supportPhone, '0700999888');
  assert.equal(loaded.branding.receiptFooter, 'Thank you for choosing BrandNet!');
});

test('Reseller float top-up, commission-discounted voucher batch purchase, and insufficient balance protection', async () => {
  const agent = await createReseller({
    tenantId: tenant._id,
    name: 'Mama Mboga Kiosk',
    code: 'MMK',
    phone: '254711223344',
    commissionPercent: 15,
  });
  assert.equal(agent.floatBalance, 0);

  // Attempting to purchase before top-up must fail with 402
  await assert.rejects(
    () =>
      purchaseVoucherBatchForReseller({
        tenantId: tenant._id,
        resellerId: agent._id,
        planId: plan._id,
        quantity: 10,
      }),
    (err) => err.statusCode === 402
  );

  // Top up KES 1000
  const topped = await topUpResellerFloat({
    tenantId: tenant._id,
    resellerId: agent._id,
    amount: 1000,
    reference: 'MPESA-TOP1',
    actor: 'owner@brandnet.test',
  });
  assert.equal(topped.reseller.floatBalance, 1000);

  // Purchase 10 x KES 100 = KES 1000 gross, 15% commission = KES 150, net debit = KES 850
  const purchase = await purchaseVoucherBatchForReseller({
    tenantId: tenant._id,
    resellerId: agent._id,
    planId: plan._id,
    quantity: 10,
    actor: 'owner@brandnet.test',
  });

  assert.equal(purchase.pricing.grossAmount, 1000);
  assert.equal(purchase.pricing.commissionAmount, 150);
  assert.equal(purchase.pricing.netDebit, 850);
  assert.equal(purchase.reseller.floatBalance, 150);
  assert.equal(purchase.vouchersCount, 10);

  const vouchers = await HotspotVoucher.find({ batchId: purchase.batch._id }).lean();
  assert.equal(vouchers.length, 10);
  assert.ok(vouchers.every((v) => String(v.resellerId) === String(agent._id)));

  const ledger = await listResellerLedger({ tenantId: tenant._id, resellerId: agent._id });
  assert.equal(ledger.length, 2);
});
