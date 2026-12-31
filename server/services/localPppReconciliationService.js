'use strict';
// Explicit, bounded single-account work; never scans/replays existing queues.
const {randomUUID,createHmac} = require('node:crypto');
const cap = require('./localPppControlCapability');
const id = v => String(v || '');
const valid = v => /^[a-f0-9]{24}$/.test(id(v));
const same = (a,b) => id(a) === id(b);
const fail = (statusCode,message) => Object.assign(Error(message),{statusCode});
const requireIds = (...ids) => {if(!ids.every(v=>typeof v==='string'&&valid(v))) throw fail(400,'Select exact workspace, router and assignment');};
const check = (condition,message='Review is stale; verify the exact account again') => {if(!condition) throw fail(409,message);};
const objectId = v => /^\*[a-f0-9]+$/i.test(v||'');
const safeName = v => typeof v==='string' && v.length>0 && v.length<=128 && v.trim()===v && !/[\x00-\x1f\x7f]/.test(v);
const rate = v => /^[1-9][0-9]{0,8}[kKMGT]?\/[1-9][0-9]{0,8}[kKMGT]?$/.test(v||'');
const yes = v => v===true||v==='yes'||v==='true';
const disabledValue = v => yes(v)||v===false||v==='no'||v==='false';
const date = v => {const t=v?+new Date(v):0;return Number.isFinite(t)?t:0;};
const counter = v => Number.isSafeInteger(v)&&v>=0;
const nowDate = c => new Date(c.now());
const eq = (a,b) => JSON.stringify(a)===JSON.stringify(b);
const seal = (c,snapshot) => createHmac('sha256',c.env.JWT_SECRET).update('local-ppp-review-v1:').update(JSON.stringify(snapshot)).digest('hex');
const marker = a => 'billing-assignment:'+id(a._id);
const fields = '=.proplist=.id,name,service,profile,comment,disabled,caller-id,local-address,remote-address';
const profileFields = '=.proplist=name,rate-limit';
const sessionFields = '=.proplist=.id,name,service';
function context(d={}){
  const env=d.env||process.env;
  if(!cap.enabled(env)) throw fail(404,'Controlled local PPPoE reconciliation is disabled');
  return {env,now:d.now||Date.now,G:d.Grant||require('../models/LocalPppControlGrant'),W:d.Work||require('../models/LocalPppReconciliation'),
    A:d.Assignment||require('../models/NetworkAssignment'),C:d.Customer||require('../models/customers'),P:d.Plan||require('../models/plan'),
    M:d.Membership||require('../models/Membership'),O:d.Operation||require('../models/NetworkOperation'),X:d.Outbox||require('../models/AccessOutbox'),
    load:d.loadConfig||require('./routerConfigurationService').loadRouterConfig,select:d.selectRelay||require('../utils/mikrotikConnectionManager').configuredRelay,
    command:d.send||require('../utils/mikrotikConnectionManager').sendCommand,
    paid:d.entitlements||require('./settledInvoiceEntitlementService').settledInvoiceEntitlements,
    transaction:d.transaction||require('./financialTransaction').financialTransaction,
    audit:d.audit||((doc)=>require('../models/AuditLog').create(doc)),
    invalidate:d.invalidate||require('../utils/mikrotikConnectionManager').invalidate};
}
async function transport(c,tenantId,routerId){
  const cfg=await c.load(tenantId,{id:routerId});
  check(cfg&&same(cfg.id,routerId)&&cfg.connectionMode==='wireguard'&&!cfg.tls&&Number(cfg.port)===8728,'Saved router must use its approved private WireGuard API');
  let route;
  try{route=await c.select(tenantId,cfg,c.env);}catch{throw fail(409,'Router does not have an approved private relay');}
  check(route&&same(route.tenantId,tenantId)&&same(route.routerId,routerId)&&route.tunnelHost===cfg.host&&cap.transportAllowed(route,c.env),'Exact private relay required; managed write transport needs separate activation');
  const fingerprint=cap.fingerprint(cfg,route,c.env);
  check(fingerprint,'Router approval configuration not ready');
  return {cfg,route,fingerprint,transport:route.managed?'managed':'legacy',tunnelHost:route.tunnelHost};
}
function safeGrant(g){return g?{routerId:id(g.routerId),tenantId:id(g.tenantId),transport:g.transport,tunnelHost:g.tunnelHost,approvedAt:g.approvedAt,revokedAt:g.revokedAt||null}:null;}
async function inspectGrant({tenantId,routerId},d={}){
  requireIds(tenantId,routerId); const c=context(d);
  const g=await c.G.findOne({tenantId,routerId}).select('+fingerprint').lean();
  let t;
  try{t=await transport(c,tenantId,routerId);}catch(e){if(e.statusCode!==409)throw e;}
  return {grant:safeGrant(g),transport:t?{type:t.transport,tunnelHost:t.tunnelHost}:null,
    current:!!(t&&g&&!g.revokedAt&&g.fingerprint===t.fingerprint)};
}
async function approveGrant({tenantId,routerId,actorId,confirmHost,confirmTransport,confirmCapability},d={}){
  requireIds(tenantId,routerId,actorId); const c=context(d);
  const t=await transport(c,tenantId,routerId);
  check(confirmCapability===true&&confirmHost===t.tunnelHost&&confirmTransport===t.transport,'Confirm exact private transport and separately verified restricted router API credential');
  return c.transaction(async()=>{
    const existing=await c.G.findOne({tenantId,routerId}).lean();
    check(!existing||existing.revokedAt,'Revoke existing router control before changing approval');
    const value={tenantId,routerId,approvedBy:actorId,approvedAt:nowDate(c),revokedAt:null,revokedBy:null,transport:t.transport,tunnelHost:t.tunnelHost,fingerprint:t.fingerprint,generation:randomUUID()};
    const row=existing?await c.G.findOneAndUpdate({_id:existing._id,revokedAt:existing.revokedAt},{$set:value},{new:true}):await c.G.create(value);
    check(row,'Router grant changed');
    await c.audit({tenantId,actor:actorId,action:'local-ppp-control.approve',payload:{routerId,transport:t.transport,tunnelHost:t.tunnelHost}});
    return safeGrant(row);
  });
}
async function revokeGrant({tenantId,routerId,actorId},d={}){
  requireIds(tenantId,routerId,actorId); const c=context(d);
  await c.transaction(async()=>{
    const row=await c.G.findOneAndUpdate({tenantId,routerId,revokedAt:null},{$set:{revokedAt:nowDate(c),revokedBy:actorId,generation:randomUUID()}},{new:true});
    check(row,'No active router grant');
    await c.audit({tenantId,actor:actorId,action:'local-ppp-control.revoke',payload:{routerId}});
  });
  await c.invalidate(tenantId,routerId); // close cached channels and queued work after revocation
}
const unresolved=['pending','processing','failed','dead-letter'];
// An old operation has no explicit accessRevision field. Never infer that
// mismatched, multiple or failed work was fulfilled. Only a single exact,
// unleased, pending record matching the present intent may be acknowledged.
async function reviewWork(c,a,paid,desired){
  const empty={network:null,access:null};
  if(!paid||desired!=='present'||a.desiredState!=='present'||a.billingState!=='allowed')return empty;
  const scope={tenantId:a.tenantId,customerId:a.customerId};
  const operations=await c.O.find({tenantId:a.tenantId,$or:[{customerId:a.customerId},{assignmentId:a._id}],status:{$in:unresolved}}).select('_id customerId assignmentId routerId operationType status desiredState updatedAt attempts leaseUntil +leaseToken').limit(2).maxTimeMS(5000).lean();
  let network=null;
  if(operations.length===1){
    const op=operations[0];
    if(same(op.assignmentId,a._id)&&same(op.routerId,a.routerId)&&same(op.customerId,a.customerId)&&['assignment.provision','assignment.reconcile'].includes(op.operationType)&&op.status==='pending'&&eq(op.desiredState,{status:'present'})&&counter(op.attempts)&&date(op.updatedAt)&&!op.leaseUntil&&!op.leaseToken)
      network={id:id(op._id),type:op.operationType,updatedAt:date(op.updatedAt),attempts:op.attempts};
  }
  // Outbox is customer-wide. Never clear it if any other active assignment or
  // unresolved competing work exists, or if its own generation/lease is unknown.
  if((operations.length&&!network)||await c.A.exists({...scope,_id:{$ne:a._id},status:{$ne:'released'}}))return {network,access:null};
  const out=await c.X.findOne({...scope,status:'pending'}).select('_id generation attempts updatedAt leaseUntil leaseToken').lean();
  const access=out&&counter(out.generation)&&counter(out.attempts)&&date(out.updatedAt)&&!out.leaseUntil&&!out.leaseToken?
    {id:id(out._id),generation:out.generation,attempts:out.attempts,updatedAt:date(out.updatedAt)}:null;
  return {network,access};
}
async function acknowledgeReviewedWork(c,f,expected,assignmentId){
  const scope={tenantId:f.a.tenantId,customerId:f.a.customerId},work=expected.work;
  if(!work.network&&!work.access)return {networkWorkCompleted:false,accessWorkCompleted:false};
  if(work.network){
    const n=work.network;
    const result=await c.O.updateOne({...scope,routerId:f.a.routerId,assignmentId,_id:n.id,operationType:n.type,status:'pending',desiredState:{status:'present'},
      attempts:n.attempts,updatedAt:new Date(n.updatedAt),leaseUntil:null,leaseToken:null},{$set:{status:'complete',observedState:{state:'present',username:f.a.username,verified:true},completedAt:nowDate(c),lastError:null},$unset:{leaseUntil:1,leaseToken:1}});
    check(result.matchedCount===1,'Exact reviewed network work changed before acknowledgement');
  }
  if(work.access){
    check(!await c.O.exists({tenantId:f.a.tenantId,$or:[{customerId:f.a.customerId},{assignmentId}],status:{$in:unresolved}})&&!await c.A.exists({...scope,_id:{$ne:assignmentId},status:{$ne:'released'}}),'Competing customer work exists; access generation cannot be acknowledged');
    const x=work.access;
    const result=await c.X.updateOne({...scope,_id:x.id,generation:x.generation,attempts:x.attempts,updatedAt:new Date(x.updatedAt),status:'pending',leaseUntil:null,leaseToken:null},
      {$set:{status:'complete',completedAt:nowDate(c),lastError:null},$unset:{leaseUntil:1,leaseToken:1}});
    check(result.matchedCount===1,'Exact reviewed access generation changed before acknowledgement');
  }
  return {networkWorkCompleted:!!work.network,accessWorkCompleted:!!work.access};
}
async function fixture(c,{tenantId,assignmentId,actorId},leaseToken=null){
  requireIds(tenantId,assignmentId,actorId);
  check(cap.enabled(c.env),'Control disabled');
  check(await c.M.exists({tenant:tenantId,user:actorId,role:{$in:['owner','admin']}}),'Workspace owner or administrator required');
  const a=await c.A.findOne({_id:assignmentId,tenantId}).lean();
  check(a&&!['running','uncertain'].includes(a.radiusCutover?.status)&&a.accessType==='pppoe'&&a.authenticationMode==='local'&&a.provisioningMode==='link'&&!a.radiusServerId&&!a.radiusMigration?.preparedAt&&!a.releasedAt&&a.status!=='released'&&['present','suspended'].includes(a.desiredState)&&['present','suspended'].includes(a.manualState||a.desiredState)&&safeName(a.username)&&safeName(a.pppProfile)&&objectId(a.linkedAccount?.routerId)&&counter(a.accessRevision||0)&&counter(a.credentialVersion||0)&&a.credentialVersion===a.appliedCredentialVersion&&!a.policyId&&!a.fupPolicyId&&!a.fup?.baseline&&(!a.fup?.desired||a.fup.desired==='normal')&&(!a.fup?.applied||a.fup.applied==='normal'),'Only one existing local linked PPPoE account without pending credential or fair usage changes is supported');
  check(!require('./linkedPppControlPolicy').approved(a,c.env),'Existing pilot control must be retired separately before using this workflow');
  check(leaseToken ? a.fup?.leaseToken===leaseToken&&date(a.fup.leaseUntil)>c.now() : !a.fup?.leaseUntil||date(a.fup.leaseUntil)<=c.now(),'Assignment already leased or lease expired');
  check(!await c.A.exists({tenantId,routerId:a.routerId,username:a.username,accessType:'pppoe',_id:{$ne:a._id},status:{$ne:'released'}}),'Ambiguous subscriber identity');
  // Refuse old work that is actively executing. Pending work is NOT replayed.
  check(!await c.O.exists({tenantId,assignmentId,status:'processing',leaseUntil:{$gt:nowDate(c)}}),'Another network operation is executing');
  const customer=await c.C.findOne({_id:a.customerId,tenantId}).select('accountNumber accountAliases connectionType status privacyProfile.isAnonymized plan expiryDate __v').lean();
  check(customer&&customer.connectionType==='pppoe'&&customer.status!=='archived'&&!customer.privacyProfile?.isAnonymized,'Customer is not eligible for local reconciliation');
  // Linking is not proof of ownership by itself. Require an exact current
  // billing reference or existing recorded alias; no fuzzy username matching.
  check([customer.accountNumber,...(customer.accountAliases||[])].includes(a.username),'Linked username must match an exact customer billing reference or verified alias');
  check(!await c.C.exists({tenantId,_id:{$ne:a.customerId},$or:[{accountNumber:a.username},{accountAliases:a.username}]}),'Subscriber billing reference is ambiguous');
  const plan=customer.plan?await c.P.findOne({_id:customer.plan,tenantId}).select('rateLimit').lean():null;
  check(plan&&(!a.profileId||same(a.profileId,plan._id))&&rate(plan.rateLimit),'Tenant billing plan and compatible PPP rate required');
  const entitlements=await c.paid({tenantId,customerId:a.customerId,queryMaxTimeMS:5000});
  const paidThrough=Math.min(date(customer.expiryDate),Math.max(0,...entitlements.map(e=>date(e.expiryDate))));
  const paid=customer.status==='active'&&paidThrough>c.now();
  const manual=a.manualState||a.desiredState;
  const desired=paid&&manual==='present'?'present':'suspended';
  const t=await transport(c,tenantId,id(a.routerId));
  const grant=await c.G.findOne({tenantId,routerId:a.routerId,revokedAt:null}).select('+fingerprint').lean();
  check(grant&&grant.fingerprint===t.fingerprint&&grant.transport===t.transport&&grant.tunnelHost===t.tunnelHost,'Platform router control approval missing, revoked or changed');
  const work=await reviewWork(c,a,paid,desired);
  const snapshot={work,assignmentId:id(a._id),customerId:id(a.customerId),routerId:id(a.routerId),username:a.username,profile:a.pppProfile,objectId:a.linkedAccount.routerId,
    originalComment:String(a.linkedAccount.originalComment||''),accountRevision:a.accessRevision||0,credentialVersion:a.credentialVersion||0,fupGeneration:a.fup?.generation||0,
    manual,storedDesired:a.desiredState,storedBilling:a.billingState,customerVersion:customer.__v||0,customerStatus:customer.status,planId:id(plan._id),rateLimit:plan.rateLimit,
    paidThrough:paid?paidThrough:null,billingState:paid?'allowed':'blocked',desired,grantGeneration:grant.generation};
  return {a,customer,grant,t,snapshot};
}
function exactSecret(rows,f,expectedComment,expectedDisabled){
  const a=f.a;
  check(Array.isArray(rows)&&rows.length===1,'Exact local PPPoE object missing or ambiguous');
  const r=rows[0];
  check(r['.id']===a.linkedAccount.routerId&&r.name===a.username&&r.service==='pppoe'&&r.profile===a.pppProfile&&disabledValue(r.disabled),'Existing PPPoE object or profile differs');
  check(!a.macAddress||String(r['caller-id']||'').toUpperCase()===a.macAddress.toUpperCase(),'Existing router caller identity differs from linked assignment');
  check(!a.ipAddress||String(r['remote-address']||'')===a.ipAddress,'Existing router remote address differs from linked assignment');
  const comment=String(r.comment||'');
  check(comment===marker(a)||(comment===String(a.linkedAccount.originalComment||'')&&!comment.startsWith('billing-assignment:')),'Router object is owned by another assignment or changed');
  if(expectedComment!==undefined)check(comment===expectedComment,'Router ownership changed after review');
  if(expectedDisabled!==undefined)check(yes(r.disabled)===expectedDisabled,'Router enabled state changed after review');
  return {comment,disabled:yes(r.disabled),callerId:String(r['caller-id']||''),remoteAddress:String(r['remote-address']||''),localAddress:String(r['local-address']||'')};
}
function exactProfile(rows,f){
  check(Array.isArray(rows)&&rows.length===1&&rows[0].name===f.a.pppProfile&&rows[0]['rate-limit']===f.snapshot.rateLimit,'Existing router PPP profile rate must exactly match the billing plan');
}
const call = (c,f,path,words,token) => c.command(path,words,{tenantId:id(f.a.tenantId),serverId:id(f.a.routerId),timeoutMs:15000,retryCount:1,...(token?{localPppCapability:token}:{})});
async function routerState(c,f){
  const row=exactSecret(await call(c,f,'/ppp/secret/print',[fields,'?name='+f.a.username]),f);
  exactProfile(await call(c,f,'/ppp/profile/print',[profileFields,'?name='+f.a.pppProfile]),f);
  return row;
}
const safeReview=(w,s)=>({reviewId:id(w._id),assignmentId:s.assignmentId,username:s.username,profile:s.profile,rateLimit:s.rateLimit,desiredState:s.desired,paidThrough:s.paidThrough?new Date(s.paidThrough):null,
  routerDisabled:s.router.disabled,ownershipMarked:s.router.comment==='billing-assignment:'+s.assignmentId,networkWorkWillConfirm:!!s.work.network,accessWorkWillConfirm:!!s.work.access,expiresAt:w.expiresAt,status:w.status});
