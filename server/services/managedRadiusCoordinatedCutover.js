'use strict';
// Gated, one exact paid account. No broad workers, password writes, or blind
// recovery after an uncertain MongoDB commit. The durable assignment journal
// survives a browser timeout or process restart; it is not a retry queue.
const {randomUUID,createHash}=require('node:crypto');
const {isIPv4}=require('node:net');
const cap=require('./localPppControlCapability');
const cohort=require('./managedRadiusCohortService');
const legacy=require('./managedRadiusLegacyReview');
const {backupName}=require('./managedRadiusMigrationService');
const id=v=>String(v||'');
const valid=v=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v);
const objectId=v=>typeof v==='string'&&/^\*[a-f0-9]+$/i.test(v);
const yes=v=>v===true||v==='yes'||v==='true';
const no=v=>v===false||v==='no'||v==='false';
const fail=(n,message)=>Object.assign(Error(message),{statusCode:n});
const check=(v,message)=>{if(!v)throw fail(409,message);};
const enabled=(env=process.env)=>env.MANAGED_RADIUS_COORDINATED_CUTOVER_ENABLED==='true'&&cap.enabled(env)&&['static','hybrid'].includes(env.WG_RELAY_MODE||'static')&&env.MANAGED_RADIUS_COHORT_EXTENSION_ENABLED==='true'&&env.MANAGED_RADIUS_MIGRATION_ENABLED==='true'&&env.MANAGED_RADIUS_SYNC_ENABLED==='true';
const uncertain=a=>['running','uncertain'].includes(a?.radiusCutover?.status);
const fields='=.proplist=.id,name,disabled,service,profile,comment,caller-id,local-address,remote-address';
const sessionFields='=.proplist=.id,name,service,caller-id';
const exact=(rows,label)=>{check(Array.isArray(rows)&&rows.length===1,label+' missing or ambiguous');return rows[0];};
const state=(rows,label)=>{check(Array.isArray(rows),label+' could not be verified');return rows;};

function localSecret(row,t,backup){
 check(row['.id']===t.objectId&&row.name===(backup?t.backup:t.username)&&row.service==='pppoe'&&row.profile===t.profile&&row.comment===t.marker&&(backup?yes(row.disabled):no(row.disabled)),'Exact reviewed router account or ownership changed');
 const caller=String(row['caller-id']||''),remote=String(row['remote-address']||''),local=String(row['local-address']||'');
 check((!caller||legacy.normalizeMac(caller)===t.caller)&&(!remote||isIPv4(remote))&&!local,'Custom address or caller requires separate review');
 if(t.addresses)check(caller===t.addresses.caller&&remote===t.addresses.remote&&local===t.addresses.local,'Reviewed account addressing changed');
 return {caller,remote,local};
}
function localSession(rows,t,{required=false,sessionId}={}){
 state(rows,'Session');check(rows.length<=1,'Ambiguous active session');
 if(!rows.length){check(!required,'Exact active local session missing');return null;}
 const r=rows[0];
 check(r.name===t.username&&r.service==='pppoe'&&objectId(r['.id'])&&legacy.normalizeMac(r['caller-id'])===t.caller&&(!sessionId||sessionId===r['.id']),'Exact local session changed');
 return r['.id'];
}
async function inspect(read,t,phase,sessionId){
 const original=state(await read('/ppp/secret/print',[fields,'?name='+t.username]),'Original');
 const backup=state(await read('/ppp/secret/print',[fields,'?name='+t.backup]),'Backup');
 const profile=exact(await read('/ppp/profile/print',['=.proplist=name,rate-limit','?name='+t.profile]),'Profile');
 check(profile.name===t.profile&&profile['rate-limit']===t.rate,'Live profile no longer matches plan');
 const sessions=state(await read('/ppp/active/print',[sessionFields,'?name='+t.username]),'Active sessions');
 if(phase==='original'){
  check(backup.length===0,'Recovery account already exists');
  return {addresses:localSecret(exact(original,'Original'),t,false),sessionId:localSession(sessions,t,{required:true,sessionId})};
 }
 if(phase==='rollback'&&original.length===1&&backup.length===0){
  localSecret(original[0],t,false);
  localSession(sessions,t); // original already present; do not write.
  return {restored:true};
 }
 check(original.length===0,'Original local account is still present or ambiguous');
 localSecret(exact(backup,'Recovery'),t,true);
 return {restored:false,sessionId:localSession(sessions,t,{sessionId})};
}
async function transport(d,c,a){
 const load=d.loadConfig||require('./routerConfigurationService').loadRouterConfig;
 const select=d.selectRelay||require('../utils/mikrotikConnectionManager').configuredRelay;
 const G=d.Grant||require('../models/LocalPppControlGrant');
 const cfg=await load(id(a.tenantId),{id:id(a.routerId)});
 check(cfg&&id(cfg.id)===id(a.routerId)&&cfg.connectionMode==='wireguard'&&!cfg.tls&&Number(cfg.port)===8728,'Exact saved private router API required');
 const route=await select(id(a.tenantId),cfg,c.env);
 check(route&&!route.managed&&id(route.tenantId)===id(a.tenantId)&&id(route.routerId)===id(a.routerId)&&route.tunnelHost===cfg.host&&cap.transportAllowed(route,c.env),'Coordinated cutover currently supports the approved legacy private relay only');
 const fingerprint=cap.fingerprint(cfg,route,c.env);
 const grant=await G.findOne({tenantId:a.tenantId,routerId:a.routerId,revokedAt:null}).select('+fingerprint').lean();
 check(fingerprint&&grant?.fingerprint===fingerprint&&grant.transport==='legacy'&&grant.tunnelHost===cfg.host,'Current exact local PPPoE router-control approval required');
 return {cfg,route,fingerprint,generation:grant.generation};
}

