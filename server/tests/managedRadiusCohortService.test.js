'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {extensionPlan,extend}=require('../services/managedRadiusCohortService');
const {backupName}=require('../services/managedRadiusMigrationService');
const {compilePaidPolicy}=require('../services/managedRadiusPaidPolicy');
const [tenantId,bindingId,assignmentId,radiusServerId,routerId,customerId,planId,adminId,priorId]=['a','b','c','d','e','f','1','2','3'].map(v=>v.repeat(24));
const now=1700000000000;
const args={tenantId,bindingId,assignmentId,radiusServerId};
const confirm={...args,adminId,confirmBindingId:bindingId,confirmAssignmentId:assignmentId,confirmExistingPassword:true,password:'ExistingPass123',revision:4,desiredGeneration:3,accessRevision:2,credentialVersion:1,confirmUsername:'paid-existing',confirmStoredProfile:'Basic',confirmProfile:'Basic',confirmRouterObjectId:'*14',confirmRateLimit:'7M/3M',confirmValidUntil:now/1000+1800,confirmPlanId:planId};
const query=v=>({select:()=>query(v),lean:async()=>structuredClone(v)});
function fixture(){
 const a={_id:assignmentId,tenantId,routerId,customerId,username:'paid-existing',accessType:'pppoe',authenticationMode:'local',pppProfile:'Basic',provisioningMode:'link',linkedAccount:{routerId:'*14'},status:'active',desiredState:'present',manualState:'present',billingState:'allowed',accessRevision:2,credentialVersion:1};
 const b={_id:bindingId,tenantId,routerId,radiusServerId,sourceIp:'10.77.0.2',approvedBy:adminId,approvedAssignmentIds:[priorId],enabled:true,revokedAt:null,retiring:false,revision:4,desiredGeneration:3,issuedGeneration:3,acknowledgedGeneration:3,acknowledgedRevision:4,lastCacheAckAt:new Date(now-60000),issuedExpiresAt:now/1000+600};
 const customer={_id:customerId,tenantId,status:'active',connectionType:'pppoe',plan:planId,expiryDate:new Date(now+3600000)};
 const plan={_id:planId,tenantId,rateLimit:'7M/3M'};
 const backup={'.id':'*14',name:backupName(assignmentId),disabled:'yes',profile:'Basic',service:'pppoe','caller-id':'AA:BB:CC:DD:EE:FF','remote-address':'10.0.0.3'};
 const state={a,b,customer,plan,backup,entitlements:[{expiryDate:new Date(now+1800000)}],original:[],active:[],events:[],writes:[],commands:[],wakes:[],pending:false,duplicate:false,source:true,liveProfile:'Basic',profileRate:'7M/3M',failBinding:false,failAudit:false};
 const deps={now:()=>now,env:{MANAGED_RADIUS_SYNC_ENABLED:'true',MANAGED_RADIUS_MIGRATION_ENABLED:'true',MANAGED_RADIUS_COHORT_EXTENSION_ENABLED:'true',WG_MANAGED_TUNNEL_HUB_IP:'10.77.0.1'},
  Binding:{findOne:q=>{assert.deepEqual(q,{_id:bindingId,tenantId,radiusServerId,enabled:true,revokedAt:null,retiring:false});return query(state.b)},findOneAndUpdate:(q,u)=>{assert.equal(q.revision,4);assert.equal(q.desiredGeneration,3);assert.deepEqual(q.approvedAssignmentIds,{$eq:[priorId]});if(state.failBinding)return query(null);state.writes.push(u);state.b.approvedAssignmentIds.push(u.$addToSet.approvedAssignmentIds);state.b.desiredGeneration+=u.$inc.desiredGeneration;return query(state.b)}},
  Assignment:{findOne:q=>{assert.deepEqual(q,{_id:assignmentId,tenantId,routerId,accessType:'pppoe',authenticationMode:'local',status:'active',manualState:'present',desiredState:'present',billingState:'allowed'});return query(state.a)},exists:async q=>{assert.equal(q.routerId,routerId);assert.equal(q.username,a.username);assert.equal(q._id.$ne,assignmentId);return state.duplicate},findOneAndUpdate:async(q,u)=>{assert.equal(q.accessRevision,2);assert.equal(q.credentialVersion,1);state.writes.push(u);Object.assign(state.a,u.$set);state.a.accessRevision++;state.a.credentialVersion++;return state.a}},
  Customer:{findOne:q=>{assert.deepEqual(q,{_id:customerId,tenantId});return query(state.customer)},findOneAndUpdate:async()=>{state.writes.push({lock:customerId});return state.customer}},
  Plan:{findOne:()=>query(state.plan)},Router:{findOne:()=>query({host:'10.77.0.2'})},
  RadiusServer:{findOne:()=>query({host:'10.77.0.1',managedRouterId:routerId})},Operation:{exists:async()=>state.pending},
  sourceCheck:async()=>state.source,entitlements:async()=>state.entitlements,
  send:async(path,words)=>{state.commands.push([path,words]);return path==='/ppp/profile/print'?[{name:state.liveProfile,'rate-limit':state.profileRate}]:path==='/ppp/active/print'?state.active:words.includes('?name='+a.username)?state.original:[state.backup]},
  transaction:async work=>{const before=structuredClone(state);try{return await work()}catch(e){Object.assign(state,before);throw e}},
  encrypt:v=>'enc:v1:'+v,decrypt:v=>v.slice(7),audit:async doc=>{if(state.failAudit)throw Error('audit failed');state.events.push(doc)},notify:async id=>{state.wakes.push(id)}
 };
 return {state,deps};
}
function original(s,profile=s.liveProfile){s.original=[{'.id':'*14',name:s.a.username,profile,service:'pppoe',disabled:'no',comment:'billing-assignment:'+assignmentId}];}

