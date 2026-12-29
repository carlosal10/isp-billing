'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {receiptMac,acknowledge}=require('../services/managedRadiusReceiptService');
const {tokenDigest}=require('../services/managedRadiusSnapshotService');
const bindingId='a'.repeat(24),token=Buffer.alloc(32,1).toString('base64'),key=Buffer.alloc(32,2).toString('base64');
const input={bindingId,token,revision:3,generation:7};input.proof=receiptMac(input,key);
function fixture(){
 const row={approvedBy:'f'.repeat(24),revision:3,issuedGeneration:7,desiredGeneration:7,gatewayTokenDigest:tokenDigest(token),policyKey:'enc:v1:fixture'};
 let updates=0;
 const deps={env:{MANAGED_RADIUS_SYNC_ENABLED:'true'},sourceCheck:async()=>true,decrypt:()=>key,Binding:{
  findOne:()=>({select:()=>({lean:async()=>row})}),
  updateOne:async (q,u)=>{assert.equal(q.revision,3);assert.equal(q.desiredGeneration,7);assert.equal(u.$set.acknowledgedGeneration,7);assert.equal(u.$set.observedState,undefined);updates++;return {matchedCount:1}}
 }};
 return {row,deps,updates:()=>updates};
}
test('valid receipt proves cache import only and binds exact generation',async()=>{
 const f=fixture();assert.deepEqual(await acknowledge(input,f.deps),{revision:3,generation:7,confirmation:'cache-applied'});assert.equal(f.updates(),1);
});
test('forged and stale receipts cannot clear a newer payment',async()=>{
 for(const edit of [x=>x.row.desiredGeneration=8,x=>x.row.revision=4,x=>x.deps.sourceCheck=async()=>false,x=>x.deps.decrypt=()=>Buffer.alloc(32,8).toString('base64')]){
  const f=fixture();edit(f);await assert.rejects(acknowledge(input,f.deps));assert.equal(f.updates(),0);
 }
});
