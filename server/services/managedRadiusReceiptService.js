'use strict';
const {createHmac,timingSafeEqual}=require('node:crypto');
const {tokenMatches,approvedSource}=require('./managedRadiusSnapshotService');
const {key}=require('./managedRadiusPolicyEnvelope');
const ID=/^[a-f0-9]{24}$/;
function receiptMac({bindingId,revision,generation},material){
 if(!ID.test(bindingId||'')||!Number.isSafeInteger(revision)||revision<1||!Number.isSafeInteger(generation)||generation<0)throw Error('Invalid policy receipt');
 return createHmac('sha256',key(material)).update(['swiftbridge-radius-cache-ack-v1',bindingId,String(revision),String(generation)].join(':')).digest('hex');
}
function legacyCapabilityMac({bindingId,revision,generation},material){
 if(!ID.test(bindingId||'')||!Number.isSafeInteger(revision)||revision<1||!Number.isSafeInteger(generation)||generation<0)throw Error('Invalid legacy capability receipt');
 return createHmac('sha256',key(material)).update(['swiftbridge-radius-legacy-capability-v1',bindingId,String(revision),String(generation)].join(':')).digest('hex');
}
const reject=(statusCode=401)=>Object.assign(Error('Policy receipt refused'),{statusCode});
async function acknowledge({bindingId,token,revision,generation,proof,legacyCapabilityProof},{env=process.env,Binding,sourceCheck=approvedSource,decrypt}={}){
 if(env.MANAGED_RADIUS_SYNC_ENABLED!=='true')throw reject(404);
 if(!ID.test(bindingId||'')||typeof proof!=='string'||!/^[a-f0-9]{64}$/.test(proof))throw reject();
 const B=Binding||require('../models/ManagedRadiusBinding');
 const reveal=decrypt||require('../security/fieldEncryption').decryptField;
 const row=await B.findOne({_id:bindingId,enabled:true,revokedAt:null}).select('+gatewayTokenDigest +policyKey').lean();
 if(!row||!row.approvedBy||!tokenMatches(token,row.gatewayTokenDigest)||typeof row.policyKey!=='string'||!row.policyKey.startsWith('enc:v1:')||!await sourceCheck(row,{env}))throw reject();
 const expected=receiptMac({bindingId,revision,generation},reveal(row.policyKey));
 if(!timingSafeEqual(Buffer.from(proof,'hex'),Buffer.from(expected,'hex')))throw reject();
 const legacy=legacyCapabilityProof!==undefined;
 if(legacy&&(typeof legacyCapabilityProof!=='string'||!/^[a-f0-9]{64}$/.test(legacyCapabilityProof)||!timingSafeEqual(Buffer.from(legacyCapabilityProof,'hex'),Buffer.from(legacyCapabilityMac({bindingId,revision,generation},reveal(row.policyKey)),'hex'))))throw reject();
 // This attests cache import only. A newer payment is never cleared by an old
 // receipt; RouterOS observedState is deliberately not modified.
 if(row.revision!==revision||row.issuedGeneration!==generation||row.desiredGeneration!==generation)throw reject(409);
 const result=await B.updateOne({_id:bindingId,enabled:true,revokedAt:null,revision,issuedGeneration:generation,desiredGeneration:generation,gatewayTokenDigest:row.gatewayTokenDigest},
  {$set:{acknowledgedRevision:revision,acknowledgedGeneration:generation,lastCacheAckAt:new Date(),legacyCapabilityAt:legacy?new Date():null,legacyCapabilityRevision:legacy?revision:0,legacyCapabilityGeneration:legacy?generation:0}});
 if(!result.matchedCount)throw reject(409);
 return {revision,generation,confirmation:'cache-applied'};
}
module.exports={receiptMac,legacyCapabilityMac,acknowledge};
