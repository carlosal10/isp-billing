'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
require('../testing/environment').configureTestEnvironment();
const Customer = require('../models/customers');
const Tenant = require('../models/Tenant');
const Challenge = require('../models/PortalChallenge');
const Slot = require('../models/PortalChallengeSlot');
const { issuePortalChallenge, completePortalChallenge } = require('../services/portalChallengeService');
const { portalIdentityAvailable, portalSessionVersion } = require('../services/customerPortalIdentity');
const tId = '507f1f77bcf86cd799439011', cId = '507f1f77bcf86cd799439012';
const tenant = { _id: tId, name: 'Fixture workspace' };
const customer = { _id: cId, tenantId: tId, phone: '+254700000000', status: 'inactive', portalProfile: { isEnabled: true, sessionVersion: 3 } };
function q(value) { return { select() { return this; }, limit() { return this; }, maxTimeMS() { return this; }, populate() { return this; }, session() { return this; }, lean: async () => value }; }
function fixture(t) {
  let stored, smsCode, smsCount = 0, updated;
  t.mock.method(Slot, 'findOneAndUpdate', (filter, change) => {
    assert.equal(String(filter.tenantId), tId); assert.equal(String(filter._id), cId);
    return q(change.$set);
  });
  t.mock.method(Challenge, 'create', async value => { stored = { ...value, attempts: 0 }; return stored; });
  t.mock.method(Challenge, 'findOneAndUpdate', (filter, update) => {
    assert.equal(filter.attempts.$lt, 5); assert.equal(filter.consumedAt, null);
    if (stored && filter._id === stored._id && stored.attempts < 5 && stored.expiresAt > new Date()) {
      stored.attempts += update.$inc.attempts; return q(stored);
    }
    return q(null);
  });
  t.mock.method(Slot, 'updateOne', async filter => ({ modifiedCount: filter.challengeId === stored?._id ? 1 : 0 }));
  t.mock.method(Challenge, 'updateOne', async () => ({ modifiedCount: 1 }));
  t.mock.method(mongoose.connection, 'transaction', async run => run({ fixture: true }));
  t.mock.method(Customer, 'findOne', filter => {
    assert.equal(filter.tenantId, tId); assert.equal(filter._id, cId);
    assert.equal(filter.status.$ne, 'anonymized');
    return q(filter['portalProfile.sessionVersion'] === 3 ? { phone: customer.phone } : null);
  });
  t.mock.method(Customer, 'updateOne', async (filter, change) => {
    assert.equal(filter['portalProfile.sessionVersion'], 3); assert.equal(filter.phone, customer.phone);
    updated = change; return { modifiedCount: 1 };
  });
  return {
    deliver: async (tenantId, phone, message) => { assert.equal(tenantId, tId); assert.equal(phone, customer.phone); smsCount++; smsCode = message.match(/\b\d{6}\b/)[0]; },
    stored: () => stored, code: () => smsCode, smsCount: () => smsCount, updated: () => updated,
  };
}
test('new code binds current credential epoch and completion stores only hashed PIN', async t => {
  const f = fixture(t);
  const response = await issuePortalChallenge({ tenant, customer }, { deliver: f.deliver });
  assert.equal(f.stored().sessionVersion, 3); assert.equal(f.smsCount(), 1);
  assert.deepEqual(Object.keys(response).sort(), ['challengeId','message','ok']);
  assert.ok(!JSON.stringify(f.stored()).includes(customer.phone));
  assert.deepEqual(await completePortalChallenge({ challengeId: response.challengeId, code: f.code(), newPin: '654321' }), { ok: true, message: 'PIN saved. Sign in with your new PIN.' });
  assert.equal(f.updated().$inc['portalProfile.sessionVersion'], 1);
  assert.ok(await bcrypt.compare('654321', f.updated().$set['portalProfile.pinHash']));
});
test('admin reset epoch or old-version code cannot overwrite current PIN', async t => {
  const f = fixture(t);
  const response = await issuePortalChallenge({ tenant, customer }, { deliver: f.deliver });
  Customer.findOne = filter => { assert.equal(filter['portalProfile.sessionVersion'], 3); return q(null); };
  await assert.rejects(completePortalChallenge({ challengeId: response.challengeId, code: f.code(), newPin: '654321' }), /Invalid or expired/);
  assert.equal(f.updated(), undefined);
  delete f.stored().sessionVersion;
  await assert.rejects(completePortalChallenge({ challengeId: response.challengeId, code: f.code(), newPin: '654321' }), /Invalid or expired/);
  assert.equal(f.updated(), undefined);
});
test('unknown, disabled, anonymized and foreign identities acknowledge generically and never send; archived policy unchanged', async t => {
  const f = fixture(t);
  for (const c of [null, { ...customer, portalProfile: { isEnabled: false } }, { ...customer, status: 'anonymized' }, { ...customer, privacyProfile: { isAnonymized: true } }, { ...customer, tenantId: 'foreign' }]) {
    const response = await issuePortalChallenge({ tenant, customer: c }, { deliver: f.deliver });
    assert.equal(response.ok, true); assert.match(response.challengeId, /^[a-f0-9]{48}$/);
    assert.equal(response.message, 'If this account can receive messages, a code has been sent to its registered phone.');
  }
  assert.equal(f.smsCount(), 0); assert.equal(f.stored(), undefined);
  assert.equal(portalIdentityAvailable(customer), true);
  assert.equal(portalIdentityAvailable({ ...customer, status: 'archived' }), true);
  assert.equal(portalSessionVersion({ portalProfile: {} }), 0);
});
test('actual HTTP route rejects ambiguous identities and stale credential epoch while preserving valid PIN login', async t => {
  let tenants = [tenant], customers = [{...customer, portalProfile:{isEnabled:true,sessionVersion:3,pinHash:'fixture-hash'}}];
  let hydrated = {...customers[0]};
  t.mock.method(Tenant, 'find', filter => { assert.equal(filter.$or.length, 2); return q(tenants); });
  t.mock.method(Customer, 'find', filter => { assert.equal(String(filter.tenantId), tId); return q(customers); });
  t.mock.method(Customer, 'findOne', filter => { assert.equal(String(filter.tenantId), tId); return q(hydrated); });
  t.mock.method(Customer, 'updateOne', async () => ({ modifiedCount: 1 }));
  t.mock.method(bcrypt, 'compare', async () => true);
  const Store = require('../security/mongoRateLimitStore').MongoRateLimitStore;
  t.mock.method(Store.prototype, 'increment', async () => ({totalHits:1,resetTime:new Date(Date.now()+10000)}));
  const app = express(); app.use(express.json()); app.use('/auth', require('../routes/portalAuth'));
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/auth';
  const send = async (path, body) => {const res=await fetch(url+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:res.status,body:await res.json()};};
  const input = {tenantName:tenant.name,accountNumber:'FIXTURE',pin:'1234'};
  try {
    tenants = [tenant,{_id:'foreign'}];
    const ambiguous = await send('/challenge', input);
    assert.equal(ambiguous.status,200); assert.match(ambiguous.body.challengeId,/^[a-f0-9]{48}$/);
    assert.equal((await send('/login', input)).status,401);
    tenants=[tenant]; customers=[customers[0],{...customers[0],_id:'duplicate'}];
    assert.equal((await send('/login', input)).status,401);
    const exact=customers[0]; customers=[{...exact,portalProfile:{...exact.portalProfile,isEnabled:false}}];
    assert.deepEqual(await send('/login', input), {status:401,body:{ok:false,error:'Invalid portal credentials'}});
    customers=[exact]; hydrated={...exact,portalProfile:{...exact.portalProfile,sessionVersion:4,pinHash:'replacement'}};
    assert.equal((await send('/login', input)).status,401);
    hydrated={...exact};
    const valid=await send('/login',input);
    assert.equal(valid.status,200); assert.equal(valid.body.user.role,'customer'); assert.ok(valid.body.token);
    assert.equal((await send('/challenge',{tenantName:'  ',accountNumber:'FIXTURE'})).status,400);
  } finally { await new Promise(resolve=>server.close(resolve)); }
});
test('admin reset uses compare-and-swap and does not expose the PIN hash', async t => {
  const { updateCustomerPortalAccess } = require('../services/customerPortalAdminService');
  const { updatePortalPin } = require('../services/customerPortalService');
  t.mock.method(Customer, 'findOne', async () => ({...customer,portalProfile:{isEnabled:true,sessionVersion:3,pinHash:'old-fixture-hash'}}));
  t.mock.method(Customer, 'findOneAndUpdate', async (filter, change) => {
    assert.deepEqual(filter,{_id:cId,tenantId:tId,'portalProfile.sessionVersion':3});
    assert.equal(change.$inc['portalProfile.sessionVersion'],1); assert.equal(change.$set['portalProfile.isEnabled'],false);
    return {...customer,portalProfile:{isEnabled:false,sessionVersion:4,pinHash:'old-fixture-hash'}};
  });
  t.mock.method(require('../models/AuditLog'),'create',async row=>{ assert.ok(!JSON.stringify(row.payload).includes('old-fixture-hash')); });
  const result=await updateCustomerPortalAccess({tenantId:tId,customerId:cId,payload:{isEnabled:false}});
  assert.equal(result.portalProfile.isEnabled,false); assert.equal(result.portalProfile.hasPin,true);
  assert.ok(!JSON.stringify(result).includes('old-fixture-hash'));
  Customer.findOneAndUpdate=async()=>null;
  await assert.rejects(updateCustomerPortalAccess({tenantId:tId,customerId:cId,payload:{clearPin:true}}),/Portal access changed/);
  await assert.rejects(updatePortalPin(tId,cId,{currentPin:'1234',newPin:'654321'},2),/Portal access changed/);
});
test('failed SMS deletes challenge and acknowledges generically', async t => {
 const f=fixture(t); let removed;
 t.mock.method(Challenge,'deleteOne',async filter=>{removed=filter._id;});
 const response=await issuePortalChallenge({tenant,customer},{deliver:async()=>{throw new Error('synthetic provider outage');}});
 assert.equal(response.ok,true); assert.equal(response.challengeId,removed); assert.match(response.message,/If this account can receive messages/);
});
test('actual public challenge and completion HTTP endpoints use mocked SMS and private PIN', async t => {
 const f=fixture(t);
 t.mock.method(Tenant,'find',()=>q([tenant]));
 t.mock.method(Customer,'find',filter=>{assert.equal(filter.tenantId,tId);return q([customer]);});
 t.mock.method(require('../services/portalChallengeService'),'issuePortalChallenge',input=>issuePortalChallenge(input,{deliver:f.deliver}));
 t.mock.method(require('../security/mongoRateLimitStore').MongoRateLimitStore.prototype,'increment',async()=>({totalHits:1,resetTime:new Date(Date.now()+10000)}));
 const path=require.resolve('../routes/portalAuth'); delete require.cache[path];
 const app=express(); app.use(express.json()); app.use('/auth',require(path));
 const server=app.listen(0,'127.0.0.1'); await new Promise(resolve=>server.once('listening',resolve));
 const url='http://127.0.0.1:'+server.address().port+'/auth';
 const request=async(path,body)=>{const res=await fetch(url+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:res.status,body:await res.json()};};
 try {
  const started=await request('/challenge',{tenantName:tenant.name,accountNumber:'FIXTURE'});
  assert.equal(started.status,200); assert.equal(f.smsCount(),1);
  assert.deepEqual(Object.keys(started.body).sort(),['challengeId','message','ok']);
  const finished=await request('/challenge/complete',{challengeId:started.body.challengeId,code:f.code(),newPin:'654321'});
  assert.deepEqual(finished,{status:200,body:{ok:true,message:'PIN saved. Sign in with your new PIN.'}});
  assert.ok(await bcrypt.compare('654321',f.updated().$set['portalProfile.pinHash']));
  assert.equal((await request('/challenge/complete',{challengeId:started.body.challengeId,code:123456,newPin:654321})).status,400);
 } finally { await new Promise(resolve=>server.close(resolve)); delete require.cache[path]; }
});
