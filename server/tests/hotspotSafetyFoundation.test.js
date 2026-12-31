'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const express=require('express');
const {requestIdentity,checkReplay}=require('../services/hotspotRequestIdentity');
const {normalizeMac,generateMikrotikCaptiveBundle,voucherProvisioningEnabled}=require('../services/hotspotVoucherService');
test('request identity is tenant and operation scoped; changed payload is denied',()=>{
 const key='synthetic-request-identifier-123456';
 const a=requestIdentity('tenantA','voucher-batch',key,['plan',1]);
 assert.equal(a.id,requestIdentity('tenantA','voucher-batch',key,['plan',2]).id);
 assert.notEqual(a.id,requestIdentity('tenantB','voucher-batch',key,['plan',1]).id);
 assert.notEqual(a.id,requestIdentity('tenantA','reseller-purchase',key,['plan',1]).id);
 assert.throws(()=>checkReplay({requestFingerprint:a.fingerprint},requestIdentity('tenantA','voucher-batch',key,['plan',2])),{statusCode:409});
 assert.throws(()=>requestIdentity('tenantA','voucher-batch','short',[]),{statusCode:400});
});
test('MAC normalization rejects multicast, broadcast, zero and malformed identities',()=>{
 assert.equal(normalizeMac('02-aa-bb-cc-dd-ee'),'02:AA:BB:CC:DD:EE');
 for(const value of ['',null,'FF:FF:FF:FF:FF:FF','01:00:00:00:00:01','00:00:00:00:00:00','invalid'])assert.equal(normalizeMac(value),'');
});
test('generated captive kit cannot forward query login URL or interpolate command strings',()=>{
 const tenant={name:'Synthetic\nadd malicious',subdomain:'test'};
 const portalBaseUrl='https://portal.example.test';
 const kit=generateMikrotikCaptiveBundle({tenant,portalBaseUrl});
 assert.ok(!kit.loginHtml.includes('link-login-only'));assert.ok(!kit.loginHtml.includes('link-orig'));
 assert.ok(!kit.walledGardenScript.includes('add malicious'));
 for(const origin of ['http://portal.example.test','https://portal.example.test/path','https://evil@portal.example.test'])assert.throws(()=>generateMikrotikCaptiveBundle({tenant,portalBaseUrl:origin}),{statusCode:400});
 assert.throws(()=>generateMikrotikCaptiveBundle({tenant,portalBaseUrl,extraWalledGardenHosts:['example.test"\nadd rogue']}),{statusCode:400});
 assert.equal(voucherProvisioningEnabled({WG_RELAY_ENABLED:'true',HOTSPOT_VOUCHER_PROVISIONING_ENABLED:'true'}),false);
});
test('actual voucher routes deny bearer-code access to non-admin tenant staff and keep issuance gated',async()=>{
 const app=express();app.use(express.json());app.use((req,_res,next)=>{req.tenantId='synthetic-tenant';req.user={sub:'synthetic-user'};req.membership={role:req.headers['x-test-role']||'operator'};next();});
 app.use('/vouchers',require('../routes/hotspotVouchers'));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 try{
 const base='http://127.0.0.1:'+server.address().port+'/vouchers';
 for(const path of ['/batches/fixture','/batches/fixture/export.csv','/batches/fixture/cards','/captive-kit'])assert.equal((await fetch(base+path)).status,403);
 assert.equal((await fetch(base+'/batches',{method:'POST',headers:{'x-test-role':'owner','content-type':'application/json'},body:'{}'})).status,503);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
test('old direct provisioning toggle cannot activate a real voucher without a trusted NAS contract',async()=>{
 const service=require('../services/hotspotVoucherService');
 const oldWg=process.env.WG_RELAY_ENABLED,oldGate=process.env.HOTSPOT_VOUCHER_PROVISIONING_ENABLED;
 try{
   process.env.WG_RELAY_ENABLED='false';process.env.HOTSPOT_VOUCHER_PROVISIONING_ENABLED='true';
   assert.equal(service.voucherProvisioningEnabled(),true);
   assert.equal(service.voucherActivationEnabled(),false);
   // Actual live service entry point; rejection must happen before any database/device access.
   await assert.rejects(service.redeemVoucher({tenantId:'synthetic-tenant',code:'FIXTURE-123'}),{statusCode:503});
 }finally{
   if(oldWg===undefined)delete process.env.WG_RELAY_ENABLED;else process.env.WG_RELAY_ENABLED=oldWg;
   if(oldGate===undefined)delete process.env.HOTSPOT_VOUCHER_PROVISIONING_ENABLED;else process.env.HOTSPOT_VOUCHER_PROVISIONING_ENABLED=oldGate;
 }
});
