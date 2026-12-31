'use strict';
// Separate, opt-in operation for one explicitly approved existing paid local
// assignment. No router writes, credential reset, payment, or automatic fallback.
const {verifyRecovery,backupName}=require('./managedRadiusMigrationService');
const {createManagedRadiusReader}=require('./managedRadiusRouterReads');
const {eligibleTerms,eligibility}=require('./managedRadiusPaidPolicy');
const {safeBinding}=require('./managedRadiusBindingService');
const {staticBinding}=require('./managedWireGuardRelay');
const legacy=require('./managedRadiusLegacyReview');
const ID=/^[a-f0-9]{24}$/;
const PASS=/^[A-Za-z0-9!@#%&*+=_.?~-]{8,128}$/;
const PROFILE=/^[A-Za-z0-9][A-Za-z0-9_. -]{0,63}$/;
const OBJECT_ID=/^\*[a-f0-9]+$/i;
const valid=v=>typeof v==='string'&&ID.test(v);
const same=(a,b)=>String(a||'')===String(b||'');
const fail=(statusCode,message)=>Object.assign(Error(message),{statusCode});
const counter=v=>Number.isSafeInteger(v)&&v>=0&&v<Number.MAX_SAFE_INTEGER;
const normal=a=>!a.policyId&&!a.fupPolicyId&&!a.fup?.baseline&&(!a.fup?.desired||a.fup.desired==='normal')&&(!a.fup?.applied||a.fup.applied==='normal');

function context(deps){
 const env=deps.env||process.env;
 if(env.MANAGED_RADIUS_SYNC_ENABLED!=='true'||env.MANAGED_RADIUS_MIGRATION_ENABLED!=='true'||env.MANAGED_RADIUS_COHORT_EXTENSION_ENABLED!=='true')throw fail(404,'Controlled cohort extension disabled');
 return {env,A:deps.Assignment||require('../models/NetworkAssignment'),B:deps.Binding||require('../models/ManagedRadiusBinding'),C:deps.Customer||require('../models/customers'),P:deps.Plan||require('../models/plan'),S:deps.RadiusServer||require('../models/RadiusServer'),R:deps.Router||require('../models/MikrotikConnection'),O:deps.Operation||require('../models/NetworkOperation'),
  cutoverToken:deps.cutoverToken,paid:deps.entitlements||require('./settledInvoiceEntitlementService').settledInvoiceEntitlements,sourceCheck:deps.sourceCheck||require('./managedRadiusSnapshotService').approvedSource,now:deps.now||Date.now};
}
function validate({tenantId,bindingId,assignmentId,radiusServerId}){
 if(![tenantId,bindingId,assignmentId,radiusServerId].every(valid))throw fail(400,'Select the exact tenant, binding, server and single assignment');
}
function healthy(b,now){
 const scope=b?.approvedAssignmentIds;
 const ack=+new Date(b?.lastCacheAckAt);
 return b?.enabled===true&&valid(String(b.approvedBy||''))&&!b.revokedAt&&!b.retiring&&Array.isArray(scope)&&scope.length>0&&scope.length<50&&scope.every(v=>valid(String(v)))&&new Set(scope.map(String)).size===scope.length&&
  counter(b.desiredGeneration)&&counter(b.revision)&&b.desiredGeneration>0&&b.acknowledgedGeneration===b.desiredGeneration&&b.issuedGeneration===b.desiredGeneration&&b.acknowledgedRevision===b.revision&&
  Number.isFinite(ack)&&ack<=now&&now-ack<=1800000&&Number.isSafeInteger(b.issuedExpiresAt)&&b.issuedExpiresAt>Math.floor(now/1000);
}
async function loadScope({tenantId,bindingId,assignmentId,radiusServerId},c,{credential=false}={}){
 const b=await c.B.findOne({_id:bindingId,tenantId,radiusServerId,enabled:true,revokedAt:null,retiring:false}).lean();
 if(!healthy(b,c.now())||b.approvedAssignmentIds.some(v=>same(v,assignmentId)))throw fail(409,'Fresh synchronized active binding with capacity and a new assignment required');
 const query=c.A.findOne({_id:assignmentId,tenantId,routerId:b.routerId,accessType:'pppoe',authenticationMode:'local',status:'active',manualState:'present',desiredState:'present',billingState:'allowed'});
 const a=await (credential?query.select('+provisioningPassword'+(c.cutoverToken?' +radiusCutover.token':'')):c.cutoverToken?query.select('+radiusCutover.token'):query).lean();
 if(!a||!normal(a)||!counter(a.accessRevision)||!counter(a.credentialVersion)||a.radiusServerId||a.radiusMigration?.backupName)throw fail(409,'Only an existing paid active local account without FUP or previous migration is supported');
 const work=a.radiusCutover;
 if(c.cutoverToken){if(work?.status!=='running'||work.token!==c.cutoverToken||a.fup?.leaseToken!==c.cutoverToken||+new Date(a.fup.leaseUntil)<=c.now())throw fail(409,'Coordinated cutover lease changed');}
 else if(['running','uncertain'].includes(work?.status))throw fail(409,'Coordinated cutover outcome must be resolved before another review');
 if(await c.A.exists({tenantId,routerId:b.routerId,username:a.username,accessType:'pppoe',_id:{$ne:assignmentId},status:{$ne:'released'}}))throw fail(409,'Ambiguous subscriber identity on router');
 if(await c.O.exists({tenantId,assignmentId,status:{$in:['pending','processing']}}))throw fail(409,'Existing local network operation must be resolved before migration');
 const r=await c.R.findOne({_id:b.routerId,tenant:tenantId,connectionMode:'wireguard'}).select('host').lean();
 const s=await c.S.findOne({_id:radiusServerId,tenantId,enabled:true,protocol:'udp',connectionMode:'wireguard',authenticationPort:1812,accountingPort:1813}).lean();
 const hub=staticBinding(tenantId,b.routerId,c.env)?c.env.MANAGED_RADIUS_LEGACY_HUB_IP:c.env.WG_MANAGED_TUNNEL_HUB_IP;
 if(!r||r.host!==b.sourceIp||!s||!hub||s.host!==hub||(s.managedRouterId&&!same(s.managedRouterId,b.routerId))||!await c.sourceCheck(b,{env:c.env}))throw fail(409,'Exact approved private NAS and RADIUS server required');
 return {a,b};
}
async function paidFixture(a,b,c){
 const customer=await c.C.findOne({_id:a.customerId,tenantId:a.tenantId}).lean();
 const plan=customer?.plan?await c.P.findOne({_id:customer.plan,tenantId:a.tenantId}).lean():null;
 const entitlements=customer?await c.paid({tenantId:a.tenantId,customerId:a.customerId}):[];
 return {assignment:{...a,authenticationMode:'radius',radiusServerId:b.radiusServerId},customer,plan,entitlements,binding:b,now:c.now()};
}
async function verifyProfile(a,rateLimit,command){
 const read=createManagedRadiusReader(command,{tenantId:a.tenantId,routerId:a.routerId});
 const rows=await read('the existing PPP profile and rate','/ppp/profile/print',['=.proplist=name,rate-limit','?name='+a.pppProfile]);
 if(!Array.isArray(rows)||rows.length!==1||rows[0].name!==a.pppProfile||rows[0]['rate-limit']!==rateLimit)throw fail(409,'Existing PPP profile rate must exactly match the verified billing plan before extension');
}
async function extensionPlan(input,deps={}){
 const c=context(deps);validate(input);
 const {a,b}=await loadScope(input,c);
 const fixture=await paidFixture(a,b,c);
 if(!eligibleTerms(fixture))throw fail(409,'Current verified full-payment entitlement and compatible subscriber profile required');
 const command=deps.send||require('../utils/mikrotikConnectionManager').sendCommand;
 // The linked profile can be stale after an ISP changes plans. Verify the exact
 // live secret without reading a password or altering the router or database.
 const read=createManagedRadiusReader(command,{tenantId:a.tenantId,routerId:a.routerId});
 const rows=await read('the existing local PPPoE account','/ppp/secret/print',['=.proplist=.id,name,disabled,service,profile,comment,caller-id','?name='+a.username]);
 const row=Array.isArray(rows)&&rows.length===1?rows[0]:null;
 const marker='billing-assignment:'+input.assignmentId;
 const owned=row&&(a.provisioningMode==='link'?row['.id']===a.linkedAccount?.routerId:row.comment===marker);
 if(!owned||row.name!==a.username||row.service!=='pppoe'||!['no','false'].includes(String(row.disabled).toLowerCase())||typeof row['.id']!=='string'||!OBJECT_ID.test(row['.id'])||typeof row.profile!=='string'||!PROFILE.test(row.profile)||(String(row.comment||'').startsWith('billing-assignment:')&&row.comment!==marker))throw fail(409,'Exact enabled owned local PPPoE account required before extension');
 if(row.profile!==a.pppProfile&&row.comment!==marker)throw fail(409,'Changed live profile needs the exact assignment ownership marker');
 fixture.assignment.pppProfile=row.profile;
 const terms=eligibleTerms(fixture);
 if(!terms)throw fail(409,'Current verified full-payment entitlement and compatible subscriber profile required');
 await verifyProfile({...a,pppProfile:row.profile},terms.rateLimit,command);
 const review={bindingId:input.bindingId,assignmentId:input.assignmentId,username:a.username,storedProfile:a.pppProfile,profile:row.profile,routerObjectId:row['.id'],rateLimit:terms.rateLimit,validUntil:terms.validUntil,planId:String(fixture.plan._id),backupName:backupName(input.assignmentId),paidThrough:new Date(terms.validUntil*1000),revision:b.revision,desiredGeneration:b.desiredGeneration,accessRevision:a.accessRevision,credentialVersion:a.credentialVersion};
 if(c.env.MANAGED_RADIUS_COORDINATED_CUTOVER_ENABLED==='true'){
  const active=await read('the exact active local PPPoE session','/ppp/active/print',['=.proplist=.id,name,service,caller-id','?name='+a.username]);
  const session=Array.isArray(active)&&active.length===1?active[0]:null;
  if(!session||row.comment!==marker)throw fail(409,'Exact owned active local account required for coordinated review');
  review.coordinatedReview=require('./managedRadiusCutoverReview').issue({...review,tenantId:input.tenantId,routerId:String(a.routerId),radiusServerId:input.radiusServerId,adminId:input.adminId},session,c.env,c.now());
 }
 if(legacy.enabled(c.env)&&legacy.ready(b,c.now())&&row.comment===marker){
  // Only the live active local session can supply the reviewed CPE MAC. A
  // manually supplied MAC or a missing/ambiguous session cannot grant this path.
  const active=await read('the active local PPPoE caller','/ppp/active/print',['=.proplist=name,service,caller-id','?name='+a.username]);
  const session=Array.isArray(active)&&active.length===1?active[0]:null;
  const callerId=session?.name===a.username&&session.service==='pppoe'?legacy.normalizeMac(session['caller-id']):null;
  const originalCallerId=String(row['caller-id']||'');
  if(callerId&&(!originalCallerId||legacy.normalizeMac(originalCallerId)===callerId)&&(!a.macAddress||legacy.normalizeMac(a.macAddress)===callerId)){
   review.legacyReview=legacy.issue({...review,tenantId:input.tenantId,routerId:String(a.routerId),radiusServerId:input.radiusServerId},{callerId,originalCallerId},c.env,c.now());
  }
 }
 return review;
}
async function validateConfirmation(input,deps={}){
 const c=context(deps);validate(input);
 const {tenantId,bindingId,assignmentId,radiusServerId,adminId,password,confirmBindingId,confirmAssignmentId,confirmExistingPassword,confirmLegacyCompatibility,legacyReviewProof,revision,desiredGeneration,accessRevision,credentialVersion,confirmUsername,confirmStoredProfile,confirmProfile,confirmRouterObjectId,confirmRateLimit,confirmValidUntil,confirmPlanId}=input;
 const short=typeof password==='string'&&legacy.LEGACY_PASSWORD.test(password);
 if(!valid(adminId)||confirmBindingId!==bindingId||confirmAssignmentId!==assignmentId||confirmExistingPassword!==true||typeof password!=='string'||!(PASS.test(password)||short&&legacy.enabled(c.env)&&confirmLegacyCompatibility===true)||(!short&&confirmLegacyCompatibility===true)||![revision,desiredGeneration,accessRevision,credentialVersion,confirmValidUntil].every(counter)||!valid(confirmPlanId)||typeof confirmUsername!=='string'||typeof confirmStoredProfile!=='string'||!PROFILE.test(confirmStoredProfile)||typeof confirmProfile!=='string'||!PROFILE.test(confirmProfile)||typeof confirmRouterObjectId!=='string'||!OBJECT_ID.test(confirmRouterObjectId)||typeof confirmRateLimit!=='string')throw fail(400,'Confirm exact reviewed binding, assignment and preserved existing PPPoE password');
 const matches=({a,b})=>a.pppProfile===confirmStoredProfile&&a.accessRevision===accessRevision&&a.credentialVersion===credentialVersion&&b.revision===revision&&b.desiredGeneration===desiredGeneration;
 const termsMatch=fixture=>{
  fixture.assignment.pppProfile=confirmProfile;
  const terms=eligibleTerms(fixture);
  return !!terms&&terms.username===confirmUsername&&terms.profile===confirmProfile&&terms.rateLimit===confirmRateLimit&&terms.validUntil===confirmValidUntil&&same(fixture.plan._id,confirmPlanId);
 };
 const prior=await loadScope(input,c,{credential:true});
 if(!matches(prior)||!termsMatch(await paidFixture(prior.a,prior.b,c)))throw fail(409,'Review changed or payment no longer eligible; refresh before continuing');
 const expectedLegacy={tenantId,bindingId,assignmentId,routerId:String(prior.a.routerId),radiusServerId,username:confirmUsername,storedProfile:confirmStoredProfile,profile:confirmProfile,routerObjectId:confirmRouterObjectId,rateLimit:confirmRateLimit,validUntil:confirmValidUntil,planId:confirmPlanId,revision,desiredGeneration,accessRevision,credentialVersion};
 if(short&&!legacy.ready(prior.b,c.now()))throw fail(409,'Fresh signed gateway legacy capability receipt required');
 const legacyEvidence=short?legacy.verify(legacyReviewProof,expectedLegacy,c.env,c.now()):null;
 const seal=deps.encrypt||require('../security/fieldEncryption').encryptField;
 const decrypt=deps.decrypt||require('../security/fieldEncryption').decryptField;
 function preserved(a){
  if(!a.provisioningPassword)return seal(password);
  if(typeof a.provisioningPassword!=='string'||!a.provisioningPassword.startsWith('enc:v1:')||(Number.isSafeInteger(a.appliedCredentialVersion)&&a.credentialVersion!==a.appliedCredentialVersion))throw fail(409,'Stored credential must be reviewed before migration');
  let current;try{current=decrypt(a.provisioningPassword);}catch{throw fail(409,'Stored credential could not be verified');}
  if(current!==password)throw fail(409,'Existing credential does not match; no password reset is permitted');
  return a.provisioningPassword;
 }
 preserved(prior.a);
 return {c,short,matches,termsMatch,prior,expectedLegacy,legacyEvidence,seal,decrypt,preserved};
}
async function extend(input,deps={}){
 const {tenantId,bindingId,assignmentId,radiusServerId,adminId,revision,desiredGeneration,accessRevision,credentialVersion,confirmUsername,confirmStoredProfile,confirmProfile,confirmRouterObjectId,confirmRateLimit,confirmValidUntil,confirmPlanId,legacyReviewProof}=input;
 const {c,short,matches,termsMatch,prior,expectedLegacy,legacyEvidence,decrypt,preserved}=await validateConfirmation(input,deps);
 const command=deps.send||require('../utils/mikrotikConnectionManager').sendCommand;
 await verifyProfile({...prior.a,pppProfile:confirmProfile},confirmRateLimit,command);
 const {row,caller,remote}=await verifyRecovery({a:{...prior.a,pppProfile:confirmProfile},assignmentId,tenantId,command,strict:true});
 if(row['.id']!==confirmRouterObjectId||!OBJECT_ID.test(row['.id']||'')||(String(row.comment||'').startsWith('billing-assignment:')&&row.comment!=='billing-assignment:'+assignmentId)||(confirmProfile!==confirmStoredProfile&&row.comment!=='billing-assignment:'+assignmentId))throw fail(409,'Exact reviewed recovery router object and ownership marker required');
 if(legacyEvidence&&(row.comment!=='billing-assignment:'+assignmentId||caller!==legacyEvidence.originalCallerId||prior.a.macAddress&&legacy.normalizeMac(prior.a.macAddress)!==legacyEvidence.callerId))throw fail(409,'Reviewed legacy caller and recovery account no longer match');
 const transact=deps.transaction||require('./financialTransaction').financialTransaction;
 const log=deps.audit||((doc)=>require('../models/AuditLog').create(doc));
 const result=await transact(async()=>{
  const current=await loadScope(input,c,{credential:true});
  if(!matches(current)||!same(current.a.username,prior.a.username)||current.a.pppProfile!==prior.a.pppProfile||!same(current.a.customerId,prior.a.customerId)||current.a.provisioningMode!==prior.a.provisioningMode||current.a.linkedAccount?.routerId!==prior.a.linkedAccount?.routerId||!same(current.a.macAddress,prior.a.macAddress)||!same(current.a.ipAddress,prior.a.ipAddress))throw fail(409,'Reviewed assignment changed; no conversion committed');
  const {a,b}=current;
  // The same customer lock serializes payment mutations with conversion.
  if(!await c.C.findOneAndUpdate({_id:a.customerId,tenantId,status:'active'},{$inc:{__v:1}}))throw fail(409,'Customer no longer active');
  const fixture=await paidFixture(a,b,c);
  // Freeze one decision timestamp after the verified payment reads. Approval,
  // entitlement validation and proof freshness must use the same instant.
  const approvedAt=c.now();
  fixture.now=approvedAt;
  if(!termsMatch(fixture))throw fail(409,'Reviewed plan or paid-through time changed; refresh before continuing');
  const encrypted=preserved(a);
  if(short){if(!legacy.ready(b,approvedAt))throw fail(409,'Legacy gateway capability is no longer current');legacy.verify(legacyReviewProof,expectedLegacy,c.env,approvedAt);}
  const migrated={backupName:row.name,originalRouterObjectId:row['.id'],originalProfile:row.profile,originalCallerId:caller,originalRemoteAddress:remote,preparedAt:new Date(approvedAt),preparedBy:adminId,...(legacyEvidence?{legacyCredential:{bindingId,approvedBy:adminId,approvedAt:new Date(approvedAt),callerId:legacyEvidence.callerId,reviewDueAt:new Date(approvedAt+30*86400000)}}:{})};
  Object.assign(fixture.assignment,{provisioningPassword:encrypted,macAddress:legacyEvidence?legacyEvidence.callerId:caller?caller.toUpperCase():null,ipAddress:remote||null,radiusMigration:migrated});
  if(!eligibility({...fixture,binding:{...b,approvedAssignmentIds:[...b.approvedAssignmentIds,assignmentId]},decrypt}))throw fail(409,'Paid authorization or compatible recovery addressing could not be verified');
  const changed=await c.A.findOneAndUpdate({_id:assignmentId,tenantId,routerId:b.routerId,authenticationMode:'local',accessRevision,credentialVersion,username:a.username,pppProfile:a.pppProfile,status:'active',manualState:'present',desiredState:'present',billingState:'allowed',...(c.cutoverToken?{'radiusCutover.token':c.cutoverToken,'radiusCutover.status':'running','fup.leaseToken':c.cutoverToken,'fup.leaseUntil':{$gt:new Date(approvedAt)}}:{})},{$set:{
   authenticationMode:'radius',radiusServerId,pppProfile:confirmProfile,provisioningPassword:encrypted,macAddress:fixture.assignment.macAddress,ipAddress:fixture.assignment.ipAddress,observedState:'unknown',status:'provisioning',lastSynchronizedAt:null,
   radiusMigration:migrated,...(c.cutoverToken?{'radiusCutover.status':'committed','radiusCutover.completedAt':new Date(approvedAt)}:{}),
  },...(c.cutoverToken?{$unset:{'fup.leaseToken':1,'fup.leaseUntil':1}}:{}),$inc:{accessRevision:1,credentialVersion:1}},{new:true});
  if(!changed)throw fail(409,'Assignment changed; no conversion committed');
  const updated=await c.B.findOneAndUpdate({_id:bindingId,tenantId,routerId:b.routerId,radiusServerId,enabled:true,revokedAt:null,retiring:false,revision,desiredGeneration,approvedAssignmentIds:{$eq:b.approvedAssignmentIds}},{$addToSet:{approvedAssignmentIds:assignmentId},$inc:{desiredGeneration:1}},{new:true}).lean();
  if(!updated)throw fail(409,'Binding changed; no conversion committed');
  await log({tenantId,actor:adminId,action:'managed-radius.cohort.extend',payload:{bindingId,assignmentId,routerId:b.routerId,radiusServerId,recoveryBackup:row.name,previousProfile:confirmStoredProfile,verifiedProfile:confirmProfile,legacyCompatibility:!!legacyEvidence,desiredGeneration:updated.desiredGeneration}});
  return {binding:safeBinding(updated),assignmentId,backupName:row.name,authorizationConfirmed:false};
 });
 // No wake on abort/retry; generation remains durable on wake failure.
 try{await (deps.notify||require('./managedRadiusWake').notify)(bindingId,{env:c.env});}catch{}
 return result;
}
async function recoveryScope(input,deps={}){
 const c=context(deps);validate(input);
 const {a,b}=await loadScope(input,c);
 const fixture=await paidFixture(a,b,c);
 fixture.assignment.pppProfile=input.confirmProfile;
 const terms=eligibleTerms(fixture);
 if(!terms||terms.username!==input.confirmUsername||terms.rateLimit!==input.confirmRateLimit||!same(fixture.plan._id,input.confirmPlanId)||a.accessRevision!==input.accessRevision||a.credentialVersion!==input.credentialVersion||a.pppProfile!==input.confirmStoredProfile||a.provisioningMode!=='link'||a.linkedAccount?.routerId!==input.confirmRouterObjectId)throw fail(409,'Exact current paid local recovery eligibility required');
 return {a,b};
}
module.exports={extensionPlan,extend,validateConfirmation,recoveryScope};