test('preflight is read-only and extension converts only reviewed paid local identity, adds one scope and leaves prior cache unconfirmed',async()=>{
 const {state:s,deps}=fixture();original(s);
 const review=await extensionPlan(args,deps);
 assert.equal(review.paidThrough.toISOString(),new Date(now+1800000).toISOString());
 assert.equal(review.backupName,backupName(assignmentId));assert.equal(review.credentialVersion,1);
 assert.deepEqual(s.writes,[]);assert.deepEqual(s.commands.map(v=>v[0]),['/ppp/secret/print','/ppp/profile/print']);
 s.original=[];
 const result=await extend(confirm,deps);
 assert.deepEqual(s.b.approvedAssignmentIds,[priorId,assignmentId]);assert.equal(s.b.desiredGeneration,4);assert.equal(s.b.acknowledgedGeneration,3);
 assert.equal(s.a.username,'paid-existing');assert.equal(s.a.pppProfile,'Basic');assert.equal(s.a.billingState,'allowed');assert.equal(s.a.desiredState,'present');assert.equal(s.a.manualState,'present');
 assert.equal(s.a.authenticationMode,'radius');assert.equal(s.a.provisioningPassword,'enc:v1:'+confirm.password);assert.equal(s.a.radiusMigration.originalRouterObjectId,'*14');
 assert.equal(result.authorizationConfirmed,false);assert.deepEqual(s.wakes,[bindingId]);
 assert.equal(s.events[0].action,'managed-radius.cohort.extend');assert.ok(!JSON.stringify([review,result,s.events]).includes(confirm.password));
 assert.deepEqual(s.commands.map(v=>v[0]),['/ppp/secret/print','/ppp/profile/print','/ppp/profile/print','/ppp/secret/print','/ppp/secret/print','/ppp/active/print']);
 const policy=compilePaidPolicy({fixtures:[{assignment:s.a,binding:s.b,customer:s.customer,plan:s.plan,entitlements:s.entitlements}],now,decrypt:deps.decrypt});
 assert.equal(policy.accounts[0].username,s.a.username);assert.equal(policy.accounts[0].password,confirm.password);assert.equal(policy.accounts[0].validUntil,now/1000+1800);
});
test('disabled gate, wrong confirmation, stale review, unsynchronized lease, capacity, already-approved scope and invalid source refuse extension',async()=>{
 for(const [edit,override] of [
  [f=>f.deps.env.MANAGED_RADIUS_COHORT_EXTENSION_ENABLED='false',{}],
  [()=>{},{confirmBindingId:priorId}],[()=>{},{confirmExistingPassword:false}],[()=>{},{assignmentId:[assignmentId]}],
  [()=>{},{revision:3}],[f=>f.state.b.acknowledgedGeneration=2,{}],[f=>f.state.b.acknowledgedRevision=3,{}],
  [f=>f.state.b.issuedExpiresAt=now/1000,{}],[f=>f.state.b.lastCacheAckAt=new Date(now-1900000),{}],
  [f=>f.state.b.approvedAssignmentIds=Array.from({length:50},(_,i)=>i.toString(16).padStart(24,'0')),{}],
  [f=>f.state.b.approvedAssignmentIds.push(assignmentId),{}],[f=>f.state.source=false,{}],[f=>f.state.pending=true,{}],[f=>f.state.duplicate=true,{}],
  [f=>f.state.a.fupPolicyId=priorId,{}],[f=>f.state.a.fup={applied:'blocked'},{}]
 ]){
  const f=fixture();edit(f);await assert.rejects(extend({...confirm,...override},f.deps),e=>[400,404,409].includes(e.statusCode));assert.deepEqual(f.state.writes,[]);assert.deepEqual(f.state.commands,[]);assert.deepEqual(f.state.wakes,[]);
 }
});
test('unpaid, expired, inactive, manually suspended and incompatible profile refuse both review and extension',async()=>{
 for(const edit of [s=>s.entitlements=[],s=>s.customer.expiryDate=new Date(now),s=>s.customer.status='inactive',s=>s.plan.tenantId=priorId,s=>s.a.pppProfile='Unsafe\nprofile']){
  const f=fixture();edit(f.state);
  await assert.rejects(extensionPlan(args,f.deps),e=>e.statusCode===409);
  await assert.rejects(extend(confirm,f.deps),e=>e.statusCode===409);
  assert.deepEqual(f.state.writes,[]);assert.deepEqual(f.state.commands,[]);
 }
});
test('original shadow/session or unsafe/unowned recovery object denies conversion without database writes',async()=>{
 for(const edit of [s=>s.original=[{name:s.a.username}],s=>s.active=[{name:s.a.username}],s=>s.backup.disabled='no',s=>s.backup['.id']='*99',s=>s.backup['remote-address']='8.8.8.8',s=>s.backup.profile='Other']){
  const f=fixture();edit(f.state);await assert.rejects(extend(confirm,f.deps),e=>e.statusCode===409);assert.deepEqual(f.state.writes,[]);assert.deepEqual(f.state.wakes,[]);
 }
});
test('settlement lost during review or binding CAS/audit failure rolls back assignment and never wakes gateway',async()=>{
 for(const edit of [f=>{let reads=0;f.deps.entitlements=async()=>++reads===1?f.state.entitlements:[]},f=>f.state.failBinding=true,f=>f.state.failAudit=true]){
  const f=fixture();edit(f);await assert.rejects(extend(confirm,f.deps));
  assert.equal(f.state.a.authenticationMode,'local');assert.deepEqual(f.state.b.approvedAssignmentIds,[priorId]);assert.equal(f.state.b.desiredGeneration,3);assert.deepEqual(f.state.writes,[]);assert.deepEqual(f.state.wakes,[]);
 }
});
test('wake failure leaves the newly committed generation durable and does not pretend router confirmation',async()=>{
 const f=fixture();f.deps.notify=async()=>{throw Error('wake unreachable')};
 const result=await extend(confirm,f.deps);assert.equal(result.authorizationConfirmed,false);assert.equal(f.state.b.desiredGeneration,4);
});
test('actual platform router rejects tenant/non-super users and routes only the exact explicitly confirmed review to the service',async t=>{
 const express=require('express'),{once}=require('node:events');
 const service=require('../services/managedRadiusCohortService');
 const prev=process.env.MANAGED_RADIUS_SYNC_ENABLED;
 process.env.MANAGED_RADIUS_SYNC_ENABLED='true';
 t.after(()=>{if(prev===undefined)delete process.env.MANAGED_RADIUS_SYNC_ENABLED;else process.env.MANAGED_RADIUS_SYNC_ENABLED=prev});
 const f=fixture();original(f.state);const realPlan=service.extensionPlan,realExtend=service.extend;
 let calls=0;
 t.mock.method(service,'extensionPlan',async q=>{assert.deepEqual(q,args);return realPlan(q,f.deps)});
 t.mock.method(service,'extend',async q=>{calls++;assert.deepEqual(q,{...confirm,confirmLegacyCompatibility:undefined,legacyReviewProof:undefined});return realExtend(q,f.deps)});
 const app=express();
 app.use(express.json(),(req,res,next)=>{req.authRealm=req.get('X-Test-Realm');req.user={isSuper:req.get('X-Test-Super')==='yes',sub:adminId};next()});
 app.use('/platform',require('../routes/platformManagedRadius'));
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
 const url='http://127.0.0.1:'+server.address().port+'/platform/'+bindingId;
 const request=(path,method,realm='platform-admin',superFlag='yes')=>fetch(url+path,{method,headers:{'Content-Type':'application/json','X-Test-Realm':realm,'X-Test-Super':superFlag},...(method==='POST'?{body:JSON.stringify(confirm)}:{})});
 assert.equal((await request('/extend','POST','tenant-staff')).status,403);
 assert.equal((await request('/extend','POST','platform-admin','no')).status,403);
 const reviewPath='/extension-plan?'+new URLSearchParams({tenantId,assignmentId,radiusServerId});
 assert.equal((await request(reviewPath,'GET','tenant-staff')).status,403);
 const review=await request(reviewPath,'GET');assert.equal(review.status,200);assert.equal((await review.json()).assignmentId,assignmentId);
 assert.equal(calls,0);f.state.original=[];
 const result=await request('/extend','POST');assert.equal(result.status,200);assert.equal((await result.json()).authorizationConfirmed,false);assert.equal(calls,1);
});

