'use strict';
// Purpose-separated approval evidence for a live local session. No password,
// router credential or raw RADIUS session identifier in this detached proof.
const {createHmac,timingSafeEqual}=require('node:crypto');
const {normalizeMac}=require('./managedRadiusLegacyReview');
const fields=['tenantId','bindingId','assignmentId','routerId','radiusServerId','adminId','username','storedProfile','profile','routerObjectId','rateLimit','validUntil','planId','revision','desiredGeneration','accessRevision','credentialVersion'];
const identity=x=>Object.fromEntries(fields.map(k=>[k,x[k]]));
const fail=()=>Object.assign(Error('Fresh exact coordinated cutover review required while subscriber is local'),{statusCode:409});
function signature(payload,env){
 if(typeof env.JWT_SECRET!=='string'||Buffer.byteLength(env.JWT_SECRET)<32)throw fail();
 return createHmac('sha256',env.JWT_SECRET).update('swiftbridge:coordinated-radius-cutover:v1\0').update(payload).digest();
}
function issue(review,session,env,now){
 if(env.MANAGED_RADIUS_COORDINATED_CUTOVER_ENABLED!=='true'||!(/^[a-f0-9]{24}$/).test(review.adminId||'')||session?.name!==review.username||session.service!=='pppoe'||!(/^\*[a-f0-9]+$/i).test(session['.id']||'')||!normalizeMac(session['caller-id']))throw fail();
 const body={version:1,...identity(review),sessionId:session['.id'],callerId:normalizeMac(session['caller-id']),issuedAt:now,expiresAt:now+600000};
 const payload=Buffer.from(JSON.stringify(body)).toString('base64url');
 return {callerId:body.callerId,expiresAt:new Date(body.expiresAt),proof:payload+'.'+signature(payload,env).toString('base64url')};
}
function verify(proof,expected,env,now){
 try{
  if(env.MANAGED_RADIUS_COORDINATED_CUTOVER_ENABLED!=='true'||typeof proof!=='string'||proof.length>4096)throw fail();
  const parts=proof.split('.');if(parts.length!==2||!parts.every(p=>/^[A-Za-z0-9_-]+$/.test(p)))throw fail();
  const [payload,sig]=parts,actual=Buffer.from(sig,'base64url'),expectedSig=signature(payload,env);
  if(actual.length!==expectedSig.length||!timingSafeEqual(actual,expectedSig))throw fail();
  const d=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));
  if(d.version!==1||!Number.isSafeInteger(d.issuedAt)||d.issuedAt>now||d.expiresAt!==d.issuedAt+600000||d.expiresAt<=now||JSON.stringify(identity(d))!==JSON.stringify(identity(expected))||!/^\*[a-f0-9]+$/i.test(d.sessionId)||normalizeMac(d.callerId)!==d.callerId)throw fail();
  return {sessionId:d.sessionId,callerId:d.callerId,issuedAt:d.issuedAt,expiresAt:d.expiresAt};
 }catch{throw fail();}
}
module.exports={issue,verify};
