'use strict';
// Explicit, bounded single-account work; never scans/replays existing queues.
const {randomUUID,createHmac} = require('node:crypto');
const cap = require('./staticControlCapability');
const id = v => String(v || '');
const valid = v => /^[a-f0-9]{24}$/.test(id(v));
const same = (a,b) => id(a) === id(b);
const fail = (statusCode,message) => Object.assign(Error(message),{statusCode});
const requireIds = (...ids) => {if(!ids.every(v=>typeof v==='string'&&valid(v))) throw fail(400,'Select exact workspace, router and assignment');};
const check = (condition,message='Review is stale; verify the exact account again') => {if(!condition) throw fail(409,message);};
const objectId = v => /^\*[a-f0-9]+$/i.test(v||'');
const safeName = v => typeof v==='string' && v.length>0 && v.length<=128 && v.trim()===v && !/[\x00-\x1f\x7f]/.test(v);
const yes = v => v===true||v==='yes'||v==='true';
const date = v => {const t=v?+new Date(v):0;return Number.isFinite(t)?t:0;};
const counter = v => Number.isSafeInteger(v)&&v>=0;
const nowDate = c => new Date(c.now());
const eq = (a,b) => JSON.stringify(a)===JSON.stringify(b);
const seal = (c,snapshot) => createHmac('sha256',c.env.JWT_SECRET).update('static-review-v1:').update(JSON.stringify(snapshot)).digest('hex');
const marker = a => 'sb-static-assignment:'+id(a._id);
function context(d={}){
  const env=d.env||process.env;
  if(!cap.enabled(env)) throw fail(404,'Controlled static IPv4 reconciliation is disabled');
  return {env,now:d.now||Date.now,G:d.Grant||require('../models/StaticControlGrant'),W:d.Work||require('../models/StaticReconciliation'),
    A:d.Assignment||require('../models/NetworkAssignment'),C:d.Customer||require('../models/customers'),P:d.Plan||require('../models/plan'),
    M:d.Membership||require('../models/Membership'),O:d.Operation||require('../models/NetworkOperation'),X:d.Outbox||require('../models/AccessOutbox'),I:d.IpAssignment||require('../models/IpAssignment'),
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
    await c.audit({tenantId,actor:actorId,action:'static-control.approve',payload:{routerId,transport:t.transport,tunnelHost:t.tunnelHost}});
    return safeGrant(row);
  });
}
async function revokeGrant({tenantId,routerId,actorId},d={}){
  requireIds(tenantId,routerId,actorId); const c=context(d);
  await c.transaction(async()=>{
    const row=await c.G.findOneAndUpdate({tenantId,routerId,revokedAt:null},{$set:{revokedAt:nowDate(c),revokedBy:actorId,generation:randomUUID()}},{new:true});
    check(row,'No active router grant');
    await c.audit({tenantId,actor:actorId,action:'static-control.revoke',payload:{routerId}});
  });
  await c.invalidate(tenantId,routerId); // close cached channels and queued work after revocation
}
const unresolved=['pending','processing','failed','dead-letter'];
// An old operation has no explicit accessRevision field. Never infer that
// mismatched, multiple or failed work was fulfilled. Only a single exact,
// unleased, pending record matching the verified requested intent may be acknowledged.
async function reviewWork(c,a,paid,desired){
  const empty={network:null,access:null};
  if(!['present','suspended'].includes(desired)||a.desiredState!==desired||a.billingState!==(paid?'allowed':'blocked'))return empty;
  const scope={tenantId:a.tenantId,customerId:a.customerId};
  const operations=await c.O.find({tenantId:a.tenantId,$or:[{customerId:a.customerId},{assignmentId:a._id}],status:{$in:unresolved}}).select('_id customerId assignmentId routerId operationType status desiredState updatedAt attempts leaseUntil +leaseToken').limit(2).maxTimeMS(5000).lean();
  let network=null;
  if(operations.length===1){
    const op=operations[0];
    if(same(op.assignmentId,a._id)&&same(op.routerId,a.routerId)&&same(op.customerId,a.customerId)&&['assignment.provision','assignment.reconcile'].includes(op.operationType)&&op.status==='pending'&&eq(op.desiredState,{status:desired})&&counter(op.attempts)&&date(op.updatedAt)&&!op.leaseUntil&&!op.leaseToken)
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
    const result=await c.O.updateOne({...scope,routerId:f.a.routerId,assignmentId,_id:n.id,operationType:n.type,status:'pending',desiredState:{status:expected.desired},
      attempts:n.attempts,updatedAt:new Date(n.updatedAt),leaseUntil:null,leaseToken:null},{$set:{status:'complete',observedState:{state:expected.desired,ipAddress:f.a.ipAddress,verified:true},completedAt:nowDate(c),lastError:null},$unset:{leaseUntil:1,leaseToken:1}});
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
const {isIPv4}=require('node:net');
const {parseCidr,ipv4ToInt}=require('./ipamMath');
const mac=v=>typeof v==='string'&&/^(?:[a-f0-9]{2}:){5}[a-f0-9]{2}$/i.test(v)&&v!=='00:00:00:00:00:00'&&!(parseInt(v.slice(0,2),16)&1);
const segment=v=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,64}$/.test(v);
const host=v=>isIPv4(v)&&!(/^(0\.|127\.|169\.254\.|22[4-9]\.|23\d\.|24\d\.|25\d\.)/.test(v));
const exactTarget=(v,ip)=>v===ip||v===ip+'/32';
const normalRate=v=>{const m=/^([1-9]\d{0,11})([kKMGT]?)\/([1-9]\d{0,11})([kKMGT]?)$/.exec(v||'');return m? [BigInt(m[1])*({k:1000n,m:1000000n,g:1000000000n,t:1000000000000n}[m[2].toLowerCase()]||1n),BigInt(m[3])*({k:1000n,m:1000000n,g:1000000000n,t:1000000000000n}[m[4].toLowerCase()]||1n)].map(String).join('/'):null;};
const rangeContains=(raw,ip)=>{
  if(typeof raw!=='string'||!raw)throw fail(409,'Unrecognized IP range or queue target; manual topology review required');
  const n=ipv4ToInt(ip);
  return raw.split(',').some(s=>{
    s=s.trim();
    if(s.includes('-')){const [a,b,...rest]=s.split('-');check(!rest.length&&isIPv4(a)&&isIPv4(b)&&ipv4ToInt(a)<=ipv4ToInt(b),'Unrecognized address range');return n>=ipv4ToInt(a)&&n<=ipv4ToInt(b);}
    if(s.includes('/')){check(/^\d+\.\d+\.\d+\.\d+\/\d{1,2}$/.test(s),'Unrecognized network target');return parseCidr(s).contains(ip);}
    check(isIPv4(s),'Non-IPv4 or interface queue target requires manual review');
    return s===ip;
  });
};
const accessMarker=(a,direction)=>'sb-static-access:'+id(a._id)+':'+direction;
async function fixture(c,input,leaseToken=null){
  const {tenantId,assignmentId,actorId,queueName,segment:iface,macAddress}=input;
  requireIds(tenantId,assignmentId,actorId);
  check(cap.enabled(c.env),'Control disabled');
  check(safeName(queueName)&&segment(iface)&&mac(macAddress),'Select exact existing queue, routed subscriber interface and unicast MAC');
  check(await c.M.exists({tenant:tenantId,user:actorId,role:{$in:['owner','admin']}}),'Workspace owner or administrator required');
  const a=await c.A.findOne({_id:assignmentId,tenantId}).lean();
  check(a&&a.accessType==='static'&&a.authenticationMode==='local'&&!a.releasedAt&&!a.radiusServerId&&a.status!=='released'&&['present','suspended'].includes(a.desiredState)&&['present','suspended'].includes(a.manualState||a.desiredState)&&host(a.ipAddress)&&!a.policyId&&!a.fupPolicyId&&!a.fup?.baseline&&(!a.fup?.desired||a.fup.desired==='normal')&&(!a.fup?.applied||a.fup.applied==='normal')&&counter(a.accessRevision||0),'Only one existing unreleased static service without FUP is supported; address release and policy conflicts require separate review');
  check(!a.macAddress||a.macAddress.toUpperCase()===macAddress.toUpperCase(),'Assigned device MAC differs');
  const bound=a.staticIdentity;
  if(bound?.queueId) check(bound.queueName===queueName&&bound.segment===iface&&bound.macAddress===macAddress.toUpperCase(),'Previously confirmed queue identity cannot be changed here');
  check(leaseToken?a.fup?.leaseToken===leaseToken&&date(a.fup.leaseUntil)>c.now():!a.fup?.leaseUntil||date(a.fup.leaseUntil)<=c.now(),'Assignment already leased or lease expired');
  check(!await c.A.exists({tenantId,routerId:a.routerId,ipAddress:a.ipAddress,_id:{$ne:a._id},status:{$ne:'released'}}),'Another assignment reserves this router IP');
  check(!await c.O.exists({tenantId,assignmentId,status:'processing',leaseUntil:{$gt:nowDate(c)}}),'Another network operation is executing');
  const customer=await c.C.findOne({_id:a.customerId,tenantId}).select('accountNumber accountAliases connectionType status privacyProfile.isAnonymized plan expiryDate __v staticConfig.ip').lean();
  check(customer&&customer.connectionType==='static'&&customer.status!=='archived'&&!customer.privacyProfile?.isAnonymized,'Customer is not eligible for static reconciliation');
  check(!customer.staticConfig?.ip||customer.staticConfig.ip===a.ipAddress,'Legacy billing IP differs from exact assignment');
  check(!await c.C.exists({tenantId,_id:{$ne:a.customerId},$or:[{'staticConfig.ip':a.ipAddress},{accountNumber:queueName},{accountAliases:queueName}]}),'Billing IP or queue identity belongs to another customer');
  check(queueName==='billing-'+assignmentId||[customer.accountNumber,...(customer.accountAliases||[])].includes(queueName)||bound?.queueName===queueName,'Queue must match exact billing reference or previously confirmed assignment');
  if(c.I)check(!await c.I.exists({tenantId,ipAddress:a.ipAddress,status:{$ne:'released'},$or:[{customer:{$ne:a.customerId}},{purpose:{$ne:'customer-wan'}}]}),'IP allocation belongs to another customer or infrastructure');
  const plan=customer.plan?await c.P.findOne({_id:customer.plan,tenantId}).select('rateLimit').lean():null;
  check(plan&&(!a.profileId||same(a.profileId,plan._id))&&normalRate(plan.rateLimit),'Tenant plan with an exact bounded bidirectional rate required');
  const entitlements=await c.paid({tenantId,customerId:a.customerId,queryMaxTimeMS:5000});
  const paidThrough=Math.min(date(customer.expiryDate),Math.max(0,...entitlements.map(e=>date(e.expiryDate))));
  const paid=customer.status==='active'&&paidThrough>c.now();
  const manual=a.manualState||a.desiredState;
  const desired=paid&&manual==='present'?'present':'suspended';
  const t=await transport(c,tenantId,id(a.routerId));
  const grant=await c.G.findOne({tenantId,routerId:a.routerId,revokedAt:null}).select('+fingerprint').lean();
  check(grant&&grant.fingerprint===t.fingerprint&&grant.transport===t.transport&&grant.tunnelHost===t.tunnelHost,'Platform static-control approval missing, revoked or changed');
  const work=await reviewWork(c,a,paid,desired);
  const snapshot={work,assignmentId:id(a._id),customerId:id(a.customerId),routerId:id(a.routerId),ipAddress:a.ipAddress,queueName,segment:iface,macAddress:macAddress.toUpperCase(),
    bound:bound?.queueId?{queueId:bound.queueId,queueName:bound.queueName,segment:bound.segment,macAddress:bound.macAddress}:null,
    accountRevision:a.accessRevision||0,manual,storedDesired:a.desiredState,storedBilling:a.billingState,customerVersion:customer.__v||0,customerStatus:customer.status,
    planId:id(plan._id),rateLimit:normalRate(plan.rateLimit),paidThrough:paid?paidThrough:null,billingState:paid?'allowed':'blocked',desired,grantGeneration:grant.generation};
  return {a,customer,grant,t,snapshot};
}
const call=(c,f,path,words,token)=>c.command(path,words,{tenantId:id(f.a.tenantId),serverId:id(f.a.routerId),timeoutMs:token?60000:10000,retryCount:1,...(token?{staticControlCapability:token}:{})});
function rows(v){check(Array.isArray(v)&&v.length<=2000,'Incomplete or unusually large router inventory; no mutation allowed');return v;}
function boolNo(v){return v===false||v==='no'||v==='false';}
function validateRule(r,f,direction){
  const s=f.snapshot,src=direction==='src';
  const allowed=new Set(['.id','chain','action','src-address','dst-address','in-interface','out-interface','comment','disabled','dynamic','invalid','log','log-prefix','bytes','packets']);
  check(objectId(r['.id'])&&r.comment===accessMarker(f.a,direction)&&r.chain==='forward'&&r.action==='drop'&&boolNo(r.disabled)&&
    !yes(r.dynamic)&&!yes(r.invalid)&&!yes(r.log)&&!(r['log-prefix']||'')&&exactTarget(r[src?'src-address':'dst-address'],s.ipAddress)&&r[src?'in-interface':'out-interface']===s.segment&&
    !(r[src?'dst-address':'src-address']||'')&&!(r[src?'out-interface':'in-interface']||'')&&Object.keys(r).every(k=>allowed.has(k)||r[k]===''||r[k]===null),'Existing billing rule does not match the exact scoped drop; no overwrite or removal allowed');
  return {id:r['.id'],direction};
}
// Read full settings for existing rules (not a restricted projection that could
// hide extra match conditions). The result retains only exact scoped identity.
async function routerState(c,f,read=(path,words)=>call(c,f,path,words)){
  const s=f.snapshot,ip=s.ipAddress;
  const queues=rows(await read('/queue/simple/print',['=.proplist=.id,name,target,comment,max-limit,disabled,parent']));
  const selected=queues.filter(q=>q.name===s.queueName);
  check(selected.length===1,'Exact existing queue missing or ambiguous');
  const q=selected[0],comment=String(q.comment||'');
  check(objectId(q['.id'])&&exactTarget(q.target,ip)&&boolNo(q.disabled)&&(!q.parent||q.parent==='none')&&normalRate(q['max-limit'])===s.rateLimit,'Existing queue must be enabled, unparented, exact /32 and match the paid plan rate');
  check(!s.bound||s.bound.queueId===q['.id'],'Existing queue object ID changed');
  check(comment===marker(f.a)||comment==='Billing assignment '+s.assignmentId||(!s.bound&&!/^(?:billing-assignment:|Billing assignment |sb-static-assignment:)/i.test(comment)),'Existing queue is owned by another assignment or marker changed');
  for(const other of queues)if(other!==q)check(other.parent!==q.name&&!rangeContains(String(other.target||''),ip),'Overlapping queue target or dependent child queue requires separate review');
  const interfaces=rows(await read('/interface/print',['=.proplist=name,type,running,disabled','?name='+s.segment]));
  check(interfaces.length===1&&interfaces[0].name===s.segment&&yes(interfaces[0].running)&&boolNo(interfaces[0].disabled),'Exact routed interface must be running and enabled');
  const addresses=rows(await read('/ip/address/print',['=.proplist=.id,address,interface,disabled,invalid']));
  const matches=addresses.filter(r=>!yes(r.disabled)&&!yes(r.invalid)&&isIPv4(String(r.address||'').split('/')[0])&&rangeContains(r.address,ip));
  check(matches.length===1&&matches[0].interface===s.segment&&matches[0].address.split('/')[0]!==ip&&parseCidr(matches[0].address).isUsableHost(ip),'IP must be a unique usable host on the exact routed subscriber segment');
  const arps=rows(await read('/ip/arp/print',['=.proplist=.id,address,mac-address,interface,dynamic,invalid,disabled','?address='+ip]));
  check(arps.length===1&&arps[0].address===ip&&arps[0].interface===s.segment&&String(arps[0]['mac-address']||'').toUpperCase()===s.macAddress&&boolNo(arps[0].dynamic)&&!yes(arps[0].invalid)&&!yes(arps[0].disabled)&&objectId(arps[0]['.id']),'Exact permanent ARP MAC/interface binding required; no dynamic/spoofed identity adoption');
  const dhcp=rows(await read('/ip/dhcp-server/lease/print',['=.proplist=address,active-address,mac-address,server']));
  check(!dhcp.some(r=>r.address===ip||r['active-address']===ip),'IP also appears in DHCP leases');
  const pools=rows(await read('/ip/pool/print',['=.proplist=name,ranges']));
  check(!pools.some(r=>rangeContains(String(r.ranges||''),ip)),'IP overlaps a dynamic router address pool');
  const ppp=rows(await read('/ppp/active/print',['=.proplist=address','?address='+ip]));
  const hotspot=rows(await read('/ip/hotspot/active/print',['=.proplist=address','?address='+ip]));
  check(!ppp.length&&!hotspot.length,'IP assigned to an active PPPoE or hotspot session');
  const ipv6=rows(await read('/ipv6/address/print',['=.proplist=address,interface,disabled']));
  check(!ipv6.some(r=>r.interface===s.segment&&!yes(r.disabled)&&!/^fe80:/i.test(String(r.address||''))),'IPv6 service on this segment requires separate dual-stack authorization review');
  const lists=rows(await read('/ip/firewall/address-list/print',['=.proplist=list,address']));
  check(!lists.some(r=>['STATIC_ALLOW','STATIC_BLOCK'].includes(r.list)&&rangeContains(String(r.address||''),ip)),'Legacy static allow/block overlaps this IP; retire separately');
  const filters=rows(await read('/ip/firewall/filter/print',[]));
  check(!filters.some(r=>!yes(r.disabled)&&(r.action==='fasttrack-connection'||/^(Allow paid static IPs|Block unpaid static IPs|Drop unknown on |MONITOR unknown on |EST\/REL \(billing\))/.test(String(r.comment||'')))),'Legacy static enforcement or active FastTrack requires separate topology review');
  check(!filters.some(r=>String(r.comment||'').startsWith('billing-fup-'+s.assignmentId)||String(r.comment||'').startsWith('billing-access-'+s.assignmentId)),'Legacy assignment billing/FUP rules require separate review');
  const forward=filters.filter(r=>r.chain==='forward');
  const own=[];
  for(const dir of ['src','dst']){
    const matched=filters.filter(r=>r.comment===accessMarker(f.a,dir));
    check(matched.length<=1,'Duplicate assignment filter marker');
    if(matched.length){
      const r=matched[0];own.push(validateRule(r,f,dir));
      const index=forward.indexOf(r);
      check(index>=0&&forward.slice(0,index).every(x=>x.action==='drop'&&/^sb-static-access:[a-f0-9]{24}:(src|dst)$/.test(String(x.comment||''))),'Assignment block is not before all other forward rules; manual review required');
    }
  }
  check(!forward.length||objectId(forward[0]['.id']),'Forward rule identity unavailable');
  return {queue:{id:q['.id'],comment,rate:s.rateLimit},arpId:arps[0]['.id'],addressId:matches[0]['.id']||null,address:matches[0].address,rules:own,firstForward:forward[0]?.['.id']||null};
}
const safeReview=(w,s)=>({reviewId:id(w._id),assignmentId:s.assignmentId,ipAddress:s.ipAddress,queueName:s.queueName,segment:s.segment,macAddress:s.macAddress,rateLimit:s.rateLimit,desiredState:s.desired,paidThrough:s.paidThrough?new Date(s.paidThrough):null,ownershipMarked:s.router.queue.comment===marker({_id:s.assignmentId}),currentBlockCount:s.router.rules.length,networkWorkWillConfirm:!!s.work.network,accessWorkWillConfirm:!!s.work.access,expiresAt:w.expiresAt,status:w.status});
async function review(input,d={}){
  const c=context(d),f=await fixture(c,input);
  const router=await routerState(c,f),fresh=await fixture(c,input);
  check(eq(f.snapshot,fresh.snapshot));
  const snapshot={...f.snapshot,router};
  const work=await c.W.create({tenantId:input.tenantId,actorId:input.actorId,assignmentId:input.assignmentId,routerId:f.a.routerId,customerId:f.a.customerId,grantGeneration:f.grant.generation,snapshotDigest:seal(c,snapshot),expiresAt:new Date(c.now()+300000),status:'reviewed'});
  return safeReview(work,snapshot);
}
async function latest({tenantId,assignmentId},d={}){
  requireIds(tenantId,assignmentId);const c=context(d);
  const w=await c.W.findOne({tenantId,assignmentId}).sort({createdAt:-1}).select('status expiresAt completedAt createdAt networkWorkCompleted accessWorkCompleted').lean();
  return w?{status:w.status==='executing'&&date(w.expiresAt)<c.now()?'unconfirmed':w.status,createdAt:w.createdAt,completedAt:w.completedAt||null,networkWorkCompleted:w.status==='confirmed'&&w.networkWorkCompleted===true,accessWorkCompleted:w.status==='confirmed'&&w.accessWorkCompleted===true}:null;
}
async function execute(input,d={}){
  const {tenantId,assignmentId,actorId,reviewId,confirmIp}=input;
  requireIds(tenantId,assignmentId,actorId,reviewId);
  const c=context(d);
  const w=await c.W.findOneAndUpdate({_id:reviewId,tenantId,assignmentId,actorId,status:'reviewed',expiresAt:{$gt:nowDate(c)}},{$set:{status:'executing'}},{new:true}).select('+snapshotDigest +grantGeneration').lean();
  check(w,'Review expired, already used or belongs to another actor');
  let expected,held=false,attempted=false;const token=randomUUID();
  const finalize=(status,fields={})=>c.W.updateOne({_id:w._id,tenantId,status:'executing'},{$set:{status,completedAt:nowDate(c),...fields}});
  try{
    const initial=await fixture(c,input);
    check(confirmIp===initial.snapshot.ipAddress,'Confirm exact static IPv4 address');
    check(initial.grant.generation===w.grantGeneration,'Router approval changed');
    const reviewedRouter=await routerState(c,initial);
    expected={...initial.snapshot,router:reviewedRouter};
    check(seal(c,expected)===w.snapshotDigest,'Review changed: payment, queue, device/IP, router or grant; review again');
    held=!!await c.A.findOneAndUpdate({_id:assignmentId,tenantId,routerId:w.routerId,accessRevision:expected.accountRevision,status:{$ne:'released'},desiredState:expected.storedDesired,$or:[{'fup.leaseUntil':null},{'fup.leaseUntil':{$lte:nowDate(c)}}]},{$set:{'fup.leaseToken':token,'fup.leaseUntil':new Date(c.now()+360000)}},{new:true});
    check(held,'Assignment changed or is currently leased');
    const guard=async()=>{
      check(c.now()<date(w.expiresAt),'Review expired during execution');
      const live=await fixture(c,input,token);check(eq(live.snapshot,initial.snapshot),'Payment, assignment, queue work or approval changed; review again');return live;
    };
    const f=await guard();let current=await routerState(c,f);check(eq(current,expected.router),'Router changed since review');
    const mutate=async(path,words)=>{
      await guard();
      const verifyRouter=async client=>{const live=await routerState(c,f,(path,words)=>client.write(path,words));check(eq(live,current),'Router changed in serialized write queue');};
      const capability=cap.issue({cfg:f.t.cfg,route:f.t.route,path,words,guard,verifyRouter},c.env);attempted=true;
      await call(c,f,path,words,capability);
    };
    function stable(next){check(eq(next.queue,current.queue)&&next.arpId===current.arpId&&next.address===current.address&&next.addressId===current.addressId,'Queue or device changed during reconciliation');}
    if(current.queue.comment!==marker(f.a)){
      await mutate('/queue/simple/set',['=.id='+current.queue.id,'=comment='+marker(f.a)]);
      const next=await routerState(c,f);
      check(eq(next,{...current,queue:{...current.queue,comment:marker(f.a)}}),'Queue marker not confirmed');current=next;
    }
    const blocked=expected.desired==='suspended';
    if(blocked){
      for(const direction of ['src','dst'])if(!current.rules.some(r=>r.direction===direction)){
        const words=['=chain=forward','=action=drop','='+direction+'-address='+expected.ipAddress+'/32','='+(direction==='src'?'in':'out')+'-interface='+expected.segment,'=comment='+accessMarker(f.a,direction),'=disabled=no'];
        if(current.firstForward)words.push('=place-before='+current.firstForward);
        await mutate('/ip/firewall/filter/add',words);
        const next=await routerState(c,f);stable(next);
        check(next.rules.length===current.rules.length+1&&next.rules.some(r=>r.direction===direction&&r.id===next.firstForward)&&current.rules.every(r=>next.rules.some(n=>eq(r,n))),'Exact leading drop rule not confirmed');current=next;
      }
    }else{
      for(const direction of ['src','dst']){
        const item=current.rules.find(r=>r.direction===direction);if(!item)continue;
        await mutate('/ip/firewall/filter/remove',['=.id='+item.id]);
        const next=await routerState(c,f);stable(next);
        check(eq(next.rules,current.rules.filter(r=>r.id!==item.id)),'Exact billing drop removal not confirmed');current=next;
      }
    }
    const confirmed=await routerState(c,f);check(eq(confirmed,current)&&confirmed.rules.length===(blocked?2:0),'Final scoped router state not confirmed');
    await guard();
    const acknowledged=await c.transaction(async()=>{
      await guard();
      const customer=await c.C.findOneAndUpdate({_id:w.customerId,tenantId,__v:expected.customerVersion},{$inc:{__v:1}});check(customer,'Customer changed before confirmation');
      const changed=await c.A.updateOne({_id:assignmentId,tenantId,routerId:w.routerId,accessRevision:expected.accountRevision,accessType:'static','fup.leaseToken':token,'fup.leaseUntil':{$gt:nowDate(c)},status:{$ne:'released'},desiredState:expected.storedDesired},
        {$set:{provisioningMode:'link',staticIdentity:{queueId:current.queue.id,queueName:expected.queueName,segment:expected.segment,macAddress:expected.macAddress},macAddress:expected.macAddress,billingState:expected.billingState,desiredState:expected.desired,observedState:expected.desired,status:blocked?'suspended':'active',lastSynchronizedAt:nowDate(c),lastError:null},$inc:{accessRevision:1}});
      check(changed.matchedCount===1,'Assignment changed before confirmation');
      const grant=await c.G.updateOne({tenantId,routerId:w.routerId,generation:w.grantGeneration,revokedAt:null},{$set:{lastConfirmedAt:nowDate(c)}});check(grant.matchedCount===1,'Router approval changed before confirmation');
      const ack=await acknowledgeReviewedWork(c,f,expected,assignmentId);
      await c.audit({tenantId,actor:actorId,action:'static-control.confirm',payload:{assignmentId,routerId:w.routerId,reviewId,observedState:expected.desired,...ack,...(expected.work.network?{networkOperationId:expected.work.network.id}:{}),...(expected.work.access?{accessOutboxId:expected.work.access.id,accessGeneration:expected.work.access.generation}:{})}});
      check((await finalize('confirmed',ack)).matchedCount===1,'Review confirmation record changed');return ack;
    });
    return {status:'confirmed',observedState:expected.desired,...acknowledged};
  }catch(e){
    await finalize(attempted?'unconfirmed':'refused');
    if(attempted&&held)await c.A.updateOne({_id:assignmentId,tenantId,accessRevision:expected.accountRevision,'fup.leaseToken':token},{$set:{observedState:'unknown',status:'error',lastSynchronizedAt:null,lastError:'Reviewed static reconciliation outcome unconfirmed; review exact account again.'}});
    await c.audit({tenantId,actor:actorId,action:'static-control.'+(attempted?'unconfirmed':'refused'),payload:{assignmentId,routerId:w.routerId,reviewId}});
    throw fail(attempted?502:409,attempted?'Router outcome unconfirmed; verify exact static service again. No automatic retry.':e.statusCode===409?e.message:'Review refused; verify router and entitlement');
  }finally{
    if(held)await c.A.updateOne({_id:assignmentId,tenantId,'fup.leaseToken':token},{$unset:{'fup.leaseToken':1,'fup.leaseUntil':1}});
  }
}
module.exports={inspectGrant,approveGrant,revokeGrant,review,execute,latest,routerState,normalRate};
