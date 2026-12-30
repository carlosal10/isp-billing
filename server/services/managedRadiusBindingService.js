'use strict';
const {randomBytes,createHmac,timingSafeEqual}=require('node:crypto');
const {tokenDigest,tokenMatches,approvedSource}=require('./managedRadiusSnapshotService');
const {key}=require('./managedRadiusPolicyEnvelope');
const {staticBinding}=require('./managedWireGuardRelay');
const {createManagedRadiusReader}=require('./managedRadiusRouterReads');
const ID=/^[a-f0-9]{24}$/;
const valid=v=>typeof v==='string'&&ID.test(v);
const fail=(statusCode,message)=>Object.assign(Error(message),{statusCode});
function safeBinding(row){
 const r=typeof row.toObject==='function'?row.toObject():row;
 const {_id,tenantId,routerId,radiusServerId,sourceIp,approvedBy,approvedAssignmentIds,enabled,revokedAt,revision,desiredGeneration,acknowledgedGeneration,lastCacheAckAt,legacyCapabilityAt,legacyCapabilityRevision,legacyCapabilityGeneration,gatewayReadyAt,retiring,activatedAt}=r;
 return {_id,tenantId,routerId,radiusServerId,sourceIp,approvedBy,approvedAssignmentIds,enabled,revokedAt,revision,desiredGeneration,acknowledgedGeneration,lastCacheAckAt,legacyCapabilityAt,legacyCapabilityRevision,legacyCapabilityGeneration,gatewayReadyAt,retiring,activatedAt};
}
async function stage({tenantId,routerId,radiusServerId,assignmentIds,adminId},{env=process.env,Binding,Router,RadiusServer,Assignment,sourceCheck=approvedSource,encrypt,makeSecret=()=>randomBytes(32).toString('base64'),transaction}={}){
 if(env.MANAGED_RADIUS_SYNC_ENABLED!=='true')throw fail(404,'Managed RADIUS synchronization disabled');
 if(![tenantId,routerId,radiusServerId,adminId].every(valid)||!Array.isArray(assignmentIds)||assignmentIds.length<1||assignmentIds.length>50||assignmentIds.some(v=>!valid(v))||new Set(assignmentIds).size!==assignmentIds.length)throw fail(400,'Select a specific approved cohort of 1–50 RADIUS assignments');
 const B=Binding||require('../models/ManagedRadiusBinding');
 const R=Router||require('../models/MikrotikConnection');
 const S=RadiusServer||require('../models/RadiusServer');
 const A=Assignment||require('../models/NetworkAssignment');
 const seal=encrypt||require('../security/fieldEncryption').encryptField;
 const transact=transaction||require('./financialTransaction').financialTransaction;
 return transact(async()=>{
  const router=await R.findOne({_id:routerId,tenant:tenantId}).select('host').lean();
  if(!router)throw fail(404,'Router not found in workspace');
  const binding={tenantId,routerId,radiusServerId,sourceIp:router.host,approvedBy:adminId,approvedAssignmentIds:assignmentIds,enabled:false};
  if(!await sourceCheck(binding,{env}))throw fail(409,'Router lacks an approved private gateway binding');
  // The externally visible server cannot choose an arbitrary NAS destination.
  const radius=await S.findOne({_id:radiusServerId,tenantId,enabled:true,protocol:'udp',connectionMode:'wireguard',authenticationPort:1812,accountingPort:1813}).select('host managedRouterId').lean();
  const hub=staticBinding(tenantId,routerId,env)?env.MANAGED_RADIUS_LEGACY_HUB_IP:env.WG_MANAGED_TUNNEL_HUB_IP;
  if(!radius||!hub||radius.host!==hub||(radius.managedRouterId&&String(radius.managedRouterId)!==routerId))throw fail(409,'RADIUS server must use the exact approved private gateway address');
  const cohort=await A.find({_id:{$in:assignmentIds},tenantId,routerId,radiusServerId,authenticationMode:'radius',accessType:'pppoe',status:{$ne:'released'},desiredState:{$ne:'absent'}}).select('_id').lean();
  if(cohort.length!==assignmentIds.length||cohort.some(row=>!assignmentIds.includes(String(row._id))))throw fail(409,'Each assignment must be explicitly prepared for this exact RADIUS server and router');
  const gatewayToken=makeSecret(),policyKey=makeSecret();
  if(gatewayToken===policyKey)throw fail(503,'Credential generation failed');
  const created=await B.create({...binding,gatewayTokenDigest:tokenDigest(gatewayToken),policyKey:seal(policyKey)});
  // Credential handoff is a one-time super-admin response. Do not include it
  // in a list API, an audit log, or a tenant workspace.
  return {binding:safeBinding(created),privateGatewayCredentials:{gatewayToken,policyKey}};
 });
}
function probeMac({bindingId,nonce,timestamp},material){
 if(!valid(bindingId)||typeof nonce!=='string'||!/^[a-f0-9]{32}$/.test(nonce)||!Number.isSafeInteger(timestamp))throw fail(400,'Invalid gateway challenge');
 return createHmac('sha256',key(material)).update(['swiftbridge-radius-ready-v1',bindingId,nonce,String(timestamp)].join(':')).digest('hex');
}
async function recordReady({bindingId,token,nonce,timestamp,proof},{env=process.env,Binding,sourceCheck=approvedSource,decrypt,now=Date.now}={}){
 if(env.MANAGED_RADIUS_SYNC_ENABLED!=='true')throw fail(404,'Managed RADIUS disabled');
 if(!valid(bindingId)||typeof proof!=='string'||!/^[a-f0-9]{64}$/.test(proof)||Math.abs(Math.floor(now()/1000)-timestamp)>60)throw fail(401,'Invalid gateway challenge');
 const B=Binding||require('../models/ManagedRadiusBinding');
 const reveal=decrypt||require('../security/fieldEncryption').decryptField;
 const binding=await B.findOne({_id:bindingId,enabled:false,revokedAt:null}).select('+gatewayTokenDigest +policyKey').lean();
 if(!binding||!binding.approvedBy||!tokenMatches(token,binding.gatewayTokenDigest)||!await sourceCheck(binding,{env})||typeof binding.policyKey!=='string'||!binding.policyKey.startsWith('enc:v1:'))throw fail(401,'Invalid binding credential');
 const expected=probeMac({bindingId,nonce,timestamp},reveal(binding.policyKey));
 if(!timingSafeEqual(Buffer.from(proof,'hex'),Buffer.from(expected,'hex')))throw fail(401,'Invalid gateway proof');
 const result=await B.updateOne({_id:bindingId,enabled:false,revokedAt:null,gatewayTokenDigest:binding.gatewayTokenDigest,gatewayProbeNonce:{$ne:nonce}},{$set:{gatewayReadyAt:new Date(now()),gatewayProbeNonce:nonce}});
 if(!result.matchedCount)throw fail(409,'Challenge superseded or replayed');
 return {gatewayReady:true,authorizationEnabled:false};
}
async function activate({bindingId,confirmBindingId},{env=process.env,Binding,Assignment,sourceCheck=approvedSource,send,now=Date.now}={}){
 if(env.MANAGED_RADIUS_SYNC_ENABLED!=='true')throw fail(404,'Managed RADIUS disabled');
 if(!valid(bindingId)||bindingId!==confirmBindingId)throw fail(400,'Confirm the exact binding ID');
 const B=Binding||require('../models/ManagedRadiusBinding');
 const A=Assignment||require('../models/NetworkAssignment');
 const call=send||require('../utils/mikrotikConnectionManager').sendCommand;
 const binding=await B.findOne({_id:bindingId,enabled:false,revokedAt:null}).lean();
 if(!binding||!binding.gatewayReadyAt||now()-+new Date(binding.gatewayReadyAt)>600000||!await sourceCheck(binding,{env}))throw fail(409,'Fresh private gateway readiness and approved router required');
 const rows=await A.find({_id:{$in:binding.approvedAssignmentIds},tenantId:binding.tenantId,routerId:binding.routerId,radiusServerId:binding.radiusServerId,authenticationMode:'radius',accessType:'pppoe',status:{$ne:'released'},desiredState:{$ne:'absent'}}).select('username').lean();
 if(!rows.length||rows.length!==binding.approvedAssignmentIds.length)throw fail(409,'Approved cohort changed');
 const read=createManagedRadiusReader(call,{tenantId:binding.tenantId,routerId:binding.routerId});
 for(const a of rows){
  if(typeof a.username!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.@-]{0,63}$/.test(a.username))throw fail(409,'Unsupported subscriber identity');
  const secrets=await read('the original local account','/ppp/secret/print',['=.proplist=name,disabled','?name='+a.username]);
  const active=await read('the current session','/ppp/active/print',['=.proplist=name,service','?name='+a.username]);
  if(!Array.isArray(secrets)||!Array.isArray(active)||secrets.some(r=>r.name===a.username)||active.some(r=>r.name===a.username))throw fail(409,'Local account shadow or active session remains; do not activate before the controlled cutover');
 }
 const updated=await B.findOneAndUpdate({_id:bindingId,enabled:false,revokedAt:null,gatewayReadyAt:binding.gatewayReadyAt,revision:binding.revision},{$set:{enabled:true,activatedAt:new Date(now())},$inc:{desiredGeneration:1}},{new:true}).lean();
 if(!updated)throw fail(409,'Binding changed');
 // A failed wake does not revoke approval; the durable generation remains.
 try{await require('./managedRadiusWake').notify(bindingId,{env});}catch{}
 return safeBinding(updated);
}
module.exports={stage,safeBinding,probeMac,recordReady,activate};
