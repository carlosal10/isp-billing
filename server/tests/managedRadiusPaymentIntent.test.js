'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {synchronize}=require('../services/managedRadiusPaymentIntent');
const [tenantId,routerId,radiusServerId,customerId,assignmentId,bindingId,adminId]=['a','b','c','d','e','f','1'].map(x=>x.repeat(24));
const now=1700000000000;
function fixture(){
 let saves=0,updates=0,lookups=0,approved=true;
 const a={_id:assignmentId,tenantId,routerId,radiusServerId,customerId,authenticationMode:'radius',accessType:'pppoe',status:'active',manualState:'present',billingState:'allowed',desiredState:'present',accessRevision:0,async save(){saves++}};
 const c={_id:customerId,tenantId,status:'active',expiryDate:new Date(now+60000)};
 const deps={env:{MANAGED_RADIUS_SYNC_ENABLED:'true'},now:()=>now,
  Assignment:{find:async q=>{lookups++;assert.equal(q.tenantId,tenantId);assert.equal(q.customerId,customerId);assert.equal(q.authenticationMode,'radius');return [a]}},
  Binding:{findOne:async q=>{assert.equal(q.tenantId,tenantId);assert.equal(q.routerId,routerId);assert.equal(q.approvedAssignmentIds,assignmentId);assert.equal(q.enabled,true);return approved?{_id:bindingId,approvedBy:adminId}:null},
   updateOne:async(q,u)=>{assert.equal(q._id,bindingId);assert.equal(q.approvedAssignmentIds,assignmentId);assert.deepEqual(u,{$inc:{desiredGeneration:1}});updates++;return {modifiedCount:1}}}
 };
 return {a,c,deps,counts:()=>[lookups,saves,updates],deny:()=>approved=false};
}
test('full renewal dirties policy without resetting manual suspension',async()=>{
 const f=fixture();f.a.manualState='suspended';f.a.desiredState='suspended';
 assert.deepEqual(await synchronize(f.c,f.deps),[bindingId]);
 assert.equal(f.a.desiredState,'suspended');assert.deepEqual(f.counts(),[1,0,1]);
});
test('unpaid denies, later paid renewal restores existing assignment intent',async()=>{
 const {a,c,deps,counts}=fixture();
 c.status='inactive';await synchronize(c,deps);
 assert.equal(a.billingState,'blocked');assert.equal(a.desiredState,'suspended');
 c.status='active';await synchronize(c,deps);
 assert.equal(a.billingState,'allowed');assert.equal(a.desiredState,'present');assert.equal(a.accessRevision,2);
 assert.deepEqual(counts(),[2,2,2]);
});
test('disabled feature and unapproved assignment never mutate',async()=>{
 const f=fixture();assert.deepEqual(await synchronize(f.c,{...f.deps,env:{}}),[]);assert.deepEqual(f.counts(),[0,0,0]);
 f.deny();assert.deepEqual(await synchronize(f.c,f.deps),[]);assert.deepEqual(f.counts(),[1,0,0]);
});
