'use strict';
const {createHash,timingSafeEqual}=require('node:crypto');
const {encryptPolicy,key}=require('./managedRadiusPolicyEnvelope');
const {loadPaidRouterPolicy}=require('./managedRadiusPaidPolicy');
const ID=/^[a-f0-9]{24}$/;
const NONCE=/^[a-f0-9]{32}$/;
const deny=()=>Object.assign(Error('RADIUS snapshot unavailable'),{statusCode:401});
const unavailable=()=>Object.assign(Error('RADIUS snapshot unavailable'),{statusCode:503});
const id=x=>String(x||'');
function tokenDigest(value){
  return createHash('sha256').update(key(value)).digest('hex');
}
function tokenMatches(value,digest){
  try{
    if(typeof digest!=='string'||!/^[a-f0-9]{64}$/.test(digest))return false;
    return timingSafeEqual(Buffer.from(tokenDigest(value),'hex'),Buffer.from(digest,'hex'));
  }catch{return false;}
}
async function approvedSource(binding,{env=process.env,Router,Route}={}){
  const routerModel=Router||require('../models/MikrotikConnection');
  const record=await routerModel.findOne({_id:binding.routerId,tenant:binding.tenantId}).select('host port tls connectionMode').lean();
  if(!record||record.connectionMode!=='wireguard'||record.host!==binding.sourceIp||record.tls||Number(record.port)!==8728)return false;
  const relay=require('./managedWireGuardRelay');
  if(!relay.managedModeEnabled(env))return false;
  const legacy=relay.staticBinding(binding.tenantId,binding.routerId,env);
  if(legacy)return legacy.tunnelHost===binding.sourceIp;
  const routeModel=Route||require('../models/ManagedWireGuardRoute');
  const route=await routeModel.findOne({tenantId:binding.tenantId,routerId:binding.routerId,enabled:true,revokedAt:null,approvedBy:{$ne:null}}).lean();
  return !!route&&route.tunnelHost===binding.sourceIp&&relay.validTunnel(route.tunnelHost,relay.settings(env))&&relay.key(route.peerPublicKey)&&ID.test(id(route.approvedBy));
}
// Intentionally unmounted until the gateway sync/ACK/revocation lifecycle
// and in-place migration acceptance tests are implemented. The binding is
// looked up by ID, never inferred from tenant headers or credentials.
async function issueSnapshot({bindingId,token,requestNonce},{env=process.env,Binding,transaction,sourceCheck=approvedSource,compile=loadPaidRouterPolicy,expire, decrypt,now=Date.now}={}){
  if(env.MANAGED_RADIUS_SYNC_ENABLED!=='true')throw Object.assign(Error('RADIUS sync disabled'),{statusCode:404});
  if(!ID.test(bindingId||'')||!NONCE.test(requestNonce||'')||typeof token!=='string')throw deny();
  const model=Binding||require('../models/ManagedRadiusBinding');
  const transact=transaction||require('./financialTransaction').financialTransaction;
  const reveal=decrypt||require('../security/fieldEncryption').decryptField;
  return transact(async()=>{
    const binding=await model.findOne({_id:bindingId,enabled:true,revokedAt:null}).select('+gatewayTokenDigest +policyKey').lean();
    if(!binding||!ID.test(id(binding.approvedBy))||!tokenMatches(token,binding.gatewayTokenDigest))throw deny();
    if(!await sourceCheck(binding,{env}))throw deny();
    const scope=binding.approvedAssignmentIds;
    if(!Array.isArray(scope)||scope.length>4096||scope.some(v=>!ID.test(id(v)))||new Set(scope.map(id)).size!==scope.length)throw unavailable();
    if(!Number.isSafeInteger(binding.revision)||binding.revision<0||binding.revision>=Number.MAX_SAFE_INTEGER||!Number.isSafeInteger(binding.desiredGeneration)||binding.desiredGeneration<0)throw unavailable();
    if(typeof binding.policyKey!=='string'||!binding.policyKey.startsWith('enc:v1:'))throw unavailable();
    const keyMaterial=reveal(binding.policyKey);
    if(tokenMatches(keyMaterial,binding.gatewayTokenDigest))throw unavailable();
    key(keyMaterial);
    // Acquire the binding write lock before reading the paid entitlement snapshot.
    // Concurrent issue/revoke transactions must conflict rather than reusing a revision.
    const result=await model.updateOne({_id:binding._id,revision:binding.revision,desiredGeneration:binding.desiredGeneration,enabled:true,revokedAt:null,gatewayTokenDigest:binding.gatewayTokenDigest},{$inc:{revision:1}});
    if(result.modifiedCount!==1)throw unavailable();
    const time=now();
    const expired=await (expire||require('./managedRadiusPaymentIntent').expireApproved)(binding,time);
    const generation=binding.desiredGeneration+(expired?1:0);
    if(!Number.isSafeInteger(generation))throw unavailable();
    const policy=await compile(binding,{now:time,leaseSeconds:21600});
    const issued=await model.updateOne({_id:binding._id,revision:binding.revision+1,desiredGeneration:binding.desiredGeneration},{$set:{desiredGeneration:generation,issuedGeneration:generation,issuedAllowed:policy.accounts.map(({username,validUntil})=>({username,validUntil})),issuedExpiresAt:policy.expiresAt}});
    if(issued.matchedCount!==1)throw unavailable();
    return encryptPolicy({binding,revision:binding.revision+1,generation,requestNonce,policy,keyMaterial});
  });
}
module.exports={issueSnapshot,approvedSource,tokenMatches,tokenDigest};