test('reviewed subscription terms and any known encrypted existing password remain exact',async()=>{
 for(const edit of [f=>f.state.plan.rateLimit='10M/10M',f=>f.state.entitlements=[{expiryDate:new Date(now+2400000)}],f=>f.state.a.provisioningPassword='enc:v1:AnotherPass123']){
  const f=fixture();edit(f);await assert.rejects(extend(confirm,f.deps),e=>e.statusCode===409);assert.deepEqual(f.state.writes,[]);assert.deepEqual(f.state.commands,[]);
 }
 const f=fixture();f.state.a.provisioningPassword='enc:v1:'+confirm.password;
 await extend(confirm,f.deps);assert.equal(f.state.a.provisioningPassword,'enc:v1:'+confirm.password);
});

test('preflight rejects a mismatch between actual router profile rate and settled billing plan before cutover',async()=>{
 const f=fixture();f.state.profileRate='5M/5M';original(f.state);
 await assert.rejects(extensionPlan(args,f.deps),e=>e.statusCode===409);
 f.state.original=[];await assert.rejects(extend(confirm,f.deps),e=>e.statusCode===409);
 assert.deepEqual(f.state.writes,[]);
 assert.deepEqual(f.state.commands.map(v=>v[0]),['/ppp/secret/print','/ppp/profile/print','/ppp/profile/print']);
});