async function execute(input,d={}){
 const env=d.env||process.env,now=d.now||Date.now;
 if(!enabled(env))throw fail(404,'Coordinated RADIUS cutover is disabled');
 if(input.confirmCutover!==true||input.confirmCutoverUsername!==input.confirmUsername)throw fail(400,'Type the exact username and approve this brief cutover');
 const checked=await cohort.validateConfirmation(input,d);
 const {c,prior,legacyEvidence,termsMatch,preserved,decrypt}=checked;
 const a=prior.a;
 const reviewedProof=require('./managedRadiusCutoverReview').verify(input.cutoverReviewProof,{...checked.expectedLegacy,adminId:input.adminId},env,now());
 check(reviewedProof.expiresAt-now()>150000,'Review expires too soon; refresh while local service is still enabled');
 check(!a.radiusCutover?.startedAt||reviewedProof.issuedAt>+new Date(a.radiusCutover.startedAt),'A fresh review issued after the previous attempt is required');
 check(prior.b.issuedExpiresAt*1000-now()>150000&&input.confirmValidUntil*1000-now()>300000,'Gateway cache or paid entitlement expires too soon for a coordinated cutover');
 check(a.provisioningMode==='link'&&a.linkedAccount?.routerId===input.confirmRouterObjectId&&a.credentialVersion===(a.appliedCredentialVersion||0),'Exact linked account with no unapplied credential change required');
 check(+new Date(a.fup?.leaseUntil||0)<=now(),'Another assignment operation is in progress');
 const t={username:a.username,objectId:input.confirmRouterObjectId,profile:input.confirmProfile,rate:input.confirmRateLimit,backup:backupName(input.assignmentId),marker:'billing-assignment:'+input.assignmentId,caller:reviewedProof.callerId};
 // All live reads are exact and never request a password. For strong
 // credentials, obtain a fresh unicast active CPE identity before any write.
 const command=d.send||require('../utils/mikrotikConnectionManager').sendCommand;
 const call=(path,words,token)=>command(path,words,{tenantId:id(a.tenantId),serverId:id(a.routerId),retryCount:1,timeoutMs:token?45000:15000,...(token?{localPppCapability:token}:{})});
 check(!legacyEvidence||legacyEvidence.callerId===reviewedProof.callerId,'Signed CPE reviews differ');
 check(t.caller&&(!a.macAddress||legacy.normalizeMac(a.macAddress)===t.caller),'Verified exact active CPE required');
 const first=await inspect(call,t,'original',reviewedProof.sessionId);
 t.addresses=first.addresses;
 check(!legacyEvidence||legacyEvidence.originalCallerId===t.addresses.caller,'Legacy review caller changed');
 check(!a.ipAddress||a.ipAddress===t.addresses.remote,'Stored IP differs from local account');
 check(!a.macAddress||legacy.normalizeMac(t.addresses.caller)===legacy.normalizeMac(a.macAddress),'Stored caller differs from local account');
 // Ensure policy compilation itself will accept the preserved credential and
 // addressing before any router mutation, not just the invoice terms.
 const customer=await c.C.findOne({_id:a.customerId,tenantId:a.tenantId}).lean();
 const plan=customer?.plan?await c.P.findOne({_id:customer.plan,tenantId:a.tenantId}).lean():null;
 const entitlements=customer?await c.paid({tenantId:a.tenantId,customerId:a.customerId}):[];
 const fixture={assignment:{...a,authenticationMode:'radius',radiusServerId:prior.b.radiusServerId,pppProfile:t.profile,
   provisioningPassword:preserved(a),macAddress:legacyEvidence?t.caller:t.addresses.caller||null,ipAddress:t.addresses.remote||null,
   radiusMigration:{backupName:t.backup,originalRouterObjectId:t.objectId,...(legacyEvidence?{legacyCredential:{bindingId:input.bindingId,approvedBy:input.adminId,approvedAt:new Date(now()),callerId:t.caller,reviewDueAt:new Date(now()+30*86400000)}}:{})}},
   binding:{...prior.b,approvedAssignmentIds:[...prior.b.approvedAssignmentIds,input.assignmentId]},customer,plan,entitlements,now:now()};
 check(termsMatch(fixture)&&require('./managedRadiusPaidPolicy').eligibility({...fixture,decrypt}),'Existing credential or recovery addressing is not eligible for authorization');
 const tr=await transport(d,c,a);
 const token=randomUUID(),expires=new Date(Math.min(now()+240000,reviewedProof.expiresAt,legacyEvidence?.expiresAt||Number.MAX_SAFE_INTEGER));
 const base={_id:input.assignmentId,tenantId:input.tenantId,routerId:a.routerId,authenticationMode:'local',accessRevision:a.accessRevision,credentialVersion:a.credentialVersion,status:'active',manualState:'present',desiredState:'present',billingState:'allowed'};
 const proofDigest=createHash('sha256').update(input.cutoverReviewProof).digest('hex');
 const journal={token,proofDigest,originalCallerId:t.addresses.caller,remoteAddress:t.addresses.remote,localAddress:t.addresses.local,storedProfile:input.confirmStoredProfile,planId:input.confirmPlanId,accessRevision:a.accessRevision,credentialVersion:a.credentialVersion,sessionObjectId:first.sessionId,grantGeneration:tr.generation,status:'running',bindingId:input.bindingId,routerObjectId:t.objectId,username:t.username,profile:t.profile,rateLimit:t.rate,callerId:t.caller,startedAt:new Date(now()),approvedBy:input.adminId};
 const claim=await c.A.findOneAndUpdate({...base,'radiusCutover.status':{$nin:['running','uncertain']},'radiusCutover.proofDigest':{$ne:proofDigest},'radiusCutover.startedAt':a.radiusCutover?.startedAt||null,$or:[{'fup.leaseUntil':null},{'fup.leaseUntil':{$lte:new Date(now())}}]},{$set:{radiusCutover:journal,'fup.leaseToken':token,'fup.leaseUntil':expires}},{new:true,writeConcern:{w:'majority',j:true}});
 check(claim,'Another operation or unresolved cutover already owns this assignment');
 const scoped={...d,cutoverToken:token};
 const finish=async(status)=>c.A.updateOne({...base,'radiusCutover.token':token,'radiusCutover.status':'running','fup.leaseToken':token},{$set:{'radiusCutover.status':status,'radiusCutover.completedAt':new Date(now())},$unset:{'fup.leaseToken':1,'fup.leaseUntil':1}},{writeConcern:{w:'majority',j:true}});
 const guard=async(recovery=false)=>{
  check(enabled(env)&&now()<+expires,'Cutover gate or lease expired');
  const current=recovery?await cohort.recoveryScope(input,scoped):(await cohort.validateConfirmation(input,scoped)).prior;
  if(!recovery)check(current.b.issuedExpiresAt*1000-now()>60000&&input.confirmValidUntil*1000-now()>60000,'Gateway cache or paid entitlement is too close to expiry');
  const actual=await transport(d,c,current.a);
  check(actual.fingerprint===tr.fingerprint&&actual.generation===tr.generation,'Router control approval changed');
 };
 const mutate=async(path,words,verify,recovery=false)=>{
  const capability=cap.issueCutover({cfg:tr.cfg,route:tr.route,assignmentId:input.assignmentId,username:t.username,backupName:t.backup,path,words,guard:()=>guard(recovery),verifyRouter:verify},env);
  await call(path,words,capability);
 };
 let attempted=false,commitAttempted=false,commitRefused=false;
 try{
  const audit=d.audit||((doc)=>require('../models/AuditLog').create(doc));
  await audit({tenantId:input.tenantId,actor:input.adminId,action:'managed-radius.cutover.start',payload:{assignmentId:input.assignmentId,bindingId:input.bindingId,routerId:a.routerId}});
  // A second preflight under the lease fences stale UI and concurrent payment.
  await guard();
  const fresh=await inspect(call,t,'original',first.sessionId);
  check(fresh.sessionId===first.sessionId,'Active session changed before approval');
  // Require enough time for the bounded router operations before the expiry of
  // a signed legacy review. This is checked again before every write/commit.
  if(legacyEvidence)check(legacyEvidence.expiresAt-now()>150000,'Review expires too soon; refresh while local service is still enabled');
  attempted=true;
  await mutate('/ppp/secret/set',['=.id='+t.objectId,'=name='+t.backup,'=disabled=yes'],client=>inspect((p,w)=>client.write(p,w),t,'original',first.sessionId));
  const paused=await inspect(call,t,'backup',first.sessionId);
  if(paused.sessionId)await mutate('/ppp/active/remove',['=.id='+paused.sessionId],async client=>{
   const s=await inspect((p,w)=>client.write(p,w),t,'backup',first.sessionId);check(s.sessionId===paused.sessionId,'Exact active session changed');
  });
  check(!(await inspect(call,t,'backup',first.sessionId)).sessionId,'Original session remains active');
  commitAttempted=true;
  let result;
  try{result=await cohort.extend(input,scoped);}catch(e){commitRefused=!!e.statusCode&&[400,404,409].includes(e.statusCode);throw e;}
  // MongoDB transaction sets the journal committed atomically with the cohort;
  // a failed wake does not authorize a local restore or claim connectivity.
  return {...result,status:'committed'};
 }catch(e){
  if(!attempted){await finish('refused');throw e.statusCode?e:fail(409,'Cutover refused before router mutation');}
  // Compensation only when the DB commit was never attempted or explicitly
  // refused; a transport/transaction ambiguity cannot justify bypassing RADIUS.
  if(!commitAttempted||commitRefused){
   try{
    await guard(true);
    const rollback=await inspect(call,t,'rollback',first.sessionId);
    if(!rollback.restored)await mutate('/ppp/secret/set',['=.id='+t.objectId,'=name='+t.username,'=disabled=no'],async client=>{
      const r=await inspect((p,w)=>client.write(p,w),t,'rollback',first.sessionId);check(!r.restored,'Recovery object state changed');
    },true);
    check((await inspect(call,t,'rollback',first.sessionId)).restored,'Local recovery not confirmed');
    await guard(true);
    check((await finish('restored')).matchedCount===1,'Local recovery journal changed');
    return {status:'restored',assignmentId:input.assignmentId,authorizationConfirmed:false,localRecoveryConfirmed:true};
   }catch{/* Unknown state: no blind repeat and no auto-enable when unpaid. */}
  }
  await finish('uncertain');
  throw fail(503,'Cutover outcome uncertain. Do not retry or enable the recovery account. Inspect the recorded assignment and router state first.');
 }
}

