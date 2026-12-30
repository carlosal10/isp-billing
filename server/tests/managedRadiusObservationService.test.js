'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {observe}=require('../services/managedRadiusObservationService');
const {receiptMac}=require('../services/managedRadiusReceiptService');
const {tokenDigest}=require('../services/managedRadiusSnapshotService');
const [bindingId,tenantId,routerId,radiusServerId,assignmentId]=['a','b','c','d','e'].map(x=>x.repeat(24));
const token=Buffer.alloc(32,1).toString('base64'),secret=Buffer.alloc(32,2).toString('base64'),now=()=>new Date(1700000000000);
const input={bindingId,token,revision:3,generation:7};input.proof=receiptMac(input,secret);
function fixture(){
 const b={_id:bindingId,tenantId,routerId,radiusServerId,approvedBy:'f'.repeat(24),approvedAssignmentIds:[assignmentId],revision:3,desiredGeneration:7,acknowledgedRevision:3,acknowledgedGeneration:7,issuedAllowed:[],issuedExpiresAt:1700000600,gatewayTokenDigest:tokenDigest(token),policyKey:'enc:v1:fixture'};
 const assignment={_id:assignmentId,username:'test',desiredState:'suspended',accessRevision:2,credentialVersion:1};
 let updated=0,shadow=[],active=[];
 const deps={env:{MANAGED_RADIUS_SYNC_ENABLED:'true'},sourceCheck:async()=>true,decrypt:()=>secret,now,transaction:async work=>work(),
  Binding:{findOne:()=>({select:()=>({lean:async()=>b})}),updateOne:async q=>{assert.equal(q.desiredGeneration,7);return {matchedCount:1}}},
  Assignment:{find:q=>{assert.deepEqual(q._id,{$in:[assignmentId]});assert.equal(q.routerId,routerId);return {select:()=>({limit:()=>({lean:async()=>[assignment]})})}},
    updateOne:async(q,u)=>{assert.equal(q.accessRevision,2);assert.equal(q.routerId,routerId);assert.equal(u.$set.observedState,assignment.desiredState);updated++;return {matchedCount:1}}},
  send:async(path,words,context)=>{assert.equal(context.tenantId,tenantId);assert.equal(context.serverId,routerId);assert.ok(words.includes('?name=test'));return path==='/ppp/secret/print'?shadow:active}
 };
 return {b,assignment,deps,updated:()=>updated,shadow:r=>shadow=r,active:r=>active=r};
}
test('deny confirmation requires no exact active session and no local account shadow',async()=>{
 const f=fixture();f.active([{name:'test',service:'pppoe'}]);assert.deepEqual(await observe(input,f.deps),{confirmed:0,pending:1,confirmedDenied:[]});
 f.active([]);f.shadow([{name:'test',disabled:'yes'}]);assert.deepEqual(await observe(input,f.deps),{confirmed:0,pending:1,confirmedDenied:[]});
 f.shadow([]);assert.deepEqual(await observe(input,f.deps),{confirmed:1,pending:0,confirmedDenied:['test']});assert.equal(f.updated(),1);
});
test('paid offline or policy mismatch never becomes router-confirmed present',async()=>{
 const f=fixture();f.assignment.desiredState='present';f.active([{name:'test',service:'pppoe',radius:'yes'}]);
 assert.deepEqual(await observe(input,f.deps),{confirmed:0,pending:1,confirmedDenied:[]});
 f.b.issuedAllowed=[{username:'test',validUntil:1700003600}];f.active([]);assert.deepEqual(await observe(input,f.deps),{confirmed:0,pending:1,confirmedDenied:[]});
 f.active([{name:'test',service:'pppoe',radius:'yes'}]);assert.deepEqual(await observe(input,f.deps),{confirmed:1,pending:0,confirmedDenied:[]});
 f.b.desiredGeneration=8;await assert.rejects(observe(input,f.deps),err=>err.statusCode===409);
});

test('legacy session confirmation requires exact single verified CPE MAC',async()=>{
 const f=fixture();f.assignment.desiredState='present';f.assignment.macAddress='AA:BB:CC:DD:EE:FF';f.assignment.radiusMigration={legacyCredential:{callerId:f.assignment.macAddress}};
 f.b.issuedAllowed=[{username:'test',validUntil:1700003600}];
 const row={name:'test',service:'pppoe',radius:'yes'};
 for(const sessions of [[row],[{...row,'caller-id':'AA:BB:CC:DD:EE:EE'}],[row,row]]){f.active(sessions);assert.equal((await observe(input,f.deps)).pending,1);}
 f.active([{...row,'caller-id':f.assignment.macAddress}]);assert.equal((await observe(input,f.deps)).confirmed,1);
});
