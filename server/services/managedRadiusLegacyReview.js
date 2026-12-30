'use strict';
// Detached, purpose-separated, short-lived evidence of the MAC observed on an
// exact authenticated local session. No password, router write or DB mutation.
const {createHmac,timingSafeEqual}=require('node:crypto');
const LEGACY_PASSWORD=/^[A-Za-z0-9!@#%&*+=_.?~-]{5,7}$/;
const MAC=/^(?:[A-F0-9]{2}:){5}[A-F0-9]{2}$/;
const FAIL=()=>Object.assign(Error('Fresh exact legacy credential review with verified CPE MAC required'),{statusCode:409});
function normalizeMac(value){
 if(typeof value!=='string')return null;
 const mac=value.replace(/-/g,':').toUpperCase();
 return MAC.test(mac)&&mac!=='00:00:00:00:00:00'&&(parseInt(mac.slice(0,2),16)&1)===0?mac:null;
}
const enabled=env=>env.MANAGED_RADIUS_LEGACY_PASSWORD_MIGRATION_ENABLED==='true';
function ready(binding,now){
 const t=+new Date(binding?.legacyCapabilityAt);
 return !!binding?.legacyCapabilityAt&&Number.isFinite(t)&&t<=now&&now-t<=1800000&&binding.legacyCapabilityRevision===binding.revision&&binding.legacyCapabilityGeneration===binding.desiredGeneration;
}
const keys=['tenantId','bindingId','assignmentId','routerId','radiusServerId','username','storedProfile','profile','routerObjectId','rateLimit','validUntil','planId','revision','desiredGeneration','accessRevision','credentialVersion'];
function identity(input){return Object.fromEntries(keys.map(k=>[k,input[k]]));}
function signature(payload,env){
 const key=env.JWT_SECRET;
 if(typeof key!=='string'||Buffer.byteLength(key)<32)throw FAIL();
 return createHmac('sha256',key).update('swiftbridge:legacy-pppoe-review:v1\0').update(payload).digest();
}
function issue(review,{callerId,originalCallerId},env,now){
 if(!enabled(env)||!callerId||normalizeMac(callerId)!==callerId||originalCallerId&&normalizeMac(originalCallerId)!==callerId)throw FAIL();
 const body={version:1,...identity(review),callerId,originalCallerId,issuedAt:now,expiresAt:now+600000};
 const payload=Buffer.from(JSON.stringify(body)).toString('base64url');
 return {callerId,expiresAt:new Date(body.expiresAt),proof:payload+'.'+signature(payload,env).toString('base64url')};
}
function verify(proof,expected,env,now){
 try{
  if(!enabled(env)||typeof proof!=='string'||proof.length>4096)throw FAIL();
  const parts=proof.split('.');if(parts.length!==2||!parts.every(p=>/^[A-Za-z0-9_-]+$/.test(p)))throw FAIL();
  const [payload,encoded]=parts,sig=Buffer.from(encoded,'base64url'),want=signature(payload,env);
  if(sig.length!==want.length||!timingSafeEqual(sig,want))throw FAIL();
  const d=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));
  if(d.version!==1||!Number.isSafeInteger(d.issuedAt)||!Number.isSafeInteger(d.expiresAt)||d.issuedAt>now||d.expiresAt!==d.issuedAt+600000||d.expiresAt<=now||JSON.stringify(identity(d))!==JSON.stringify(identity(expected))||!d.callerId||normalizeMac(d.callerId)!==d.callerId||typeof d.originalCallerId!=='string'||d.originalCallerId&&normalizeMac(d.originalCallerId)!==d.callerId)throw FAIL();
  return {callerId:d.callerId,originalCallerId:d.originalCallerId,expiresAt:d.expiresAt};
 }catch{throw FAIL();}
}
module.exports={LEGACY_PASSWORD,normalizeMac,enabled,ready,issue,verify};
