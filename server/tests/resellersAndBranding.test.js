'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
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
  mongoServer = await MongoMemoryReplSet.create({replSet:{count:1,storageEngine:"wiredTiger"}});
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
      purchaseVoucherBatchForReseller({requestId:randomUUID(),
        tenantId: tenant._id,
        resellerId: agent._id,
        planId: plan._id,
        quantity: 10,
      }),
    (err) => err.statusCode === 402
  );

  // Top up KES 1000
  const topped = await topUpResellerFloat({requestId:randomUUID(),
    tenantId: tenant._id,
    resellerId: agent._id,
    amount: 1000,
    reference: 'MPESA-TOP1',
    actor: 'owner@brandnet.test',
  });
  assert.equal(topped.reseller.floatBalance, 1000);

  // Purchase 10 x KES 100 = KES 1000 gross, 15% commission = KES 150, net debit = KES 850
  const purchase = await purchaseVoucherBatchForReseller({requestId:randomUUID(),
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

test('reseller ledger failure rolls back float and voucher batch; retries are idempotent',async()=>{
 const Ledger=require('../models/ResellerLedgerEntry'),Batch=require('../models/HotspotVoucherBatch'),Reseller=require('../models/Reseller');
 const reseller=await createReseller({tenantId:tenant._id,name:'Atomic kiosk',code:'ATOM'});
 const topup={tenantId:tenant._id,resellerId:reseller._id,amount:500,requestId:randomUUID()};
 const original=Ledger.create;
 Ledger.create=async()=>{throw Error('fixture ledger failure');};
 try{await assert.rejects(topUpResellerFloat(topup),/fixture ledger failure/);}finally{Ledger.create=original;}
 assert.equal((await Reseller.findById(reseller._id)).floatBalance,0);
 await topUpResellerFloat(topup);await topUpResellerFloat(topup);
 const args={tenantId:tenant._id,resellerId:reseller._id,planId:plan._id,quantity:2,requestId:randomUUID()};
 Ledger.create=async()=>{throw Error('fixture ledger failure');};
 try{await assert.rejects(purchaseVoucherBatchForReseller(args),/fixture ledger failure/);}finally{Ledger.create=original;}
 assert.equal((await Reseller.findById(reseller._id)).floatBalance,500);
 assert.equal(await Batch.countDocuments({tenantId:tenant._id,resellerId:reseller._id}),0);
 const result=await purchaseVoucherBatchForReseller(args),retry=await purchaseVoucherBatchForReseller(args);
 assert.equal(String(result.batch._id),String(retry.batch._id));
 assert.equal((await Reseller.findById(reseller._id)).floatBalance,320);
 assert.equal(await Ledger.countDocuments({tenantId:tenant._id,resellerId:reseller._id}),2);
 await assert.rejects(purchaseVoucherBatchForReseller({...args,quantity:3}),e=>e.statusCode===409);
 const other=await Tenant.create({name:'Different test ISP',subdomain:'different-test'});
 await assert.rejects(purchaseVoucherBatchForReseller({...args,tenantId:other._id,requestId:randomUUID()}),e=>e.statusCode===404);
});
