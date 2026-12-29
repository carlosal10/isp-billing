'use strict';
// Wire format for a per-NAS, authenticated, encrypted snapshot. The caller
// must first authenticate the gateway and authorize its exact binding.
const crypto = require('node:crypto');
const ID = /^[a-f0-9]{24}$/;
const B64 = /^[A-Za-z0-9+/]{43}=$/;
const NONCE = /^[a-f0-9]{32}$/;
const MAX_CLEAR = 1024 * 1024;
const key = material => {
  if(typeof material !== 'string' || !B64.test(material)) throw Error('Invalid policy key');
  const k = Buffer.from(material,'base64');
  if(k.length !== 32 || k.toString('base64') !== material) throw Error('Invalid policy key');
  return k;
};
function header({bindingId,tenantId,routerId,radiusServerId,revision,generation=0,requestNonce}) {
  if(![bindingId,tenantId,routerId,radiusServerId].every(v=>typeof v==='string'&&ID.test(v)) ||
    !Number.isSafeInteger(revision)||revision<1||!Number.isSafeInteger(generation)||generation<0||typeof requestNonce!=='string'||!NONCE.test(requestNonce)) throw Error('Invalid policy metadata');
  return {version:1,bindingId,tenantId,routerId,radiusServerId,revision,generation,requestNonce};
}
function aad(meta){
  return Buffer.from(['swiftbridge-radius-sync-v1',meta.bindingId,meta.tenantId,meta.routerId,meta.radiusServerId,String(meta.revision),String(meta.generation),meta.requestNonce].join(':'));
}
function encryptPolicy({binding,revision,generation=0,requestNonce,policy,keyMaterial}){
  const meta=header({bindingId:String(binding._id),tenantId:String(binding.tenantId),routerId:String(binding.routerId),radiusServerId:String(binding.radiusServerId),revision,generation,requestNonce});
  if(binding.enabled!==true||!binding.approvedBy||policy?.mode!=='billing'||!Array.isArray(policy.accounts)||
      policy.accounts.some(r=>r.tenantId!==meta.tenantId||r.routerId!==meta.routerId))throw Error('Unapproved or mismatched policy');
  const clear=Buffer.from(JSON.stringify(policy),'utf8');
  if(clear.length>MAX_CLEAR)throw Error('Policy too large');
  const nonce=crypto.randomBytes(12), cipher=crypto.createCipheriv('aes-256-gcm',key(keyMaterial),nonce);
  cipher.setAAD(aad(meta));
  const sealed=Buffer.concat([cipher.update(clear),cipher.final(),cipher.getAuthTag()]);
  return {...meta,nonce:nonce.toString('base64'),sealed:sealed.toString('base64')};
}
module.exports={encryptPolicy,header,aad,key};
