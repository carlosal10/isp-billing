'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {once}=require('node:events');
const express=require('express');
const service=require('../services/localPppReconciliationService');
const capability=require('../services/localPppControlCapability');
const {createConnectionManager}=require('../utils/mikrotikConnectionManager');
const [tenant,other,routerId,routerB,assignmentId,assignmentB,customerId,customerB,planId,actorId,actorB]=['1','2','3','4','5','6','7','8','9','a','b'].map(c=>c.repeat(24));
const originalEnv={...process.env};
const input={tenantId:tenant,assignmentId,actorId};
const grantInput={tenantId:tenant,routerId,actorId,confirmHost:'10.8.0.2',confirmTransport:'legacy',confirmCapability:true};
const get=(o,k)=>k.split('.').reduce((v,key)=>v?.[key],o);
function put(o,k,v){const keys=k.split('.'),last=keys.pop();for(const key of keys)o=o[key]??={};o[last]=v;}
function matches(o,q){
 return !!o&&Object.entries(q).every(([key,want])=>{
  if(key==='$or')return want.some(v=>matches(o,v));
  const v=get(o,key);
  if(want&&typeof want==='object'&&!(want instanceof Date)){
   return Object.entries(want).every(([op,x])=>op==='$ne'?v!==x:op==='$in'?x.includes(v):op==='$gt'?+v>+x:op==='$lte'?+v<=+x:op==='status'?v?.status===x:false);
  }
  return want===null?v==null:want instanceof Date?+v===+want:v===want;
 });
}
const clone=v=>structuredClone(v);
const query=v=>({select(){return this;},sort(){return this;},maxTimeMS(){return this;},limit(n){return query(Array.isArray(v)?v.slice(0,n):v);},lean:async()=>clone(v),then(resolve){return Promise.resolve(clone(v)).then(resolve);}});
function table(rows){
 return {find:q=>query(rows.filter(r=>matches(r,q))),findOne:q=>query(rows.find(r=>matches(r,q))||null),exists:async q=>rows.some(r=>matches(r,q)),
 create:async v=>{const r={_id:(100+rows.length).toString(16).padStart(24,'0'),...clone(v)};rows.push(r);return clone(r);},
 findOneAndUpdate(q,u){const row=rows.find(r=>matches(r,q));if(row)apply(row,u);return query(row||null);},
 async updateOne(q,u){const row=rows.find(r=>matches(r,q));if(row)apply(row,u);return {matchedCount:row?1:0};}};
}
function apply(row,u){
 for(const [key,v] of Object.entries(u.$set||{}))put(row,key,v);
 for(const [key,v] of Object.entries(u.$inc||{}))put(row,key,(get(row,key)||0)+v);
 for(const key of Object.keys(u.$unset||{}))put(row,key,undefined);
}
function fixture(t){
 const env={...process.env,JWT_SECRET:'synthetic-reconciliation-test-only-key',LOCAL_PPPOE_RECONCILIATION_ENABLED:'true',WG_RELAY_ENABLED:'true',WG_RELAY_MODE:'static',JOBS_ENABLED:'false'};
 delete env.WG_LINKED_PPP_CONTROL_ROUTES_JSON;
 Object.assign(process.env,env);delete process.env.WG_LINKED_PPP_CONTROL_ROUTES_JSON;
 let now=1800000000000;
 const a={_id:assignmentId,tenantId:tenant,routerId,customerId,username:'existing',pppProfile:'Basic',accessType:'pppoe',authenticationMode:'local',provisioningMode:'link',linkedAccount:{routerId:'*14',originalComment:'legacy'},status:'provisioning',desiredState:'suspended',manualState:'present',billingState:'blocked',accessRevision:0,credentialVersion:0,appliedCredentialVersion:0,fup:{generation:0}};
 const b={...clone(a),_id:assignmentB,tenantId:other,routerId:routerB,customerId:customerB};
 const state={a,b,grants:[],works:[],ops:[],outbox:[],audit:[],writes:[],calls:[],sessions:[{'.id':'*15',name:'existing',service:'pppoe'}],profileRate:'7M/7M',secret:{'.id':'*14',name:'existing',service:'pppoe',profile:'Basic',disabled:'no',comment:'legacy'},otherSecret:{'.id':'*14',name:'existing',service:'pppoe',profile:'Basic',disabled:'yes',comment:'legacy'},customer:{_id:customerId,tenantId:tenant,accountNumber:'existing',status:'active',connectionType:'pppoe',plan:planId,expiryDate:new Date(now+3600000),__v:0},entitlements:[{expiryDate:new Date(now+3600000)}],membership:true,duplicate:false,processing:false,failWrite:false};
 const cfg={id:routerId,host:'10.8.0.2',port:8728,user:'fixture-api',password:'synthetic-password',tls:false,connectionMode:'wireguard'};
 const cfgB={...cfg,id:routerB,host:'10.8.0.3'};
 const route={tenantId:tenant,routerId,tunnelHost:cfg.host,relayHost:'10.42.42.42',relayPort:18728};
 const routeB={...route,tenantId:other,routerId:routerB,tunnelHost:cfgB.host,relayPort:18729};
 const load=async (t,s)=>t===tenant&&s.id===routerId?cfg:t===other&&s.id===routerB?cfgB:null;
 const select=async (t,c)=>t===tenant&&c.id===routerId?route:t===other&&c.id===routerB?routeB:null;
 class Router extends EventEmitter{
  constructor(options){super();this.options=options;this.secret=options.host==='fixture-a'?state.secret:state.otherSecret;}
  async connect(){}
  async close(){}
  async write(path,words){
   state.calls.push([path,words]);if(state.onRead&&path.endsWith('/print'))await state.onRead(path,words);
   if(path==='/ppp/secret/print')return [clone(this.secret)];
   if(path==='/ppp/profile/print')return [{name:'Basic','rate-limit':state.profileRate}];
   if(path==='/ppp/active/print')return clone(state.sessions);
   if(path==='/ppp/secret/set'){
    assert.equal(words[0],'=.id=*14');state.writes.push([path,...words]);const [,field,value]=/=(\w+)=(.*)/.exec(words[1]);this.secret[field]=value;
    if(state.failWrite)throw Error('simulated timeout after write');
    return [];
   }
   if(path==='/ppp/active/remove'){state.writes.push([path,...words]);state.sessions=state.sessions.filter(s=>'=.id='+s['.id']!==words[0]);return [];}
   throw Error('unexpected '+path);
  }
 }
 const manager=createConnectionManager({clientFactory:o=>new Router(o),relaySelector:select,relayFactory:r=>({ready:Promise.resolve({host:r.tenantId===tenant?'fixture-a':'fixture-b',port:1234}),close(){}})});
 manager.setConfigLoader(load);
 t.after(async()=>{await manager.shutdown();for(const k of Object.keys(process.env))if(!(k in originalEnv))delete process.env[k];Object.assign(process.env,originalEnv);});
 const A=table([a,b]),C=table([state.customer]);
 const deps={env,now:()=>now,Assignment:{...A,exists:async()=>state.duplicate},Customer:C,Plan:table([{_id:planId,tenantId:tenant,rateLimit:'7M/7M'}]),Membership:{exists:async q=>state.membership&&q.tenant===tenant&&q.user===actorId},Operation:{...table(state.ops),exists:async q=>state.processing||state.ops.some(r=>matches(r,q))},Outbox:table(state.outbox),Grant:table(state.grants),Work:table(state.works),loadConfig:load,selectRelay:select,send:manager.sendCommand,entitlements:async()=>clone(state.entitlements),transaction:async fn=>fn(),audit:async v=>state.audit.push(clone(v)),invalidate:manager.invalidate};
 return {state,deps,manager,cfg,route,advance(ms){now+=ms;}};
}
async function prepared(t){
 const f=fixture(t);await service.approveGrant(grantInput,f.deps);const r=await service.review(input,f.deps);return {...f,r,execute:()=>service.execute({...input,reviewId:r.reviewId,confirmUsername:'existing'},f.deps)};
}
test('paid existing local account: no grant means refusal, then exact approval and marker only, no toggles or password changes',async t=>{
 const f=fixture(t),s=f.state;
 await assert.rejects(service.review(input,f.deps),/approval missing/);
 await service.approveGrant(grantInput,f.deps);
 const r=await service.review(input,f.deps);
 assert.equal(r.desiredState,'present');assert.equal(r.ownershipMarked,false);assert.deepEqual(s.writes,[]);
 const out=await service.execute({...input,reviewId:r.reviewId,confirmUsername:'existing'},f.deps);
 assert.equal(out.status,'confirmed');assert.equal(s.a.observedState,'present');assert.equal(s.a.billingState,'allowed');
 assert.deepEqual(s.writes,[['/ppp/secret/set','=.id=*14','=comment=billing-assignment:'+assignmentId]]);
 assert.equal(s.sessions.length,1);assert.equal(s.otherSecret.comment,'legacy');assert.equal(s.b.observedState,undefined);
 assert.ok(!JSON.stringify([r,out,s.audit,s.works]).includes(f.cfg.password));
 assert.equal(s.works[0].snapshot,undefined);assert.ok(s.works[0].snapshotDigest);
 await assert.rejects(service.execute({...input,reviewId:r.reviewId,confirmUsername:'existing'},f.deps),/already used/);
 const r2=await service.review(input,f.deps);await service.execute({...input,reviewId:r2.reviewId,confirmUsername:'existing'},f.deps);
 assert.equal(s.writes.length,1);
});
test('exact pending paid-present network work and access generation CAS acknowledge only matching records',async t=>{
 const f=fixture(t),s=f.state;s.a.desiredState='present';s.a.billingState='allowed';
 const op={_id:'d'.repeat(24),tenantId:tenant,customerId,routerId,assignmentId,operationType:'assignment.provision',status:'pending',desiredState:{status:'present'},attempts:0,updatedAt:new Date(1799999999000)};
 const access={_id:'e'.repeat(24),tenantId:tenant,customerId,generation:3,status:'pending',attempts:0,updatedAt:new Date(1799999999000)};
 s.ops.push(op,{...clone(op),_id:'f'.repeat(24),tenantId:other,assignmentId:assignmentB,customerId:customerB,routerId:routerB});s.outbox.push(access);
 await service.approveGrant(grantInput,f.deps);
 const r=await service.review(input,f.deps);assert.equal(r.networkWorkWillConfirm,true);assert.equal(r.accessWorkWillConfirm,true);
 const out=await service.execute({...input,reviewId:r.reviewId,confirmUsername:'existing'},f.deps);
 assert.equal(out.networkWorkCompleted,true);assert.equal(out.accessWorkCompleted,true);assert.equal(op.status,'complete');assert.equal(access.status,'complete');assert.equal(s.ops[1].status,'pending');
});
test('mismatched requested state and changed work generation remain unresolved',async t=>{
 for(const stale of [false,true]){
  const f=fixture(t),s=f.state;s.a.desiredState='present';s.a.billingState='allowed';
  const op={_id:'d'.repeat(24),tenantId:tenant,customerId,routerId,assignmentId,operationType:'assignment.provision',status:'pending',desiredState:{status:stale?'present':'suspended'},attempts:0,updatedAt:new Date(1799999999000)};
  const access={_id:'e'.repeat(24),tenantId:tenant,customerId,generation:3,status:'pending',attempts:0,updatedAt:new Date(1799999999000)};
  s.ops.push(op);s.outbox.push(access);await service.approveGrant(grantInput,f.deps);const r=await service.review(input,f.deps);
  if(stale){access.generation++;await assert.rejects(service.execute({...input,reviewId:r.reviewId,confirmUsername:'existing'},f.deps));assert.deepEqual(s.writes,[]);}
  else{const out=await service.execute({...input,reviewId:r.reviewId,confirmUsername:'existing'},f.deps);assert.equal(out.networkWorkCompleted,false);assert.equal(out.accessWorkCompleted,false);}
  assert.equal(op.status,'pending');assert.equal(access.status,'pending');
 }
});
test('unpaid review suspends only exact account and exact sessions; old queue never replayed',async t=>{
 const f=fixture(t),s=f.state;s.entitlements=[];await service.approveGrant(grantInput,f.deps);const r=await service.review(input,f.deps);
 assert.equal(r.desiredState,'suspended');assert.equal(r.paidThrough,null);
 await service.execute({...input,reviewId:r.reviewId,confirmUsername:'existing'},f.deps);
 assert.deepEqual(s.writes,[['/ppp/secret/set','=.id=*14','=comment=billing-assignment:'+assignmentId],['/ppp/secret/set','=.id=*14','=disabled=yes'],['/ppp/active/remove','=.id=*15']]);
 assert.equal(s.a.observedState,'suspended');assert.equal(s.sessions.length,0);
});
test('stale payment, profile, identity, grant, credential, expiry, membership, other tenant or revision cannot execute',async t=>{
 for(const edit of [
  f=>{f.state.entitlements=[];},f=>{f.state.profileRate='5M/5M';},f=>{f.state.secret['.id']='*99';},
  f=>{f.state.grants[0].revokedAt=new Date();},f=>{f.cfg.password='rotated';},f=>{f.advance(120001);},
  f=>{f.state.membership=false;},f=>{f.state.a.accessRevision++;},f=>{f.state.a.status='released';},
  f=>{f.state.duplicate=true;},f=>{f.state.customer.accountNumber='wrong-owner';}
 ]){
  const f=await prepared(t);edit(f);await assert.rejects(f.execute());assert.deepEqual(f.state.writes,[]);
 }
 const f=await prepared(t);
 await assert.rejects(service.execute({tenantId:other,assignmentId:assignmentB,actorId:actorB,reviewId:f.r.reviewId,confirmUsername:'existing'},f.deps));assert.deepEqual(f.state.writes,[]);
});
test('revocation or payment change at the serialized queue send guard prevents a router mutation',async t=>{
 for(const mode of ['revoke','payment']){
  const f=await prepared(t);
  // Two reads in execute preflight, two after claiming, then the same
  // exact-object read inside serialized manager verification.
  let reads=0;f.state.onRead=async()=>{if(++reads===5){if(mode==='revoke')f.state.grants[0].revokedAt=new Date();else f.state.entitlements=[];}};
  await assert.rejects(f.execute());assert.deepEqual(f.state.writes,[]);assert.notEqual(f.state.works[0].status,'confirmed');
 }
});
test('concurrent distinct reviews compete for one assignment lease and cannot duplicate the write',async t=>{
 const f=await prepared(t);
 const second=await service.review(input,f.deps);
 const done=await Promise.allSettled([f.execute(),service.execute({...input,reviewId:second.reviewId,confirmUsername:'existing'},f.deps)]);
 assert.equal(done.filter(x=>x.status==='fulfilled').length,1);assert.equal(f.state.writes.length,1);
});
test('failed post-send outcome is unknown, consumed and never retried',async t=>{
 const f=await prepared(t);f.state.failWrite=true;
 await assert.rejects(f.execute(),/outcome unconfirmed/);assert.equal(f.state.writes.length,1);assert.equal(f.state.a.observedState,'unknown');assert.equal(f.state.works[0].status,'unconfirmed');
 await assert.rejects(f.execute());assert.equal(f.state.writes.length,1);
});
test('transport cannot accept forged capability, unrelated path, another route, old static control or unapproved managed path',async t=>{
 const f=fixture(t);const args={tenantId:tenant,serverId:routerId};
 await assert.rejects(f.manager.sendCommand('/ppp/secret/set',['=.id=*14','=disabled=no'],args),/WG_RELAY_READ_ONLY/);
 await assert.rejects(f.manager.sendCommand('/ppp/secret/set',['=.id=*14','=disabled=no'],{...args,localPppCapability:{}}),/WG_RELAY_READ_ONLY/);
 const token=capability.issue({cfg:f.cfg,route:f.route,path:'/ppp/secret/set',words:['=.id=*14','=disabled=no'],guard:async()=>{},verifyRouter:async()=>{}},f.deps.env);
 await assert.rejects(f.manager.sendCommand('/ppp/secret/set',['=.id=*14','=password=other'],{...args,localPppCapability:token}),/WG_RELAY_READ_ONLY/);
 await assert.rejects(f.manager.sendCommand('/ppp/secret/set',['=.id=*14','=disabled=no'],{tenantId:other,serverId:routerB,localPppCapability:token}),/WG_RELAY_READ_ONLY/);
 assert.throws(()=>capability.issue({cfg:f.cfg,route:{...f.route,managed:true},path:'/ppp/secret/set',words:['=.id=*14','=disabled=no']},f.deps.env));
 assert.deepEqual(f.state.writes,[]);
});
test('real Express mounts enforce platform and tenant roles; only caller tenant/actor used',async t=>{
 const platform=require('../routes/platformLocalPppControl'),network=require('../routes/networkAssignments');
 const app=express();app.use(express.json());
 app.use((req,res,next)=>{req.tenantId=tenant;req.user={sub:actorId,isSuper:req.headers['x-super']==='yes'};req.authRealm=req.headers['x-realm'];req.membership={role:req.headers['x-role']};next();});
 app.use('/platform-api/local-ppp-control',platform);app.use('/api/network/assignments',network);
 const f=fixture(t);
 const orig={...service};for(const k of ['inspectGrant','approveGrant','revokeGrant','review','execute','latest'])service[k]=args=>orig[k](args,f.deps);
 t.after(()=>Object.assign(service,orig));
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());
 const url='http://127.0.0.1:'+server.address().port;
 async function post(path,body,headers){const r=await fetch(url+path,{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json',...headers}});return {status:r.status,data:await r.json()};}
 const p='/platform-api/local-ppp-control/approve',q='/api/network/assignments/'+assignmentId+'/local-reconciliation';
 assert.equal((await post(p,grantInput,{'x-realm':'tenant-staff','x-super':'yes'})).status,403);
 assert.equal((await post(p,grantInput,{'x-realm':'platform-admin'})).status,403);
 assert.equal((await post(p,grantInput,{'x-realm':'platform-admin','x-super':'yes'})).status,201);
 assert.equal((await post(q+'/review',{}, {'x-role':'operator'})).status,403);
 const review=await post(q+'/review',{tenantId:other,actorId:actorB},{'x-role':'owner'});assert.equal(review.status,201);
 const done=await post(q+'/execute',{reviewId:review.data.reviewId,confirmUsername:'existing',tenantId:other},{'x-role':'owner'});assert.equal(done.status,200);assert.equal(done.data.status,'confirmed');
});