// Regression: a plan change updated the real owned router profile, but the linked
// assignment still held its original profile. Never change router or billing rate.
test('stale linked profile is reviewed live and reconciled only during the approved atomic extension',async()=>{
 const f=fixture(),s=f.state;s.liveProfile='Standard';s.plan.rateLimit=s.profileRate='10M/10M';original(s);
 const review=await extensionPlan(args,f.deps);assert.equal(review.storedProfile,'Basic');assert.equal(review.profile,'Standard');assert.equal(review.routerObjectId,'*14');assert.equal(review.rateLimit,'10M/10M');assert.equal(s.a.pppProfile,'Basic');assert.deepEqual(s.writes,[]);
 assert.ok(s.commands.every(([p,words])=>p.endsWith('/print')&&!words.some(x=>x.includes('password'))));
 s.original=[];s.backup.profile='Standard';s.backup.comment='billing-assignment:'+assignmentId;
 await extend({...confirm,confirmProfile:review.profile,confirmStoredProfile:review.storedProfile,confirmRouterObjectId:review.routerObjectId,confirmRateLimit:review.rateLimit},f.deps);
 assert.equal(s.a.pppProfile,'Standard');assert.equal(s.a.radiusMigration.originalProfile,'Standard');assert.equal(s.events[0].payload.previousProfile,'Basic');assert.equal(s.events[0].payload.verifiedProfile,'Standard');
 const compiled=compilePaidPolicy({fixtures:[{assignment:s.a,binding:s.b,customer:s.customer,plan:s.plan,entitlements:s.entitlements}],now,decrypt:f.deps.decrypt});assert.equal(compiled.accounts[0].rateLimit,'10M/10M');
});
test('review refuses a missing, duplicate, disabled or unowned live account and unmarked profile drift',async()=>{
 for(const edit of [s=>s.original=[],s=>s.original.push({...s.original[0]}),s=>s.original[0].disabled='yes',s=>s.original[0]['.id']='*99',s=>s.original[0].comment='billing-assignment:'+priorId,s=>{s.original[0].profile='Standard';s.original[0].comment='unmarked'}]){
  const f=fixture();original(f.state);edit(f.state);await assert.rejects(extensionPlan(args,f.deps),e=>e.statusCode===409);assert.deepEqual(f.state.writes,[]);assert.deepEqual(f.state.wakes,[]);
 }
});
test('changed stored profile, reviewed object or backup marker fails closed without mutation',async()=>{
 for(const [edit,over] of [[s=>s.a.pppProfile='Other',{}],[()=>{},{confirmRouterObjectId:'*99'}],[s=>{s.liveProfile='Standard';s.plan.rateLimit=s.profileRate='10M/10M';s.backup.profile='Standard';s.backup.comment='unmarked'},{confirmProfile:'Standard',confirmRateLimit:'10M/10M'}]]){
  const f=fixture();edit(f.state);await assert.rejects(extend({...confirm,...over},f.deps),e=>e.statusCode===409);assert.deepEqual(f.state.writes,[]);assert.deepEqual(f.state.wakes,[]);
 }
});