async function review(input,d={}){
  const c=context(d),f=await fixture(c,input);
  const router=await routerState(c,f);
  const fresh=await fixture(c,input);
  check(eq(f.snapshot,fresh.snapshot));
  const snapshot={...f.snapshot,router};
  const work=await c.W.create({tenantId:input.tenantId,actorId:input.actorId,assignmentId:input.assignmentId,routerId:f.a.routerId,customerId:f.a.customerId,grantGeneration:f.grant.generation,snapshotDigest:seal(c,snapshot),expiresAt:new Date(c.now()+120000),status:'reviewed'});
  return safeReview(work,snapshot);
}
async function latest({tenantId,assignmentId},d={}){
  requireIds(tenantId,assignmentId); const c=context(d);
  const w=await c.W.findOne({tenantId,assignmentId}).sort({createdAt:-1}).select('status expiresAt completedAt createdAt networkWorkCompleted accessWorkCompleted').lean();
  return w?{status:w.status==='executing'&&date(w.expiresAt)<c.now()?'unconfirmed':w.status,createdAt:w.createdAt,completedAt:w.completedAt||null,networkWorkCompleted:w.status==='confirmed'&&w.networkWorkCompleted===true,accessWorkCompleted:w.status==='confirmed'&&w.accessWorkCompleted===true}:null;
}
async function execute(input,d={}){
  const {tenantId,assignmentId,actorId,reviewId,confirmUsername}=input;
  requireIds(tenantId,assignmentId,actorId,reviewId);
  const c=context(d);
  const w=await c.W.findOneAndUpdate({_id:reviewId,tenantId,assignmentId,actorId,status:'reviewed',expiresAt:{$gt:nowDate(c)}},{$set:{status:'executing'}},{new:true}).select('+snapshotDigest +grantGeneration').lean();
  check(w,'Review expired, already used or belongs to another actor');
  let expected; const token=randomUUID();
  let held=false,attempted=false;
  const finalize=(status,fields={})=>c.W.updateOne({_id:w._id,tenantId,status:'executing'},{$set:{status,completedAt:nowDate(c),...fields}});
  try{
    const initial=await fixture(c,input);
    check(confirmUsername===initial.snapshot.username,'Confirm the exact subscriber username');
    check(initial.grant.generation===w.grantGeneration,'Router approval changed');
    const reviewedRouter=await routerState(c,initial);
    expected={...initial.snapshot,router:reviewedRouter};
    check(seal(c,expected)===w.snapshotDigest,'Review changed: payment, account identity, router state or grant; review again');
    const leaseFilter={_id:assignmentId,tenantId,routerId:w.routerId,accessRevision:expected.accountRevision,credentialVersion:expected.credentialVersion,
      status:{$ne:'released'},desiredState:expected.storedDesired,$or:[{'fup.leaseUntil':null},{'fup.leaseUntil':{$lte:nowDate(c)}}]};
    held=!!await c.A.findOneAndUpdate(leaseFilter,{$set:{'fup.leaseToken':token,'fup.leaseUntil':new Date(c.now()+180000)}},{new:true});
    check(held,'Assignment changed or is currently leased');
    const guard=async()=>{
      check(c.now()<date(w.expiresAt),'Review expired during execution');
      const live=await fixture(c,input,token);
      check(eq(live.snapshot,initial.snapshot),'Payment, assignment or platform approval changed; review again');
      return live;
    };
    const f=await guard();
    const first=await routerState(c,f);
    check(eq(first,expected.router),'Router object, profile or access state changed since review');
    let current=first;
    const mutate=async(path,words,verify)=>{
      await guard();
      const capability=cap.issue({cfg:f.t.cfg,route:f.t.route,path,words,guard,verifyRouter:verify},c.env);
      attempted=true;
      await call(c,f,path,words,capability);
    };
    const verifySecret=async(client)=>{
      const row=exactSecret(await client.write('/ppp/secret/print',[fields,'?name='+f.a.username]),f,current.comment,current.disabled);
      check(eq(row,current),'Router account addressing changed');
      exactProfile(await client.write('/ppp/profile/print',[profileFields,'?name='+f.a.pppProfile]),f);
    };
    if(current.comment!==marker(f.a)){
      await mutate('/ppp/secret/set',['=.id='+expected.objectId,'=comment='+marker(f.a)],verifySecret);
      const next=await routerState(c,f);check(eq(next,{...current,comment:marker(f.a)}),'Ownership marker not confirmed');current=next;
    }
    const disabled=expected.desired==='suspended';
    if(current.disabled!==disabled){
      await mutate('/ppp/secret/set',['=.id='+expected.objectId,'=disabled='+(disabled?'yes':'no')],verifySecret);
      const next=await routerState(c,f);check(eq(next,{...current,disabled}),'Requested state not confirmed');current=next;
    }
    if(disabled){
      const sessions=await call(c,f,'/ppp/active/print',[sessionFields,'?name='+f.a.username]);
      check(Array.isArray(sessions)&&sessions.length<=10&&sessions.every(s=>s.name===f.a.username&&s.service==='pppoe'&&objectId(s['.id'])),'Unexpected or ambiguous sessions; review router');
      for(const session of sessions){
        await mutate('/ppp/active/remove',['=.id='+session['.id']],async client=>{
          await verifySecret(client);
          const rows=await client.write('/ppp/active/print',[sessionFields,'?name='+f.a.username]);
          check(rows.filter(s=>s['.id']===session['.id']&&s.name===f.a.username&&s.service==='pppoe').length===1,'Exact live session changed; review again');
        });
      }
      check((await call(c,f,'/ppp/active/print',[sessionFields,'?name='+f.a.username])).length===0,'Suspended session remains active');
    }
    const confirmed=await routerState(c,f);check(eq(confirmed,current),'Router confirmation changed');
    await guard();
    // Lock the customer and re-read the immutable review in the transaction
    // before acknowledging only this assignment. No prior queue is replayed.
    const acknowledged=await c.transaction(async()=>{
      await guard();
      const customer=await c.C.findOneAndUpdate({_id:w.customerId,tenantId,__v:expected.customerVersion},{$inc:{__v:1}});
      check(customer,'Customer changed before confirmation');
      const updated=await c.A.updateOne({_id:assignmentId,tenantId,routerId:w.routerId,accessRevision:expected.accountRevision,credentialVersion:expected.credentialVersion,
        'fup.leaseToken':token,'fup.leaseUntil':{$gt:nowDate(c)},status:{$ne:'released'},desiredState:expected.storedDesired},
        {$set:{billingState:expected.billingState,desiredState:expected.desired,observedState:expected.desired,status:disabled?'suspended':'active',lastSynchronizedAt:nowDate(c),lastError:null},$inc:{accessRevision:1}});
      check(updated.matchedCount===1,'Assignment changed before confirmation');
      const grant=await c.G.updateOne({tenantId,routerId:w.routerId,generation:w.grantGeneration,revokedAt:null},{$set:{lastConfirmedAt:nowDate(c)}});
      check(grant.matchedCount===1,'Router approval changed before confirmation');
      const acknowledged=await acknowledgeReviewedWork(c,f,expected,assignmentId);
      await c.audit({tenantId,actor:actorId,action:'local-ppp-control.confirm',payload:{assignmentId,routerId:w.routerId,reviewId,observedState:expected.desired,...acknowledged,...(expected.work.network?{networkOperationId:expected.work.network.id}:{}),...(expected.work.access?{accessOutboxId:expected.work.access.id,accessGeneration:expected.work.access.generation}:{})}});
      check((await finalize('confirmed',acknowledged)).matchedCount===1,'Review confirmation record changed');
      return acknowledged;
    });
    return {status:'confirmed',observedState:expected.desired,...acknowledged};
  }catch(e){
    await finalize(attempted?'unconfirmed':'refused');
    if(attempted&&held)await c.A.updateOne({_id:assignmentId,tenantId,accessRevision:expected.accountRevision,'fup.leaseToken':token},{$set:{observedState:'unknown',status:'error',lastSynchronizedAt:null,lastError:'Reviewed local reconciliation outcome is unconfirmed; review exact account again.'}});
    await c.audit({tenantId,actor:actorId,action:'local-ppp-control.'+(attempted?'unconfirmed':'refused'),payload:{assignmentId,routerId:w.routerId,reviewId}});
    throw fail(attempted?502:409,attempted?'Router outcome unconfirmed; review the exact account again. No automatic retry.':e.statusCode===409?e.message:'Review refused; verify router and entitlement');
  }finally{
    if(held) await c.A.updateOne({_id:assignmentId,tenantId,'fup.leaseToken':token},{$unset:{'fup.leaseToken':1,'fup.leaseUntil':1}});
  }
}
module.exports={inspectGrant,approveGrant,revokeGrant,review,execute,latest};