// Explicit recovery after a browser or server failure. Atomically fence the
// abandoned operation before any router write. If its transaction committed,
// the exact local assignment / absent cohort conditions can no longer match.
async function recover(input,d={}){
 const env=d.env||process.env,now=d.now||Date.now;
 if(!enabled(env))throw fail(404,'Coordinated RADIUS recovery is disabled');
 if(![input.tenantId,input.bindingId,input.assignmentId,input.adminId].every(valid)||input.confirmRecovery!==true)throw fail(400,'Approve exact local recovery');
 const A=d.Assignment||require('../models/NetworkAssignment');
 const a=await A.findOne({_id:input.assignmentId,tenantId:input.tenantId,authenticationMode:'local',accessType:'pppoe'}).select('+radiusCutover.token').lean();
 const w=a?.radiusCutover;
 check(a&&uncertain(a)&&id(w.bindingId)===input.bindingId&&w.username===a.username&&input.confirmUsername===a.username&&objectId(w.routerObjectId)&&objectId(w.sessionObjectId)&&w.token&&+new Date(a.fup?.leaseUntil||0)<=now(),'No expired unresolved exact local cutover; check the current state');
 const target={username:w.username,objectId:w.routerObjectId,profile:w.profile,rate:w.rateLimit,backup:backupName(input.assignmentId),marker:'billing-assignment:'+input.assignmentId,caller:w.callerId,addresses:{caller:w.originalCallerId||'',remote:w.remoteAddress||'',local:w.localAddress||''}};
 check(legacy.normalizeMac(target.caller)===target.caller,'Reviewed caller identity missing');
 const reviewed={...input,radiusServerId:null,confirmProfile:w.profile,confirmRateLimit:w.rateLimit,confirmPlanId:id(w.planId),confirmStoredProfile:w.storedProfile,confirmRouterObjectId:w.routerObjectId,accessRevision:w.accessRevision,credentialVersion:w.credentialVersion};
 const B=d.Binding||require('../models/ManagedRadiusBinding');
 const b=await B.findOne({_id:input.bindingId,tenantId:input.tenantId,routerId:a.routerId,enabled:true,revokedAt:null,retiring:false}).lean();
 check(b&&!b.approvedAssignmentIds.some(v=>id(v)===input.assignmentId),'Assignment is already approved or binding changed; do not enable local recovery');
 reviewed.radiusServerId=id(b.radiusServerId);
 const leaseToken=randomUUID(),expires=new Date(now()+120000);
 const scope={_id:input.assignmentId,tenantId:input.tenantId,routerId:a.routerId,authenticationMode:'local',accessRevision:w.accessRevision,credentialVersion:w.credentialVersion,status:'active',manualState:'present',desiredState:'present',billingState:'allowed'};
 // Same assignment document is locked by extend's transaction. A late commit
 // cannot pass its old lease predicate after this exact CAS has succeeded.
 const claim=await A.findOneAndUpdate({...scope,'radiusCutover.status':w.status,'radiusCutover.token':w.token,$or:[{'fup.leaseUntil':null},{'fup.leaseUntil':{$lte:new Date(now())}}]},{$set:{'radiusCutover.token':leaseToken,'radiusCutover.status':'running','radiusCutover.recoveryApprovedBy':input.adminId,'radiusCutover.recoveryStartedAt':new Date(now()),'fup.leaseToken':leaseToken,'fup.leaseUntil':expires}},{new:true,writeConcern:{w:'majority',j:true}});
 check(claim,'Cutover state changed; do not restore blindly');
 const scoped={...d,cutoverToken:leaseToken},finish=async(value)=>A.updateOne({...scope,'radiusCutover.status':'running','radiusCutover.token':leaseToken,'fup.leaseToken':leaseToken},{$set:{'radiusCutover.status':value,'radiusCutover.completedAt':new Date(now())},$unset:{'fup.leaseToken':1,'fup.leaseUntil':1}},{writeConcern:{w:'majority',j:true}});
 try{
  const guard=async()=>{
   check(enabled(env)&&now()<+expires,'Recovery lease or gate changed');
   const current=await cohort.recoveryScope(reviewed,scoped);
   const tr=await transport(d,{env},current.a);
   check(tr.generation===w.grantGeneration,'Router control approval changed; separate recovery review required');
   return tr;
  };
  const tr=await guard();
  const audit=d.audit||((doc)=>require('../models/AuditLog').create(doc));
  await audit({tenantId:input.tenantId,actor:input.adminId,action:'managed-radius.cutover.recover',payload:{assignmentId:input.assignmentId,bindingId:input.bindingId,routerId:a.routerId}});
  const command=d.send||require('../utils/mikrotikConnectionManager').sendCommand;
  const call=(path,words,token)=>command(path,words,{tenantId:input.tenantId,serverId:id(a.routerId),timeoutMs:token?45000:15000,retryCount:1,...(token?{localPppCapability:token}:{})});
  const before=await inspect(call,target,'rollback',w.sessionObjectId);
  if(!before.restored){
   const path='/ppp/secret/set',words=['=.id='+target.objectId,'=name='+target.username,'=disabled=no'];
   const capability=cap.issueCutover({cfg:tr.cfg,route:tr.route,assignmentId:input.assignmentId,username:target.username,backupName:target.backup,path,words,guard,verifyRouter:async client=>{
    const live=await inspect((p,ws)=>client.write(p,ws),target,'rollback',w.sessionObjectId);
    check(!live.restored,'Recovery object changed');
   }},env);
   await call(path,words,capability);
  }
  check((await inspect(call,target,'rollback',w.sessionObjectId)).restored,'Local configuration recovery not confirmed');
  await guard();
  check((await finish('restored')).matchedCount===1,'Recovery journal changed');
  return {status:'restored',assignmentId:input.assignmentId,localRecoveryConfirmed:true,authorizationConfirmed:false};
 }catch{
  await finish('uncertain');
  throw fail(503,'Local recovery not confirmed. No automatic retry. Inspect exact router and current billing before further action.');
 }
}
async function status(input,d={}){
 if(![input.tenantId,input.bindingId,input.assignmentId].every(valid))throw fail(400,'Exact tenant, binding and assignment required');
 const A=d.Assignment||require('../models/NetworkAssignment'),B=d.Binding||require('../models/ManagedRadiusBinding');
 const b=await B.findOne({_id:input.bindingId,tenantId:input.tenantId}).select('routerId approvedAssignmentIds desiredGeneration acknowledgedGeneration').lean();
 if(!b)throw fail(404,'Binding not found');
 const a=await A.findOne({_id:input.assignmentId,tenantId:input.tenantId,routerId:b.routerId,accessType:'pppoe'}).select('authenticationMode status username radiusCutover fup.leaseUntil').lean();
 if(!a)throw fail(404,'Assignment not found');
 const w=a.radiusCutover?.bindingId&&id(a.radiusCutover.bindingId)===input.bindingId?a.radiusCutover:null;
 return {assignmentId:input.assignmentId,username:a.username,authenticationMode:a.authenticationMode,assignmentStatus:a.status,approved:b.approvedAssignmentIds.some(x=>id(x)===input.assignmentId),desiredGeneration:b.desiredGeneration,acknowledgedGeneration:b.acknowledgedGeneration,cutover:w?{status:w.status,routerObjectId:w.routerObjectId,profile:w.profile,startedAt:w.startedAt,completedAt:w.completedAt,recoveryReviewAvailable:a.authenticationMode==='local'&&uncertain(a)&&!b.approvedAssignmentIds.some(x=>id(x)===input.assignmentId)&&+new Date(a.fup?.leaseUntil||0)<=(d.now||Date.now)()}:null};
}
module.exports={enabled,execute,recover,status,uncertain,inspect};