function legacyFixture(){
 const f=fixture();f.deps.env.MANAGED_RADIUS_LEGACY_PASSWORD_MIGRATION_ENABLED='true';f.deps.env.JWT_SECRET='synthetic-signing-secret-with-adequate-length';
 f.state.b.legacyCapabilityAt=new Date(now-1000);f.state.b.legacyCapabilityRevision=f.state.b.revision;f.state.b.legacyCapabilityGeneration=f.state.b.desiredGeneration;
 original(f.state);f.state.original[0]['caller-id']='';f.state.backup['caller-id']='';f.state.backup.comment='billing-assignment:'+assignmentId;
 f.state.active=[{name:f.state.a.username,service:'pppoe','caller-id':'AA:BB:CC:DD:EE:FF'}];return f;
}
test('explicit short legacy migration uses signed exact local CPE review, preserves backup and injects verified caller into paid policy',async()=>{
 const f=legacyFixture(),s=f.state;const review=await extensionPlan(args,f.deps);assert.equal(review.legacyReview.callerId,'AA:BB:CC:DD:EE:FF');assert.ok(review.legacyReview.proof);assert.deepEqual(s.writes,[]);assert.ok(!JSON.stringify(review).includes('ExistingPass123'));
 s.original=[];s.active=[];const input={...confirm,password:'Ab123',confirmLegacyCompatibility:true,legacyReviewProof:review.legacyReview.proof};
 await extend(input,f.deps);assert.equal(s.a.macAddress,'AA:BB:CC:DD:EE:FF');assert.equal(s.a.radiusMigration.originalCallerId,'');assert.equal(s.a.radiusMigration.legacyCredential.callerId,s.a.macAddress);assert.equal(s.a.radiusMigration.legacyCredential.bindingId,bindingId);assert.equal(s.a.provisioningPassword,'enc:v1:Ab123');assert.ok(!JSON.stringify(s.events).includes(input.password));
 const policy=compilePaidPolicy({fixtures:[{assignment:s.a,binding:s.b,customer:s.customer,plan:s.plan,entitlements:s.entitlements}],now,decrypt:f.deps.decrypt});assert.equal(policy.accounts[0].legacyCredential,true);assert.equal(policy.accounts[0].callerId,s.a.macAddress);
 const variants=[{...s.a,radiusMigration:{}},{...s.a,macAddress:'AA:BB:CC:DD:EE:EE'}];for(const assignment of variants)assert.deepEqual(compilePaidPolicy({fixtures:[{assignment,binding:s.b,customer:s.customer,plan:s.plan,entitlements:s.entitlements}],now,decrypt:f.deps.decrypt}).accounts,[]);
});
test('short credentials without opt-in, exact signed proof, current entitlement, marker, verified MAC or enabled gate fail closed',async()=>{
 for(const [edit,over] of [[f=>f.deps.env.MANAGED_RADIUS_LEGACY_PASSWORD_MIGRATION_ENABLED='false',{}],[()=>{},{confirmLegacyCompatibility:false}],[()=>{},{legacyReviewProof:'tampered.invalid'}],[()=>{},{confirmRouterObjectId:'*15'}],[f=>f.state.backup.comment='unowned',{}],[f=>f.state.backup['caller-id']='AA:BB:CC:DD:EE:EE',{}],[f=>f.state.entitlements=[],{}],[()=>{},{password:'a123'}]]){
  const f=legacyFixture();const review=await extensionPlan(args,f.deps);f.state.original=[];f.state.active=[];edit(f);await assert.rejects(extend({...confirm,password:'Ab123',confirmLegacyCompatibility:true,legacyReviewProof:review.legacyReview.proof,...over},f.deps),e=>[400,409].includes(e.statusCode));assert.deepEqual(f.state.writes,[]);assert.deepEqual(f.state.wakes,[]);
 }
 const g=legacyFixture();const r=await extensionPlan(args,g.deps);g.state.original=[];g.state.active=[];g.deps.now=()=>now+601000;g.state.b.issuedExpiresAt=now/1000+1200;await assert.rejects(extend({...confirm,password:'Ab123',confirmLegacyCompatibility:true,legacyReviewProof:r.legacyReview.proof},g.deps),e=>e.statusCode===409);assert.deepEqual(g.state.writes,[]);
});
test('legacy review is not issued for missing, duplicate, wrong caller or unowned active session',async()=>{
 for(const edit of [s=>s.active=[],s=>s.active.push({...s.active[0]}),s=>s.active[0]['caller-id']='not-a-mac',s=>s.active[0]['caller-id']='01:00:5E:00:00:01',s=>s.original[0]['caller-id']='AA:BB:CC:DD:EE:EE',s=>s.original[0].comment='unmarked']){const f=legacyFixture();edit(f.state);const review=await extensionPlan(args,f.deps);assert.equal(review.legacyReview,undefined);assert.deepEqual(f.state.writes,[]);}
});

