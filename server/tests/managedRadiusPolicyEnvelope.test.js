'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createDecipheriv}=require('node:crypto');
const {encryptPolicy,aad}=require('../services/managedRadiusPolicyEnvelope');
const [bindingId,tenantId,routerId,radiusServerId,approvedBy]=['a','b','c','d','e'].map(x=>x.repeat(24));
const binding={_id:bindingId,tenantId,routerId,radiusServerId,approvedBy,enabled:true};
const keyMaterial=Buffer.alloc(32,23).toString('base64');
const requestNonce='f'.repeat(32);
const policy={version:1,mode:'billing',issuedAt:1700000000,expiresAt:1700000900,accounts:[{tenantId,routerId,username:'test',password:'FakePass123',profile:'Basic',rateLimit:'7M/3M',enabled:true,validUntil:1700003600,ipAddress:null}]};
const make=(extra={})=>encryptPolicy({binding,revision:1,requestNonce,policy,keyMaterial,...extra});
test('wire snapshot uses exact binding and authenticated metadata; no clear credential',()=>{
 const envelope=make();
 assert.equal(envelope.bindingId,bindingId);assert.equal(envelope.requestNonce,requestNonce);
 assert.ok(!JSON.stringify(envelope).includes('FakePass123'));
 const raw=Buffer.from(envelope.sealed,'base64');
 const d=createDecipheriv('aes-256-gcm',Buffer.from(keyMaterial,'base64'),Buffer.from(envelope.nonce,'base64'));
 d.setAAD(aad(envelope));d.setAuthTag(raw.subarray(-16));
 assert.deepEqual(JSON.parse(Buffer.concat([d.update(raw.subarray(0,-16)),d.final()])),policy);
 assert.notEqual(make().nonce,envelope.nonce);
});
test('reject unapproved, cross-NAS, malformed, stale request metadata',()=>{
 for(const extra of [
 {binding:{...binding,enabled:false}},{binding:{...binding,approvedBy:null}},
 {policy:{...policy,accounts:[{...policy.accounts[0],routerId:'a'.repeat(24)}]}},
 {policy:{...policy,mode:'lab-only'}},{revision:0},{revision:NaN},{requestNonce:'wrong'},{keyMaterial:'not a key'}
 ])assert.throws(()=>make(extra));
});
