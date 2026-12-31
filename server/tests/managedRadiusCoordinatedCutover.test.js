'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {execute,recover,status}=require('../services/managedRadiusCoordinatedCutover');
const {extensionPlan}=require('../services/managedRadiusCohortService');
const cap=require('../services/localPppControlCapability');
const [tenantId,bindingId,assignmentId,radiusServerId,routerId,customerId,planId,adminId,priorId]=['a','b','c','d','e','f','1','2','3'].map(x=>x.repeat(24));
const input={tenantId,bindingId,assignmentId,radiusServerId},start=1700000000000,mac='AA:BB:CC:DD:EE:FF',username='fixture-local',marker='billing-assignment:'+assignmentId,backup='sb-recovery-'+assignmentId;
const clone=x=>structuredClone(x);
const at=(x,k)=>k.split('.').reduce((a,v)=>a?.[v],x);
const set=(x,k,v)=>{const p=k.split('.'),l=p.pop();for(const z of p)x=x[z]||=( {} );x[l]=clone(v)};
const unset=(x,k)=>{const p=k.split('.'),l=p.pop(),v=p.reduce((a,z)=>a?.[z],x);if(v)delete v[l]};
const equals=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function match(x,q){
 if(!x)return false;
 return Object.entries(q).every(([k,v])=>{
  if(k==='$or')return v.some(o=>match(x,o));
  const a=at(x,k);
  if(v&&typeof v==='object'&&!Array.isArray(v)&&!(v instanceof Date)){
   return Object.entries(v).every(([op,b])=>op==='$ne'?!equals(a,b):op==='$in'?b.includes(a):op==='$nin'?!b.includes(a):op==='$eq'?equals(a,b):op==='$gt'?a>b:op==='$lte'?a<=b:false);
  }
  return v===null?a==null:equals(a,v);
 });
}
function update(x,u){
 for(const [k,v] of Object.entries(u.$set||{}))set(x,k,v);
 for(const k of Object.keys(u.$unset||{}))unset(x,k);
 for(const [k,v] of Object.entries(u.$inc||{}))set(x,k,(at(x,k)||0)+v);
 for(const [k,v] of Object.entries(u.$addToSet||{}))set(x,k,[...new Set([...(at(x,k)||[]),v])]);
}
const query=v=>({select:()=>query(v),lean:async()=>clone(v),then:(resolve,reject)=>Promise.resolve(clone(v)).then(resolve,reject)});
function fixture(){
 const env={MANAGED_RADIUS_SYNC_ENABLED:'true',MANAGED_RADIUS_MIGRATION_ENABLED:'true',MANAGED_RADIUS_COHORT_EXTENSION_ENABLED:'true',MANAGED_RADIUS_COORDINATED_CUTOVER_ENABLED:'true',MANAGED_RADIUS_LEGACY_PASSWORD_MIGRATION_ENABLED:'true',LOCAL_PPPOE_RECONCILIATION_ENABLED:'true',WG_RELAY_ENABLED:'true',WG_RELAY_MODE:'static',JOBS_ENABLED:'false',JWT_SECRET:'synthetic-coordinated-cutover-test-signing-key',WG_MANAGED_TUNNEL_HUB_IP:'10.8.0.1'};
 const cfg={id:routerId,host:'10.8.0.2',connectionMode:'wireguard',port:8728,tls:false,user:'fixture-api',password:'test-only'};
 const route={tenantId,routerId,tunnelHost:cfg.host,relayHost:'10.42.42.42',relayPort:18728};
 const a={_id:assignmentId,tenantId,routerId,customerId,username,accessType:'pppoe',authenticationMode:'local',pppProfile:'Standard',provisioningMode:'link',linkedAccount:{routerId:'*14'},status:'active',desiredState:'present',manualState:'present',billingState:'allowed',accessRevision:2,credentialVersion:0,appliedCredentialVersion:0};
 const b={_id:bindingId,tenantId,routerId,radiusServerId,sourceIp:cfg.host,approvedBy:adminId,approvedAssignmentIds:[priorId],enabled:true,revokedAt:null,retiring:false,revision:4,desiredGeneration:3,issuedGeneration:3,acknowledgedGeneration:3,acknowledgedRevision:4,lastCacheAckAt:new Date(start-10000),issuedExpiresAt:start/1000+3600,legacyCapabilityAt:new Date(start-10000),legacyCapabilityRevision:4,legacyCapabilityGeneration:3};
 const grant={tenantId,routerId,revokedAt:null,transport:'legacy',tunnelHost:cfg.host,generation:'approved-grant',fingerprint:cap.fingerprint(cfg,route,env)};
 const customer={_id:customerId,tenantId,status:'active',connectionType:'pppoe',plan:planId,expiryDate:new Date(start+3600000)};
 const row={'.id':'*14',name:username,disabled:'no',profile:'Standard',service:'pppoe',comment:marker,'caller-id':'','remote-address':'','local-address':''};
 const s={a,b,grant,customer,entitlements:[{expiryDate:new Date(start+3600000)}],row,active:[{'.id':'*88',name:username,service:'pppoe','caller-id':mac}],commands:[],audit:[],notify:[],now:start,failRemove:false,failBinding:false,ambiguousCommit:false,pending:false,refuseRestore:false};
 const model=k=>({findOne:q=>query(match(s[k],q)?s[k]:null),findOneAndUpdate:(q,u)=>{if(!match(s[k],q)||k==='b'&&s.failBinding)return query(null);update(s[k],u);return query(s[k])},updateOne:async(q,u)=>{if(!match(s[k],q))return {matchedCount:0};update(s[k],u);return {matchedCount:1}},exists:async q=>match(s[k],q)});
 const read=async(path,words)=>{
  assert.ok(!words.some(w=>w.includes('password')));
  if(path==='/ppp/profile/print')return [{name:'Standard','rate-limit':'10M/10M'}];
  if(path==='/ppp/secret/print')return words.includes('?name='+s.row.name)?[clone(s.row)]:[];
  if(path==='/ppp/active/print')return clone(s.active);
  throw Error('Unexpected router read: '+path);
 };
 const d={env,now:()=>s.now,Assignment:model('a'),Binding:model('b'),Customer:model('customer'),Grant:model('grant'),Plan:{findOne:()=>query({_id:planId,tenantId,rateLimit:'10M/10M'})},Router:{findOne:()=>query({host:cfg.host})},
 RadiusServer:{findOne:()=>query({host:'10.8.0.1',managedRouterId:routerId})},Operation:{exists:async()=>s.pending},sourceCheck:async()=>true,entitlements:async()=>s.entitlements,
 encrypt:v=>'enc:v1:'+v,decrypt:v=>v.slice(7),audit:async doc=>s.audit.push(doc),notify:async v=>s.notify.push(v),
 loadConfig:async()=>cfg,selectRelay:async()=>route,
 transaction:async work=>{const snapshot=clone({a:s.a,b:s.b,customer:s.customer,audit:s.audit});let result;try{result=await work();}catch(e){Object.assign(s,snapshot);throw e;}if(s.ambiguousCommit)throw Error('unknown commit acknowledgement');return result;},
 send:async(path,words,options)=>{
  assert.equal(options.tenantId,tenantId);assert.equal(options.serverId,routerId);
  if(path.endsWith('/print'))return read(path,words);
  assert.ok(cap.permitted(options.localPppCapability,cfg,route,path,words,env),'single-use exact router write capability required');
  await cap.beforeSend(options.localPppCapability,cfg,route,path,words,{write:read},env);
  assert.equal(cap.permitted(options.localPppCapability,cfg,route,path,words,env),false);
  s.commands.push([path,...words]);
  if(path==='/ppp/secret/set'){
   assert.equal(words[0],'=.id=*14');
   if(words[1]==='=name='+username&&s.refuseRestore)throw Error('restore network loss');
   s.row.name=words[1].slice(6);s.row.disabled=words[2].slice(10);
  }else if(path==='/ppp/active/remove'){
   assert.deepEqual(words,['=.id=*88']);
   if(s.failRemove)throw Error('router timeout');
   s.active=[];
  }else throw Error('Unexpected router mutation');
  return [];
 }
 };
 return {s,d,cfg,route};
}
async function review(f){
 const p=await extensionPlan({...input,adminId},f.d);
 return {...input,adminId,confirmBindingId:bindingId,confirmAssignmentId:assignmentId,confirmExistingPassword:true,password:'Ab123',confirmLegacyCompatibility:true,legacyReviewProof:p.legacyReview.proof,revision:p.revision,desiredGeneration:p.desiredGeneration,accessRevision:p.accessRevision,credentialVersion:p.credentialVersion,confirmUsername:p.username,confirmStoredProfile:p.storedProfile,confirmProfile:p.profile,confirmRouterObjectId:p.routerObjectId,confirmRateLimit:p.rateLimit,confirmValidUntil:p.validUntil,confirmPlanId:p.planId,confirmCutover:true,confirmCutoverUsername:p.username,cutoverReviewProof:p.coordinatedReview.proof};
}
test('coordinates one approved legacy account and commits only after exact recovery and original session removed',async()=>{
 const f=fixture(),r=await review(f);assert.deepEqual(f.s.commands,[]);
 const result=await execute(r,f.d);
 assert.equal(result.status,'committed');assert.equal(result.authorizationConfirmed,false);
 assert.deepEqual(f.s.commands,[['/ppp/secret/set','=.id=*14','=name='+backup,'=disabled=yes'],['/ppp/active/remove','=.id=*88']]);
 assert.equal(f.s.a.authenticationMode,'radius');assert.equal(f.s.a.radiusCutover.status,'committed');assert.equal(f.s.a.fup.leaseToken,undefined);
 assert.deepEqual(f.s.b.approvedAssignmentIds,[priorId,assignmentId]);assert.equal(f.s.b.desiredGeneration,4);assert.equal(f.s.b.acknowledgedGeneration,3);
 assert.equal(f.s.row.disabled,'yes');assert.equal(f.s.a.provisioningPassword,'enc:v1:Ab123');
 assert.ok(!JSON.stringify([result,f.s.audit,f.s.a.radiusCutover]).includes('Ab123'));
 assert.equal((await status(input,f.d)).approved,true);
});
test('gate, wrong typed name, expired review, changed CPE, unpaid entitlement and revoked grant reject before touching local account',async()=>{
 for(const edit of [
  (f,r)=>f.d.env.MANAGED_RADIUS_COORDINATED_CUTOVER_ENABLED='false',
  (f,r)=>r.confirmCutoverUsername='other',
  (f,r)=>f.s.now=start+500000,
  (f,r)=>f.s.active[0]['caller-id']='AA:BB:CC:DD:EE:00',
  (f,r)=>f.s.entitlements=[],
  (f,r)=>f.s.grant.revokedAt=new Date(start)
 ]){
  const f=fixture(),r=await review(f);edit(f,r);
  await assert.rejects(execute(r,f.d));assert.deepEqual(f.s.commands,[]);assert.equal(f.s.row.name,username);assert.equal(f.s.row.disabled,'no');
 }
});
test('failure before commit restores only the exact paid local account and does not widen binding',async()=>{
 const f=fixture(),r=await review(f);f.s.failRemove=true;
 const result=await execute(r,f.d);
 assert.equal(result.status,'restored');assert.equal(f.s.a.radiusCutover.status,'restored');assert.equal(f.s.row.name,username);assert.equal(f.s.row.disabled,'no');assert.equal(f.s.a.authenticationMode,'local');
 assert.deepEqual(f.s.b.approvedAssignmentIds,[priorId]);assert.deepEqual(f.s.notify,[]);
 assert.deepEqual(f.s.commands.at(-1),['/ppp/secret/set','=.id=*14','=name='+username,'=disabled=no']);
});
test('explicit refused database transaction compensates verified paid local configuration',async()=>{
 const f=fixture(),r=await review(f);f.s.failBinding=true;
 const result=await execute(r,f.d);
 assert.equal(result.status,'restored');assert.equal(f.s.a.authenticationMode,'local');assert.equal(f.s.row.name,username);assert.deepEqual(f.s.b.approvedAssignmentIds,[priorId]);
});
test('unknown commit acknowledgement never restores local or widens a second time',async()=>{
 const f=fixture(),r=await review(f);f.s.ambiguousCommit=true;
 await assert.rejects(execute(r,f.d),e=>e.statusCode===503);
 assert.equal(f.s.a.authenticationMode,'radius');assert.equal(f.s.a.radiusCutover.status,'committed');assert.equal(f.s.row.disabled,'yes');assert.equal(f.s.commands.length,2);
 const result=await status(input,f.d);assert.equal(result.approved,true);assert.equal(result.cutover.recoveryReviewAvailable,false);
 await assert.rejects(recover({...input,adminId,confirmUsername:username,confirmRecovery:true},f.d));assert.equal(f.s.commands.length,2);
});
test('uncertain failed restore can be explicitly recovered after exact state verification',async()=>{
 const f=fixture(),r=await review(f);f.s.failRemove=true;f.s.refuseRestore=true;
 await assert.rejects(execute(r,f.d),e=>e.statusCode===503);
 assert.equal(f.s.a.radiusCutover.status,'uncertain');assert.equal(f.s.row.name,backup);assert.equal((await status(input,f.d)).cutover.recoveryReviewAvailable,true);
 f.s.refuseRestore=false;
 const recovered=await recover({...input,adminId,confirmUsername:username,confirmRecovery:true},f.d);
 assert.equal(recovered.status,'restored');assert.equal(f.s.row.name,username);assert.equal(f.s.row.disabled,'no');assert.equal(f.s.a.authenticationMode,'local');
 await assert.rejects(recover({...input,adminId,confirmUsername:username,confirmRecovery:true},f.d));
});
test('recovery refuses changed billing, missing router grant or active cohort',async()=>{
 for(const edit of [f=>f.s.entitlements=[],f=>f.s.grant.revokedAt=new Date(start),f=>f.s.b.approvedAssignmentIds.push(assignmentId)]){
  const f=fixture(),r=await review(f);f.s.failRemove=true;f.s.refuseRestore=true;
  await assert.rejects(execute(r,f.d));f.s.refuseRestore=false;edit(f);const n=f.s.commands.length;
  await assert.rejects(recover({...input,adminId,confirmUsername:username,confirmRecovery:true},f.d));assert.equal(f.s.commands.length,n);assert.equal(f.s.row.disabled,'yes');
 }
});
test('coordinated token cannot grant extra writes, arbitrary rename, other router or password reset',()=>{
 const f=fixture(),options={cfg:f.cfg,route:f.route,assignmentId,username,backupName:backup,guard:async()=>{},verifyRouter:async()=>{}};
 for(const [path,words] of [
  ['/ppp/secret/set',['=.id=*14','=name=unapproved','=disabled=yes']],
  ['/ppp/secret/set',['=.id=*14','=password=test']],
  ['/ppp/secret/add',['=name='+username]],
  ['/ppp/secret/set',['=.id=*14','=name='+backup,'=disabled=yes','=password=test']]
 ]){
  const token=cap.issueCutover({...options,path,words},f.d.env);
  assert.equal(cap.permitted(token,f.cfg,f.route,path,words,f.d.env),false);
 }
 const p='/ppp/secret/set',w=['=.id=*14','=name='+backup,'=disabled=yes'];
 const token=cap.issueCutover({...options,path:p,words:w},f.d.env);
 assert.equal(cap.permitted(token,{...f.cfg,id:priorId},f.route,p,w,f.d.env),false);
 assert.equal(cap.permitted(token,f.cfg,f.route,p,w,{...f.d.env,MANAGED_RADIUS_COORDINATED_CUTOVER_ENABLED:'false'}),false);
});
test('signed coordinated approval binds platform actor and exact active RouterOS object, including strong password paths',async()=>{
 for(const edit of [
  (f,r)=>r.cutoverReviewProof='forged.invalid',
  (f,r)=>r.adminId=priorId,
  (f,r)=>f.s.active[0]['.id']='*99',
  (f,r)=>{r.password='LongerPassword123';r.confirmLegacyCompatibility=undefined;r.cutoverReviewProof=undefined;},
  (f,r)=>f.s.b.issuedExpiresAt=f.s.now/1000+100
 ]){
  const f=fixture(),r=await review(f);edit(f,r);
  await assert.rejects(execute(r,f.d));assert.equal(f.s.commands.length,0);assert.equal(f.s.row.disabled,'no');
 }
 const f=fixture(),r=await review(f);r.password='LongerPassword123';r.confirmLegacyCompatibility=undefined;
 const result=await execute(r,f.d);assert.equal(result.status,'committed');assert.equal(f.s.a.provisioningPassword,'enc:v1:LongerPassword123');assert.equal(f.s.a.radiusMigration.legacyCredential,undefined);
});
test('parallel requests cannot both obtain the durable assignment claim or write twice',async()=>{
 const f=fixture(),r=await review(f);
 const outcomes=await Promise.allSettled([execute(r,f.d),execute(r,f.d)]);
 assert.equal(outcomes.filter(v=>v.status==='fulfilled'&&v.value.status==='committed').length,1);
 assert.equal(f.s.commands.length,2);
 assert.equal(f.s.b.approvedAssignmentIds.filter(v=>v===assignmentId).length,1);
});
test('abandoned running cutover cannot be recovered until its lease expires; then recovery fences old token',async()=>{
 const f=fixture(),r=await review(f);f.s.failRemove=true;f.s.refuseRestore=true;
 await assert.rejects(execute(r,f.d));
 f.s.a.radiusCutover.status='running';f.s.a.fup={leaseToken:f.s.a.radiusCutover.token,leaseUntil:new Date(start+60000)};
 f.s.refuseRestore=false;const recovery={...input,adminId,confirmUsername:username,confirmRecovery:true};
 await assert.rejects(recover(recovery,f.d));const count=f.s.commands.length;
 assert.equal((await status(input,f.d)).cutover.recoveryReviewAvailable,false);
 f.s.now=start+61000;
 assert.equal((await status(input,f.d)).cutover.recoveryReviewAvailable,true);
 assert.equal((await recover(recovery,f.d)).status,'restored');assert.equal(f.s.commands.length,count+1);
 await assert.rejects(execute(r,f.d)); // previous approval cannot be replayed after recovery
});
