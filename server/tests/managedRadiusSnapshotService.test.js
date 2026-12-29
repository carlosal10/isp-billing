'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {issueSnapshot,tokenDigest,tokenMatches}=require('../services/managedRadiusSnapshotService');
const [bindingId,tenantId,routerId,radiusServerId,approvedBy]=['a','b','c','d','e'].map(x=>x.repeat(24));
const token=Buffer.alloc(32,1).toString('base64'),secret=Buffer.alloc(32,2).toString('base64');
const requestNonce='f'.repeat(32),now=1700000000000;
function fixture(){
 const row={_id:bindingId,tenantId,routerId,radiusServerId,approvedBy,approvedAssignmentIds:[],enabled:true,policyKey:'enc:v1:test',gatewayTokenDigest:tokenDigest(token),revision:0,desiredGeneration:7};
 let inc=0,compileCount=0;
 const deps={env:{MANAGED_RADIUS_SYNC_ENABLED:'true'},Binding:{
  findOne(q){assert.deepEqual(q,{_id:bindingId,enabled:true,revokedAt:null});return {select:()=>({lean:async()=>({...row})})};},
  async updateOne(q,update){assert.equal(q.revision,row.revision);if(update.$inc){assert.equal(q.gatewayTokenDigest,row.gatewayTokenDigest);assert.deepEqual(update,{$inc:{revision:1}});row.revision++;inc++;return {modifiedCount:1};}assert.deepEqual(update.$set.issuedAllowed,[]);return {matchedCount:1};}},
  transaction:async work=>work(),expire:async()=>false,sourceCheck:async b=>b.routerId===routerId,
  compile:async (b,o)=>{compileCount++;assert.equal(b.tenantId,tenantId);assert.equal(o.now,now);return {version:1,mode:'billing',issuedAt:now/1000,expiresAt:now/1000+21600,accounts:[]};},
  decrypt:()=>secret,now:()=>now};
 return {row,deps,counts:()=>[inc,compileCount]};
}
test('per-binding secret and monotonic revision before snapshot compilation',async()=>{
 const {deps,counts}=fixture();
 const first=await issueSnapshot({bindingId,token,requestNonce},deps);
 assert.equal(first.revision,1);assert.equal(first.generation,7);
 assert.equal((await issueSnapshot({bindingId,token,requestNonce},deps)).revision,2);
 assert.deepEqual(counts(),[2,2]);
 assert.ok(tokenMatches(token,tokenDigest(token)));
 assert.ok(!tokenMatches(secret,tokenDigest(token)));
});
test('disabled or foreign credentials and unapproved source never compile or mutate',async()=>{
 for(const edit of [
  x=>x.deps.env={},x=>x.row.gatewayTokenDigest=tokenDigest(secret),x=>x.row.approvedBy=null,
  x=>x.deps.sourceCheck=async()=>false,x=>x.row.approvedAssignmentIds=null,x=>x.deps.decrypt=()=>token,x=>x.row.policyKey='plaintext'
 ]){
  const f=fixture();edit(f);
  await assert.rejects(issueSnapshot({bindingId,token,requestNonce},f.deps),/RADIUS/);
  assert.deepEqual(f.counts(),[0,0]);
 }
});