test('legacy capability must be fresh and match exact acknowledged binding',async()=>{
 for(const edit of [b=>delete b.legacyCapabilityAt,b=>b.legacyCapabilityAt=new Date(now-1800001),b=>b.legacyCapabilityRevision++,b=>b.legacyCapabilityGeneration++]){
  const f=legacyFixture();edit(f.state.b);assert.equal((await extensionPlan(args,f.deps)).legacyReview,undefined);assert.deepEqual(f.state.writes,[]);
 }
 const f=legacyFixture(),r=await extensionPlan(args,f.deps);f.state.original=[];f.state.active=[];delete f.state.b.legacyCapabilityAt;
 await assert.rejects(extend({...confirm,password:'Ab123',confirmLegacyCompatibility:true,legacyReviewProof:r.legacyReview.proof},f.deps));assert.deepEqual(f.state.writes,[]);
});

test('legacy approval and paid eligibility share one transaction timestamp even while clock advances',async()=>{
 const f=legacyFixture(),s=f.state;
 const review=await extensionPlan(args,f.deps);
 s.original=[];s.active=[];
 // Every call advances one millisecond, reproducing the CI timing race
 // deterministically without sleeping or weakening proof/lease checks.
 let tick=now;f.deps.now=()=>++tick;
 await extend({...confirm,password:'Ab123',confirmLegacyCompatibility:true,legacyReviewProof:review.legacyReview.proof},f.deps);
 const approval=+s.a.radiusMigration.legacyCredential.approvedAt;
 assert.ok(approval>now);assert.equal(+s.a.radiusMigration.preparedAt,approval);
 assert.equal(+s.a.radiusMigration.legacyCredential.reviewDueAt,approval+30*86400000);
 assert.equal(s.a.authenticationMode,'radius');assert.deepEqual(s.wakes,[bindingId]);
 const policy=compilePaidPolicy({fixtures:[{assignment:s.a,binding:s.b,customer:s.customer,plan:s.plan,entitlements:s.entitlements}],now:approval,decrypt:f.deps.decrypt});
 assert.equal(policy.accounts[0].legacyCredential,true);
 assert.deepEqual(compilePaidPolicy({fixtures:[{assignment:s.a,binding:s.b,customer:s.customer,plan:s.plan,entitlements:s.entitlements}],now:approval-1,decrypt:f.deps.decrypt}).accounts,[]);
});

