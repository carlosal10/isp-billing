'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {compilePaidPolicy,loadPaidRouterPolicy}=require('../services/managedRadiusPaidPolicy');
const [tenantId,routerId,radiusServerId,cid,pid]=['a','b','c','d','e'].map(x=>x.repeat(24));
const now=1700000000000;
const binding={tenantId,routerId,radiusServerId,enabled:true};
const make=()=>({binding:{...binding},assignment:{tenantId,routerId,radiusServerId,customerId:cid,profileId:pid,accessType:'pppoe',authenticationMode:'radius',username:'customer-a',pppProfile:'Standard',status:'active',desiredState:'present',manualState:'present',billingState:'allowed',provisioningPassword:'enc:v1:fixture'},customer:{_id:cid,tenantId,plan:pid,status:'active',connectionType:'pppoe',expiryDate:new Date(now+86400000)},plan:{_id:pid,tenantId,rateLimit:'13M/10M'},entitlements:[{expiryDate:new Date(now+3600000)}]});
const compile=(fixtures,decrypt=()=> 'Fixture123!')=>compilePaidPolicy({fixtures,now,decrypt,leaseSeconds:900});
test('full settlement controls absolute expiry and isolates paid router credentials',()=>{
 const p=compile([make()]);
 assert.equal(p.accounts.length,1);
 assert.equal(p.accounts[0].validUntil,Math.floor((now+3600000)/1000));
 assert.equal(p.expiresAt,Math.floor(now/1000)+900);
 assert.equal(p.accounts[0].rateLimit,'13M/10M');
 assert.equal(p.accounts[0].routerId,routerId);
 assert.equal(p.accounts[0].tenantId,tenantId);
});
test('local, unpaid, suspended, expired, cross-tenant and unsafe credentials are excluded before decrypt',()=>{
 for(const mutate of [
  f=>f.assignment.authenticationMode='local',
  f=>f.entitlements=[],
  f=>f.entitlements=[{expiryDate:new Date(now)}],
  f=>f.customer.expiryDate=new Date(now),
  f=>f.customer.status='inactive',
  f=>f.assignment.billingState='blocked',
  f=>f.assignment.manualState='suspended',
  f=>f.assignment.fup={desired:'blocked'},
  f=>f.assignment.fup={desired:'throttled'},
  f=>f.assignment.routerId='f'.repeat(24),
  f=>f.assignment.radiusServerId='f'.repeat(24),
  f=>f.customer.tenantId='f'.repeat(24),
  f=>f.plan.tenantId='f'.repeat(24),
  f=>f.binding.enabled=false,
  f=>f.assignment.provisioningPassword='plaintext',
  f=>f.assignment.pppProfile='invalid"\nDEFAULT'
 ]){const f=make();mutate(f);assert.deepEqual(compile([f],()=>assert.fail('not authorized to decrypt')).accounts,[]);}
 assert.deepEqual(compile([make()],()=>{throw Error('bad key')}).accounts,[]);
 assert.deepEqual(compile([make()],()=> 'bad"\nAccept').accounts,[]);
});
test('ambiguous same-router username rejected; identical usernames on different NAS remain independent',()=>{
 const a=make(),b=make();
 assert.throws(()=>compile([a,b]),/Ambiguous/);
 const anotherRouter='f'.repeat(24);
 b.binding.routerId=anotherRouter;b.assignment.routerId=anotherRouter;
 assert.equal(compile([a,b]).accounts.length,2);
});
test('strict database scope includes RADIUS-only, exact tenant and exact approved router',async()=>{
 const f=make();const query=rows=>({select:()=>query(rows),limit:()=>query(rows),lean:async()=>rows});
 const deps={
  Router:{exists:async q=>{assert.deepEqual(q,{_id:routerId,tenant:tenantId});return true;}},
  RadiusServer:{exists:async q=>{assert.deepEqual(q,{_id:radiusServerId,tenantId,enabled:true});return true;}},
  Assignment:{find:q=>{assert.deepEqual(q,{tenantId,routerId,radiusServerId,authenticationMode:'radius',accessType:'pppoe',status:{$ne:'released'}});return query([f.assignment]);}},
  Customer:{findOne:q=>{assert.deepEqual(q,{_id:cid,tenantId});return query(f.customer);}},
  Plan:{findOne:q=>{assert.deepEqual(q,{_id:pid,tenantId});return query(f.plan);}},
  entitlements:async q=>{assert.deepEqual(q,{tenantId,customerId:cid});return f.entitlements;},
  decrypt:()=> 'Fixture123!'
 };
 assert.equal((await loadPaidRouterPolicy(binding,{now},deps)).accounts.length,1);
 await assert.rejects(loadPaidRouterPolicy({...binding,enabled:false},{now},deps),/Invalid approved NAS binding/);
});

test('explicit platform-approved cohort is included in the database selector',async()=>{
 const f=make(),scope=['1'.repeat(24)];
 const query=rows=>({select:()=>query(rows),limit:()=>query(rows),lean:async()=>rows});
 const deps={
  Router:{exists:async()=>true},RadiusServer:{exists:async()=>true},
  Assignment:{find:q=>{assert.deepEqual(q._id,{$in:scope});return query([f.assignment]);}},
  Customer:{findOne:()=>query(f.customer)},Plan:{findOne:()=>query(f.plan)},
  entitlements:async()=>f.entitlements,decrypt:()=> 'Fixture123!'
 };
 await loadPaidRouterPolicy({...binding,approvedAssignmentIds:scope},{now},deps);
});
