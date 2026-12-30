'use strict';
// A cache receipt is not confirmation of router state. Observe only the exact
// approved assignments through existing read-only authenticated RouterOS relay.
const {receiptMac}=require('./managedRadiusReceiptService');
const {tokenMatches,approvedSource}=require('./managedRadiusSnapshotService');
const {timingSafeEqual}=require('node:crypto');
const {createManagedRadiusReader}=require('./managedRadiusRouterReads');
const {normalizeMac}=require('./managedRadiusLegacyReview');
const ID=/^[a-f0-9]{24}$/;
const fail=statusCode=>Object.assign(Error('Managed RADIUS observation unavailable'),{statusCode});
const affirmative=v=>v===true||v==='yes'||v==='true';
async function observe({bindingId,token,revision,generation,proof},{env=process.env,Binding,Assignment,sourceCheck=approvedSource,decrypt,send,transaction,now=()=>new Date()}={}){
 if(env.MANAGED_RADIUS_SYNC_ENABLED!=='true')throw fail(404);
 if(!ID.test(bindingId||'')||typeof proof!=='string'||!/^[a-f0-9]{64}$/.test(proof))throw fail(401);
 const B=Binding||require('../models/ManagedRadiusBinding');
 const A=Assignment||require('../models/NetworkAssignment');
 const reveal=decrypt||require('../security/fieldEncryption').decryptField;
 const transact=transaction||require('./financialTransaction').financialTransaction;
 const call=send||require('../utils/mikrotikConnectionManager').sendCommand;
 const b=await B.findOne({_id:bindingId,enabled:true,revokedAt:null}).select('+gatewayTokenDigest +policyKey +issuedAllowed').lean();
 if(!b||!b.approvedBy||!tokenMatches(token,b.gatewayTokenDigest)||!await sourceCheck(b,{env})||typeof b.policyKey!=='string'||!b.policyKey.startsWith('enc:v1:'))throw fail(401);
 if(!timingSafeEqual(Buffer.from(proof,'hex'),Buffer.from(receiptMac({bindingId,revision,generation},reveal(b.policyKey)),'hex')))throw fail(401);
 if(b.revision!==revision||b.desiredGeneration!==generation||b.acknowledgedRevision!==revision||b.acknowledgedGeneration!==generation)throw fail(409);
 const rows=await A.find({_id:{$in:b.approvedAssignmentIds},tenantId:b.tenantId,routerId:b.routerId,radiusServerId:b.radiusServerId,authenticationMode:'radius',accessType:'pppoe',status:{$ne:'released'}}).select('username desiredState accessRevision credentialVersion status macAddress radiusMigration.legacyCredential.callerId').limit(50).lean();
 const summary={confirmed:0,pending:0,confirmedDenied:[]};
 const read=createManagedRadiusReader(call,{tenantId:b.tenantId,routerId:b.routerId});
 for(const a of rows){
   if(typeof a.username!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.@-]{0,63}$/.test(a.username)){summary.pending++;continue;}
   try{
     const secrets=await read('the original local account','/ppp/secret/print',['=.proplist=name,disabled,service','?name='+a.username]);
     const legacyCaller=a.radiusMigration?.legacyCredential?.callerId;
     const sessions=await read('the current session','/ppp/active/print',[legacyCaller?'=.proplist=name,service,radius,caller-id':'=.proplist=name,service,radius','?name='+a.username]);
     if(!Array.isArray(secrets)||!Array.isArray(sessions)||secrets.some(r=>r.name===a.username)){summary.pending++;continue;}
     const matching=sessions.filter(r=>r.name===a.username&&r.service==='pppoe');
     const present=a.desiredState==='present';
     const time=Math.floor(+now()/1000);
     if(!Array.isArray(b.issuedAllowed)||b.issuedExpiresAt<=time){summary.pending++;continue;}
     const allowed=b.issuedAllowed.some(r=>r.username===a.username&&r.validUntil>time);
     if(present!==allowed){summary.pending++;continue;}
     // Paid users may remain offline. Do not label a policy reception as an
     // observed login unless RouterOS explicitly confirms a RADIUS session.
     if(present?!matching.some(r=>affirmative(r.radius)):matching.length>0){summary.pending++;continue;}
     if(present&&legacyCaller&&(matching.length!==1||normalizeMac(legacyCaller)!==normalizeMac(a.macAddress)||!normalizeMac(legacyCaller)||normalizeMac(matching[0]['caller-id'])!==normalizeMac(legacyCaller))){summary.pending++;continue;}
     const state=present?'present':a.desiredState==='absent'?'absent':'suspended';
     const confirmed=await transact(async()=>{
       const stillCurrent=await B.updateOne({_id:b._id,enabled:true,revokedAt:null,revision,desiredGeneration:generation,acknowledgedRevision:revision,acknowledgedGeneration:generation},{$set:{lastObservationAt:now()}});
       if(!stillCurrent.matchedCount)return false;
       const update=await A.updateOne({_id:a._id,tenantId:b.tenantId,routerId:b.routerId,authenticationMode:'radius',desiredState:a.desiredState,accessRevision:a.accessRevision,credentialVersion:a.credentialVersion},{$set:{
         observedState:state,status:state==='present'?'active':state==='absent'?'released':'suspended',lastSynchronizedAt:now(),lastError:null,
         appliedCredentialVersion:a.credentialVersion,...(state==='absent'?{releasedAt:now()}:{}),
       }});
       return update.matchedCount===1;
     });
     if(confirmed){summary.confirmed++;if(state!=='present')summary.confirmedDenied.push(a.username);}else summary.pending++;
   }catch{summary.pending++;}
 }
 return summary;
}
module.exports={observe};
