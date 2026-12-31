'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');

if (!process.env.DATA_ENCRYPTION_KEY) {
  process.env.DATA_ENCRYPTION_KEY = 'a'.repeat(64);
}

const Tenant = require('../models/Tenant');
const HotspotPlan = require('../models/HotspotPlan');
const Router=require('../models/MikrotikConnection');
const HotspotVoucher = require('../models/HotspotVoucher');
const HotspotAccess = require('../models/HotspotAccess');
const PromoCode = require('../models/PromoCode');
const {
  parseDurationMs,
  formatDurationForRouterOs,
  createVoucherBatch,
  listVoucherBatches,
  revokeVoucherBatch,
  exportBatchCsv,
  renderPrintableCardsHtml,
  validateAndApplyPromo,
  redeemVoucher,
  generateMikrotikCaptiveBundle,
  resolvePublicTenant,
} = require('../services/hotspotVoucherService');

let mongoServer;
let tenant;
let plan;

test.before(async () => {
  mongoServer = await MongoMemoryReplSet.create({replSet:{count:1,storageEngine:"wiredTiger"}});
  await mongoose.connect(mongoServer.getUri());
  tenant = await Tenant.create({
    name: 'SwiftFiber Wi-Fi',
    subdomain: 'swiftfiber',
  });
  const router=await Router.create({tenant:tenant._id,name:'Fixture hotspot router',host:'10.77.0.10',username:'fixture',password:'fixture-only'});
  plan = await HotspotPlan.create({
    routerId:router._id,
    tenantId: tenant._id,
    planName: '2 Hours Express',
    planPrice: 50,
    planDuration: '2h',
    planSpeed: '5M/2M',
    mikrotikServer: 'hotspot1',
    mikrotikProfile: 'hs-5m',
    deviceLimit: 2,
    macBinding: true,
  });
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

test('duration parsing and RouterOS uptime formatting', () => {
  assert.equal(parseDurationMs('30m'), 30 * 60 * 1000);
  assert.equal(parseDurationMs('2h'), 2 * 3600 * 1000);
  assert.equal(parseDurationMs('1d'), 86400 * 1000);
  assert.equal(formatDurationForRouterOs('2h'), '02:00:00');
  assert.equal(formatDurationForRouterOs('1d'), '1d 00:00:00');
});

test('createVoucherBatch generates unique codes, exports CSV, and renders printable cards', async () => {
  const result = await createVoucherBatch({requestId:randomUUID(),
    tenantId: tenant._id,
    name: 'Kiosk Pack 10',
    planId: plan._id,
    quantity: 10,
    prefix: 'SF',
    createdBy: 'owner@swiftfiber.test',
  });

  assert.equal(result.vouchers.length, 10);
  const uniqueCodes = new Set(result.vouchers.map((v) => v.code));
  assert.equal(uniqueCodes.size, 10);
  assert.ok(result.vouchers.every((v) => v.code.startsWith('SF-')));
  assert.equal(result.batch.deviceLimit, 2);

  const batches = await listVoucherBatches({ tenantId: tenant._id });
  assert.equal(batches.length, 1);
  assert.equal(batches[0].stats.unused, 10);

  const { csv, filename } = await exportBatchCsv({
    tenantId: tenant._id,
    batchId: result.batch._id,
  });
  assert.ok(filename.endsWith('.csv'));
  assert.equal(csv.split('\n').length, 11);

  const html = renderPrintableCardsHtml({
    tenant,
    batch: { ...result.batch, planId: plan },
    vouchers: result.vouchers,
  });
  assert.ok(html.includes('SwiftFiber Wi-Fi'));
  assert.ok(html.includes(result.vouchers[0].code));
  assert.ok(html.includes('2 Hours Express'));
});

test('redeemVoucher atomically claims a voucher once and blocks double redemption', async () => {
  const created = await createVoucherBatch({requestId:randomUUID(),
    tenantId: tenant._id,
    name: 'Single Redeem Test',
    planId: plan._id,
    quantity: 2,
    prefix: 'RED',
  });
  const code = created.vouchers[0].code;

  let provisionedPayload = null;
  const mockProvision = async (_tid, payload) => {
    provisionedPayload = payload;
    return { ok: true };
  };

  const redeemed = await redeemVoucher({routerId:plan.routerId,hotspotServer:plan.mikrotikServer,
    tenantId: tenant._id,
    code,
    macAddress: 'aa-bb-cc-dd-ee-ff',
    phone: '254712345678',
    provisionUser: mockProvision,
  });

  assert.equal(redeemed.voucherCode, code);
  assert.equal(redeemed.provisioned, true);
  assert.ok(redeemed.username.startsWith('VCH'));
  assert.ok(redeemed.password.length === 8);
  assert.equal(provisionedPayload.macAddress, 'AA:BB:CC:DD:EE:FF');
  assert.equal(provisionedPayload.limitUptime, '02:00:00');

  // Verify access record created and password stored encrypted
  const accessDoc = await HotspotAccess.findById(redeemed.accessId).select('+passwordEncrypted').lean();
  assert.equal(accessDoc.status, 'active');
  assert.notEqual(accessDoc.passwordEncrypted, redeemed.password);

  // Second redemption must fail with 409
  await assert.rejects(
    () => redeemVoucher({routerId:plan.routerId,hotspotServer:plan.mikrotikServer,macAddress:"02:11:22:33:44:55", tenantId: tenant._id, code, provisionUser: mockProvision }),
    (err) => err.statusCode === 409
  );

  // Revoke remaining voucher and verify 410 on redeem
  const revokeResult = await revokeVoucherBatch({
    tenantId: tenant._id,
    batchId: created.batch._id,
  });
  assert.equal(revokeResult.revokedCount, 1);

  await assert.rejects(
    () =>
      redeemVoucher({routerId:plan.routerId,hotspotServer:plan.mikrotikServer,macAddress:"02:11:22:33:44:55",
        tenantId: tenant._id,
        code: created.vouchers[1].code,
        provisionUser: mockProvision,
      }),
    (err) => err.statusCode === 410
  );
});

test('validateAndApplyPromo computes percent and fixed discounts and enforces constraints', async () => {
  await PromoCode.create({
    tenantId: tenant._id,
    code: 'WELCOME20',
    discountType: 'percent',
    discountValue: 20,
    maxUses: 5,
    minAmount: 30,
  });

  const pct = await validateAndApplyPromo({
    tenantId: tenant._id,
    code: 'welcome20',
    planId: plan._id,
    amount: 50,
  });
  assert.equal(pct.discountAmount, 10);
  assert.equal(pct.finalAmount, 40);

  await assert.rejects(
    () => validateAndApplyPromo({ tenantId: tenant._id, code: 'WELCOME20', planId: plan._id, amount: 20 }),
    (err) => err.statusCode === 400
  );

  await PromoCode.create({
    tenantId: tenant._id,
    code: 'FREE100',
    discountType: 'fixed',
    discountValue: 100,
    maxUses: 1,
    usedCount: 1,
  });

  await assert.rejects(
    () => validateAndApplyPromo({ tenantId: tenant._id, code: 'FREE100', planId: plan._id, amount: 50 }),
    (err) => err.statusCode === 400
  );
});

test('resolvePublicTenant and generateMikrotikCaptiveBundle produce valid login.html and walled-garden script', async () => {
  const resolved = await resolvePublicTenant('swiftfiber');
  assert.equal(String(resolved._id), String(tenant._id));

  const kit = generateMikrotikCaptiveBundle({
    tenant,
    portalBaseUrl: 'https://portal.swiftfiber.co.ke',
    extraWalledGardenHosts: ['api.swiftfiber.co.ke'],
  });

  assert.equal(kit.tenantSlug, 'swiftfiber');
  assert.equal(kit.portalUrl, 'https://portal.swiftfiber.co.ke/hotspot/swiftfiber');
  assert.ok(kit.loginHtml.includes('$(mac-esc)'));
  assert.ok(!kit.loginHtml.includes('$(link-login-only-esc)'));
  assert.ok(kit.walledGardenScript.includes('/ip hotspot walled-garden'));
  assert.ok(kit.walledGardenScript.includes('portal.swiftfiber.co.ke'));
  assert.ok(kit.walledGardenScript.includes('api.swiftfiber.co.ke'));
});

test('uncertain router provisioning does not issue credentials or mark voucher active',async()=>{
 const issued=await createVoucherBatch({requestId:randomUUID(),tenantId:tenant._id,planId:plan._id,name:'Uncertain fixture',quantity:1,prefix:'UNC'});
 const v=issued.vouchers[0];
 let called=0;
 await assert.rejects(redeemVoucher({routerId:plan.routerId,hotspotServer:plan.mikrotikServer,macAddress:"02:11:22:33:44:55",tenantId:tenant._id,code:v.code,provisionUser:async(_t,payload)=>{called++;assert.equal(payload.serverId,String(plan.routerId));throw Error('ambiguous transport');}}),
   err=>err.statusCode===503);
 assert.equal(called,1);
 assert.equal((await HotspotVoucher.findById(v._id)).status,'provisioning');
 assert.equal((await HotspotAccess.findOne({voucherId:v._id})).status,'pending');
 await assert.rejects(redeemVoucher({routerId:plan.routerId,hotspotServer:plan.mikrotikServer,macAddress:"02:11:22:33:44:55",tenantId:tenant._id,code:v.code,provisionUser:async()=>{called++;return {ok:true};}}),err=>err.statusCode===409);
 assert.equal(called,1);
});

test('new vouchers retain the purchased duration and exact router even if plan later changes',async()=>{
 const issued=await createVoucherBatch({requestId:randomUUID(),tenantId:tenant._id,planId:plan._id,name:'Frozen terms fixture',quantity:1,prefix:'TERM'});
 const code=issued.vouchers[0].code;
 await HotspotPlan.updateOne({_id:plan._id},{$set:{planDuration:'1h'}});
 try{
   const result=await redeemVoucher({routerId:plan.routerId,hotspotServer:plan.mikrotikServer,macAddress:"02:11:22:33:44:55",tenantId:tenant._id,code,provisionUser:async(_t,payload)=>{
     assert.equal(payload.limitUptime,'02:00:00');assert.equal(payload.serverId,String(plan.routerId));return {ok:true};
   }});
   assert.equal(result.plan.duration,'2h');
 }finally{await HotspotPlan.updateOne({_id:plan._id},{$set:{planDuration:'2h'}});}
});

test('request replay and missing MAC or wrong site do not issue extra or claim voucher',async()=>{
 const args={requestId:randomUUID(),tenantId:tenant._id,planId:plan._id,name:'Replay fixture',quantity:1};
 const first=await createVoucherBatch(args),retry=await createVoucherBatch(args);
 assert.equal(String(first.batch._id),String(retry.batch._id));assert.equal(first.vouchers[0].code,retry.vouchers[0].code);
 await assert.rejects(createVoucherBatch({...args,quantity:2}),e=>e.statusCode===409);
 const base={tenantId:tenant._id,code:first.vouchers[0].code,routerId:plan.routerId,hotspotServer:plan.mikrotikServer,provisionUser:async()=>assert.fail('must not provision')};
 await assert.rejects(redeemVoucher(base),e=>e.statusCode===400);
 await assert.rejects(redeemVoucher({...base,macAddress:'02:00:00:00:00:01',hotspotServer:'other'}),e=>e.statusCode===409);
 assert.equal((await HotspotVoucher.findById(first.vouchers[0]._id)).status,'unused');
});
test('voucher insertion failure rolls back the entire batch',async()=>{
 const Batch=require('../models/HotspotVoucherBatch');
 const args={requestId:randomUUID(),tenantId:tenant._id,planId:plan._id,name:'Rollback fixture',quantity:1};
 const original=HotspotVoucher.insertMany;
 HotspotVoucher.insertMany=async()=>{throw new Error('fixture failure');};
 try{await assert.rejects(createVoucherBatch(args),/fixture failure/);}finally{HotspotVoucher.insertMany=original;}
 assert.equal(await Batch.countDocuments({tenantId:tenant._id,name:args.name}),0);
 const result=await createVoucherBatch(args);assert.equal(result.vouchers.length,1);
});
