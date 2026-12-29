'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {prepare,backupName}=require('../services/managedRadiusMigrationService');
const [tenantId,assignmentId,radiusServerId,adminId,routerId,customerId]=['a','b','c','d','e','f'].map(x=>x.repeat(24));
const input={tenantId,assignmentId,radiusServerId,adminId,confirmAssignmentId:assignmentId,password:'ExistingPass123'};
function fixture(){
 const a={_id:assignmentId,tenantId,routerId,customerId,username:'original',pppProfile:'Basic',provisioningMode:'link',linkedAccount:{routerId:'*14'},accessRevision:1,credentialVersion:0};
 const backup={'.id':'*14',name:backupName(assignmentId),disabled:'yes',service:'pppoe',profile:'Basic','caller-id':'AA:BB:CC:DD:EE:FF','remote-address':'10.77.0.5'};
 const writes=[],events=[];let original=[],active=[];
 const deps={env:{MANAGED_RADIUS_SYNC_ENABLED:'true',MANAGED_RADIUS_MIGRATION_ENABLED:'true',WG_RELAY_MODE:'managed',WG_MANAGED_TUNNEL_HUB_IP:'10.77.0.1'},
   Assignment:{findOne:()=>({lean:async()=>a}),findOneAndUpdate:async(q,u)=>{writes.push(u);assert.equal(q.username,'original');return {_id:assignmentId}}},
   Customer:{findOneAndUpdate:async()=>({_id:customerId})},RadiusServer:{findOne:()=>({lean:async()=>({host:'10.77.0.1'})})},
   Binding:{exists:async()=>false},Operation:{exists:async()=>false},Router:{findOne:()=>({select:()=>({lean:async()=>({host:'10.77.0.2'})})})},
   sourceCheck:async()=>true,send:async(path,words)=>path==='/ppp/active/print'?active:words.includes('?name=original')?original:[backup],
   transaction:async work=>work(),encrypt:v=>'enc:v1:'+v,audit:async doc=>events.push(doc)
 };
 return {a,backup,writes,events,deps,original:r=>original=r,active:r=>active=r};
}
test('migration preserves existing identity/profile and verifies disabled recovery backup before any database change',async()=>{
 const f=fixture();const result=await prepare(input,f.deps);
 assert.equal(result.authorizationEnabled,false);assert.equal(result.backupName,backupName(assignmentId));
 const update=f.writes[0].$set;assert.equal(update.username,undefined);
 assert.equal(update.authenticationMode,'radius');assert.equal(update.pppProfile,'Basic');
 assert.equal(update.macAddress,'AA:BB:CC:DD:EE:FF');assert.equal(update.ipAddress,'10.77.0.5');
 assert.equal(update.billingState,undefined);assert.equal(update.desiredState,undefined);
 assert.ok(!JSON.stringify(f.events).includes(input.password));
});
test('local shadow, active session, unowned backup or unsupported local override fails closed',async()=>{
 for(const edit of [x=>x.original([{name:'original'}]),x=>x.active([{name:'original'}]),x=>x.backup['.id']='*15',x=>x.backup.disabled='no',x=>x.backup['local-address']='10.0.0.1']){
  const f=fixture();edit(f);await assert.rejects(prepare(input,f.deps),e=>e.statusCode===409);assert.equal(f.writes.length,0);
 }
});
test('fallback eligibility requires settled entitlement, paid-through date and no manual suspension',async()=>{
 const {recoveryPlan}=require('../services/managedRadiusMigrationService');
 const now=()=>1700000000000;
 const row={username:'original',customerId,manualState:'present',billingState:'allowed',desiredState:'present',radiusMigration:{backupName:backupName(assignmentId),originalProfile:'Basic'}};
 let entitlements=[];
 const deps={now,Assignment:{findOne:()=>({select:()=>({lean:async()=>row})})},Customer:{findOne:()=>({select:()=>({lean:async()=>({_id:customerId,status:'active',expiryDate:new Date(now()+60000)})})})},entitlements:async()=>entitlements};
 const args={tenantId,assignmentId};
 assert.equal((await recoveryPlan(args,deps)).eligibleForManualRecovery,false);
 entitlements=[{expiryDate:new Date(now()+30000)}];assert.equal((await recoveryPlan(args,deps)).eligibleForManualRecovery,true);
 row.manualState='suspended';assert.equal((await recoveryPlan(args,deps)).eligibleForManualRecovery,false);
});
test('migration queues no concurrent reads and gives each exact command an independent realistic deadline',async()=>{
 const f=fixture(),original=f.deps.send;
 let pending=0;const checks=[];
 f.deps.send=async(path,words,context)=>{
  assert.equal(pending++,0);assert.equal(context.retryCount,1);assert.ok(context.timeoutMs>=14000&&context.timeoutMs<=15000);
  checks.push(path);
  await new Promise(resolve=>setImmediate(resolve));
  const result=await original(path,words,context);pending--;return result;
 };
 await prepare(input,f.deps);
 assert.deepEqual(checks,['/ppp/secret/print','/ppp/secret/print','/ppp/active/print']);
 assert.equal(f.writes.length,1);
});
test('router timeout fails closed with a sanitized phase-specific error and zero database changes',async()=>{
 const f=fixture();
 f.deps.send=async()=>{throw Object.assign(Error('secret-value-that-must-not-be-returned'),{code:'QUEUE_TIMEOUT'})};
 await assert.rejects(prepare(input,f.deps),e=>e.statusCode===503&&/timed out while checking the original local account/.test(e.message)&&!e.message.includes('secret-value'));
 assert.equal(f.writes.length,0);
});
