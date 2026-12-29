'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {stage,safeBinding}=require('../services/managedRadiusBindingService');
const [tenantId,routerId,radiusServerId,adminId,assignmentId]=['a','b','c','d','e'].map(x=>x.repeat(24));
const input={tenantId,routerId,radiusServerId,adminId,assignmentIds:[assignmentId]};
function fixture(){
 let count=0,n=1;
 const query=row=>({select:()=>({lean:async()=>row})});
 const deps={env:{MANAGED_RADIUS_SYNC_ENABLED:'true',WG_RELAY_MODE:'managed',WG_MANAGED_TUNNEL_HUB_IP:'10.77.0.1'},
  Router:{findOne:q=>{assert.deepEqual(q,{_id:routerId,tenant:tenantId});return query({host:'10.77.0.2'})}},
  RadiusServer:{findOne:q=>{assert.equal(q.tenantId,tenantId);assert.equal(q._id,radiusServerId);return query({host:'10.77.0.1'})}},
  Assignment:{find:q=>{assert.deepEqual(q._id,{$in:[assignmentId]});assert.equal(q.authenticationMode,'radius');assert.equal(q.tenantId,tenantId);return query([{_id:assignmentId}])}},
  Binding:{create:async row=>{count++;assert.equal(row.enabled,false);return {_id:'f'.repeat(24),...row}}},
  sourceCheck:async()=>true,encrypt:x=>'enc:v1:'+x,makeSecret:()=>Buffer.alloc(32,n++).toString('base64'),transaction:async work=>work()
 };
 return {deps,count:()=>count};
}
test('platform stages exact cohort disabled, credentials appear only in one-time response',async()=>{
 const f=fixture();const result=await stage(input,f.deps);
 assert.equal(result.binding.enabled,false);
 assert.equal(result.binding.approvedAssignmentIds[0],assignmentId);
 assert.notEqual(result.privateGatewayCredentials.gatewayToken,result.privateGatewayCredentials.policyKey);
 assert.equal(result.binding.policyKey,undefined);assert.equal(result.binding.gatewayTokenDigest,undefined);
 assert.equal(safeBinding({...result.binding,policyKey:'hidden',gatewayTokenDigest:'hidden'}).policyKey,undefined);
 assert.equal(f.count(),1);
});
test('foreign cohort, unapproved router, wrong RADIUS host fail without creating binding',async()=>{
 for(const modify of [d=>d.sourceCheck=async()=>false,d=>d.Assignment.find=()=>({select:()=>({lean:async()=>[]})}),d=>d.RadiusServer.findOne=()=>({select:()=>({lean:async()=>({host:'10.77.0.99'})})})]){
  const f=fixture();modify(f.deps);await assert.rejects(stage(input,f.deps));assert.equal(f.count(),0);
 }
});
test('staged readiness proves both credentials, is time-bound and rejects replay',async()=>{
 const {recordReady,probeMac}=require('../services/managedRadiusBindingService');
 const {tokenDigest}=require('../services/managedRadiusSnapshotService');
 const bindingId='f'.repeat(24),token=Buffer.alloc(32,8).toString('base64'),material=Buffer.alloc(32,9).toString('base64'),now=()=>1700000000000;
 const input={bindingId,token,nonce:'a'.repeat(32),timestamp:1700000000};input.proof=probeMac(input,material);
 const b={approvedBy:adminId,gatewayTokenDigest:tokenDigest(token),policyKey:'enc:v1:fixture'};
 let nonce=null;
 const deps={env:{MANAGED_RADIUS_SYNC_ENABLED:'true'},sourceCheck:async()=>true,decrypt:()=>material,now,Binding:{
  findOne:()=>({select:()=>({lean:async()=>b})}),
  updateOne:async(q,u)=>{if(q.gatewayProbeNonce.$ne===nonce)return {matchedCount:0};nonce=u.$set.gatewayProbeNonce;return {matchedCount:1}}
 }};
 assert.deepEqual(await recordReady(input,deps),{gatewayReady:true,authorizationEnabled:false});
 await assert.rejects(recordReady(input,deps),e=>e.statusCode===409);
 await assert.rejects(recordReady({...input,timestamp:1699999900},deps),e=>e.statusCode===401);
});
test('activation refuses an active session or a matching local PPPoE secret',async()=>{
 const {activate}=require('../services/managedRadiusBindingService');
 const bindingId='f'.repeat(24),now=()=>1700000000000;
 const row={_id:bindingId,tenantId,routerId,radiusServerId,approvedAssignmentIds:[assignmentId],gatewayReadyAt:new Date(now()),revision:0,enabled:false};
 let shadow=[],active=[],changed=0;
 const deps={env:{MANAGED_RADIUS_SYNC_ENABLED:'true'},sourceCheck:async()=>true,now,
  Binding:{findOne:()=>({lean:async()=>row}),findOneAndUpdate:()=>({lean:async()=>{changed++;return {...row,enabled:true}}})},
  Assignment:{find:()=>({select:()=>({lean:async()=>[{username:'test'}]})})},
  send:async path=>path==='/ppp/secret/print'?shadow:active
 };
 const args={bindingId,confirmBindingId:bindingId};
 shadow=[{name:'test',disabled:true}];await assert.rejects(activate(args,deps),e=>e.statusCode===409);
 shadow=[];active=[{name:'test'}];await assert.rejects(activate(args,deps),e=>e.statusCode===409);
 assert.equal(changed,0);
 active=[];assert.equal((await activate(args,deps)).enabled,true);assert.equal(changed,1);
});