test('legacy payment expiring at the shared transaction timestamp cannot grant access',async()=>{
 const f=legacyFixture(),s=f.state;const expiry=now+2000;
 s.entitlements=[{expiryDate:new Date(expiry)}];s.customer.expiryDate=new Date(expiry);
 const review=await extensionPlan(args,f.deps);
 s.original=[];s.active=[];
 let tick=now,reads=0;f.deps.now=()=>++tick;
 f.deps.entitlements=async()=>{if(++reads===2)tick=expiry-2;return s.entitlements;};
 await assert.rejects(extend({...confirm,confirmValidUntil:expiry/1000,password:'Ab123',confirmLegacyCompatibility:true,legacyReviewProof:review.legacyReview.proof},f.deps),e=>e.statusCode===409);
 assert.equal(s.a.authenticationMode,'local');assert.deepEqual(s.writes,[]);assert.deepEqual(s.wakes,[]);
});

test('legacy proof expiring at the shared transaction timestamp cannot grant access',async()=>{
 const f=legacyFixture(),s=f.state;s.b.issuedExpiresAt=now/1000+1200;
 const review=await extensionPlan(args,f.deps);
 s.original=[];s.active=[];
 let tick=now,reads=0;f.deps.now=()=>++tick;
 f.deps.entitlements=async()=>{if(++reads===2)tick=+new Date(review.legacyReview.expiresAt)-2;return s.entitlements;};
 await assert.rejects(extend({...confirm,password:'Ab123',confirmLegacyCompatibility:true,legacyReviewProof:review.legacyReview.proof},f.deps),e=>e.statusCode===409);
 assert.equal(s.a.authenticationMode,'local');assert.deepEqual(s.writes,[]);assert.deepEqual(s.wakes,[]);
});
