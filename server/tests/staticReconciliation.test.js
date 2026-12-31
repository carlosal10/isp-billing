'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {once}=require('node:events');
const express=require('express');
const service=require('../services/staticReconciliationService');
const capability=require('../services/staticControlCapability');
const {createConnectionManager}=require('../utils/mikrotikConnectionManager');
const [tenant,other,routerId,routerB,assignmentId,assignmentB,customerId,customerB,planId,actorId,actorB]=['1','2','3','4','5','6','7','8','9','a','b'].map(c=>c.repeat(24));
const originalEnv={...process.env};
const input={tenantId:tenant,assignmentId,actorId,queueName:'EXISTING',segment:'bridge-lab',macAddress:'AA:BB:CC:DD:EE:02'};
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
function fixture(t,{paid=true}={}){
 const env={...process.env,JWT_SECRET:'synthetic-static-reconciliation-only-key',STATIC_RECONCILIATION_ENABLED:'true',WG_RELAY_ENABLED:'true',WG_RELAY_MODE:'static',JOBS_ENABLED:'false'};
 delete env.WG_LINKED_PPP_CONTROL_ROUTES_JSON;Object.assign(process.env,env);delete process.env.WG_LINKED_PPP_CONTROL_ROUTES_JSON;
 let now=1800000000000;
 const a={_id:assignmentId,tenantId:tenant,routerId,customerId,ipAddress:'10.254.251.2',accessType:'static',authenticationMode:'local',provisioningMode:'create',status:'provisioning',desiredState:paid?'present':'suspended',manualState:'present',billingState:paid?'allowed':'blocked',accessRevision:0,fup:{generation:0}};
 const b={...clone(a),_id:assignmentB,tenantId:other,routerId:routerB,customerId:customerB};
 const state={a,b,grants:[],works:[],ops:[],outbox:[],audit:[],writes:[],calls:[],queue:{'.id':'*14',name:'EXISTING',target:'10.254.251.2/32',comment:'legacy',disabled:'false',parent:'none','max-limit':'7000000/7000000'},otherQueues:[],
  interfaces:[{name:'bridge-lab',type:'bridge',running:'true',disabled:'false'}],ipv6:[],addresses:[{'.id':'*50',address:'10.254.251.1/30',interface:'bridge-lab',disabled:'false'}],
  arps:[{'.id':'*51',address:'10.254.251.2',interface:'bridge-lab','mac-address':input.macAddress,dynamic:'false'}],leases:[],pools:[],ppp:[],hotspot:[],lists:[],
  filters:[{'.id':'*90',chain:'forward',action:'accept',comment:'ordinary',disabled:'false'}],
  customer:{_id:customerId,tenantId:tenant,accountNumber:'EXISTING',status:paid?'active':'inactive',connectionType:'static',plan:planId,expiryDate:new Date(now+3600000),__v:0},entitlements:paid?[{expiryDate:new Date(now+3600000)}]:[],membership:true,duplicate:false,processing:false,failWrite:false};
 const cfg={id:routerId,host:'10.8.0.2',port:8728,user:'fixture-api',password:'synthetic-password',tls:false,connectionMode:'wireguard'};
 const cfgB={...cfg,id:routerB,host:'10.8.0.3'};
 const route={tenantId:tenant,routerId,tunnelHost:cfg.host,relayHost:'10.42.42.42',relayPort:18728},routeB={...route,tenantId:other,routerId:routerB,tunnelHost:cfgB.host,relayPort:18729};
 const load=async(t,s)=>t===tenant&&s.id===routerId?cfg:t===other&&s.id===routerB?cfgB:null;
 const select=async(t,c)=>t===tenant&&c.id===routerId?route:t===other&&c.id===routerB?routeB:null;
 let seq=100;
 class Fake extends EventEmitter{
  constructor(options){super();this.other=options.host==='fixture-b';}
  async connect(){}async close(){}
  async write(path,words){
   state.calls.push([path,words]);if(state.onRead&&path.endsWith('/print'))await state.onRead(path,words);
   const table={'/queue/simple/print':[state.queue,...state.otherQueues],'/interface/print':state.interfaces,'/ipv6/address/print':state.ipv6,'/ip/address/print':state.addresses,'/ip/arp/print':state.arps,'/ip/dhcp-server/lease/print':state.leases,'/ip/pool/print':state.pools,'/ppp/active/print':state.ppp,'/ip/hotspot/active/print':state.hotspot,'/ip/firewall/address-list/print':state.lists,'/ip/firewall/filter/print':state.filters};
   if(path.endsWith('/print')){if(!(path in table))throw Error('unexpected read');return clone(table[path]);}
   assert.equal(this.other,false);state.writes.push([path,...words]);
   if(path==='/queue/simple/set'){assert.equal(words[0],'=.id=*14');state.queue.comment=words[1].slice('=comment='.length);}
   else if(path==='/ip/firewall/filter/add'){const row={'.id':'*'+(++seq).toString(16)};let before;for(const word of words){const [,k,v]=/^=([^=]+)=(.*)$/.exec(word);if(k==='place-before')before=v;else row[k]=v;}const pos=state.filters.findIndex(r=>r['.id']===before);state.filters.splice(pos<0?state.filters.length:pos,0,row);}
   else if(path==='/ip/firewall/filter/remove')state.filters=state.filters.filter(r=>'=.id='+r['.id']!==words[0]);
   else throw Error('unexpected write '+path);
   if(state.failWrite)throw Error('uncertain synthetic send');return [];
  }
 }
 const manager=createConnectionManager({clientFactory:o=>new Fake(o),relaySelector:select,relayFactory:r=>({ready:Promise.resolve({host:r.tenantId===tenant?'fixture-a':'fixture-b',port:1234}),close(){}})});
 manager.setConfigLoader(load);t.after(async()=>{await manager.shutdown();for(const k of Object.keys(process.env))if(!(k in originalEnv))delete process.env[k];Object.assign(process.env,originalEnv);});
 const A=table([a,b]),C=table([state.customer]);
 const deps={env,now:()=>now,Assignment:{...A,exists:async()=>state.duplicate},Customer:C,Plan:table([{_id:planId,tenantId:tenant,rateLimit:'7M/7M'}]),Membership:{exists:async q=>state.membership&&q.tenant===tenant&&q.user===actorId},
 Operation:{...table(state.ops),exists:async q=>state.processing||state.ops.some(r=>matches(r,q))},Outbox:table(state.outbox),IpAssignment:{exists:async()=>false},Grant:table(state.grants),Work:table(state.works),
 loadConfig:load,selectRelay:select,send:manager.sendCommand,entitlements:async()=>clone(state.entitlements),transaction:async fn=>fn(),audit:async v=>state.audit.push(clone(v)),invalidate:manager.invalidate};
 return {state,deps,manager,cfg,route,advance(ms){now+=ms;}};
}
async function prepared(t,opts){
 const f=fixture(t,opts);await service.approveGrant(grantInput,f.deps);const r=await service.review(input,f.deps);return {...f,r,execute:()=>service.execute({...input,reviewId:r.reviewId,confirmIp:f.state.a.ipAddress},f.deps)};
}
test('exact paid existing /32 and plan-rate queue is adopted without renaming, rate change, or unrelated router writes; exact queue receipts confirmed',async t=>{
 const f=fixture(t),s=f.state;
 await assert.rejects(service.review(input,f.deps),/approval missing/);await service.approveGrant(grantInput,f.deps);
 const op={_id:'d'.repeat(24),tenantId:tenant,customerId,routerId,assignmentId,operationType:'assignment.provision',status:'pending',desiredState:{status:'present'},attempts:0,updatedAt:new Date(1799999999000)};
 const access={_id:'e'.repeat(24),tenantId:tenant,customerId,generation:3,status:'pending',attempts:0,updatedAt:new Date(1799999999000)};
 s.ops.push(op,{...clone(op),tenantId:other,assignmentId:assignmentB,customerId:customerB,routerId:routerB,_id:'f'.repeat(24)});s.outbox.push(access);
 const r=await service.review(input,f.deps);assert.equal(r.networkWorkWillConfirm,true);assert.equal(r.accessWorkWillConfirm,true);assert.equal(s.writes.length,0);
 const result=await service.execute({...input,reviewId:r.reviewId,confirmIp:s.a.ipAddress},f.deps);
 assert.equal(result.status,'confirmed');assert.equal(result.networkWorkCompleted,true);assert.equal(result.accessWorkCompleted,true);assert.equal(s.a.observedState,'present');assert.equal(s.a.staticIdentity.queueId,'*14');
 assert.deepEqual(s.writes,[['/queue/simple/set','=.id=*14','=comment=sb-static-assignment:'+assignmentId]]);
 assert.equal(op.status,'complete');assert.equal(access.status,'complete');assert.equal(s.ops[1].status,'pending');assert.equal(s.b.observedState,undefined);assert.equal(s.queue['max-limit'],'7000000/7000000');
 await assert.rejects(service.execute({...input,reviewId:r.reviewId,confirmIp:s.a.ipAddress},f.deps));
});
test('unpaid exact static service adds only two scoped leading drops; later verified full payment removes only those rules',async t=>{
 const f=await prepared(t,{paid:false}),s=f.state;
 assert.equal(f.r.desiredState,'suspended');await f.execute();
 assert.equal(s.a.observedState,'suspended');assert.equal(s.filters.length,3);assert.equal(s.filters[2]['.id'],'*90');
 assert.ok(s.filters.slice(0,2).every(r=>r.action==='drop'&&r.chain==='forward'&&(r['src-address']===s.a.ipAddress+'/32'&&r['in-interface']==='bridge-lab'||r['dst-address']===s.a.ipAddress+'/32'&&r['out-interface']==='bridge-lab')));
 s.customer.status='active';s.entitlements=[{expiryDate:new Date(1800003600000)}];s.a.billingState='allowed';s.a.desiredState='present';
 const r=await service.review(input,f.deps);assert.equal(r.desiredState,'present');await service.execute({...input,reviewId:r.reviewId,confirmIp:s.a.ipAddress},f.deps);
 assert.equal(s.a.observedState,'present');assert.deepEqual(s.filters.map(r=>r['.id']),['*90']);assert.equal(s.queue.disabled,'false');assert.equal(s.writes.filter(w=>w[0]==='/ip/firewall/filter/remove').length,2);
});
test('stale or conflicting topology, foreign identity, paid-rate mismatch, fasttrack or legacy allow/block never mutate',async t=>{
 for(const edit of [
  s=>s.queue['max-limit']='1M/1M',s=>s.queue.target='10.254.251.0/30',s=>s.queue.comment='sb-static-assignment:'+'f'.repeat(24),s=>s.queue.disabled='true',
  s=>s.otherQueues.push({name:'other',target:'10.254.251.0/30'}),s=>s.arps[0].dynamic='true',s=>s.arps[0]['mac-address']='AA:BB:CC:DD:EE:03',
  s=>s.ipv6.push({interface:'bridge-lab',address:'2001:db8::1/64',disabled:'false'}),s=>s.leases.push({address:s.a.ipAddress}),s=>s.pools.push({ranges:'10.254.251.2-10.254.251.3'}),s=>s.ppp.push({address:s.a.ipAddress}),s=>s.hotspot.push({address:s.a.ipAddress}),
  s=>s.lists.push({list:'STATIC_ALLOW',address:s.a.ipAddress}),s=>s.filters.unshift({'.id':'*99',chain:'forward',action:'fasttrack-connection',disabled:'false'}),
  s=>s.filters.push({'.id':'*99',chain:'forward',action:'drop',comment:'sb-static-access:'+assignmentId+':src','src-address':s.a.ipAddress+'/32','in-interface':'bridge-lab',disabled:'false',protocol:'tcp'}),
  s=>s.a.status='released',s=>s.duplicate=true,s=>s.a.fupPolicyId='f'.repeat(24),s=>s.customer.accountNumber='different'
 ]){
  const f=fixture(t);await service.approveGrant(grantInput,f.deps);edit(f.state);await assert.rejects(service.review(input,f.deps));assert.deepEqual(f.state.writes,[]);
 }
});
test('payment, route, grant or device changes at execution and mid-send refuse mutation; uncertain write consumed',async t=>{
 for(const edit of [f=>f.state.entitlements=[],f=>f.state.grants[0].revokedAt=new Date(),f=>f.cfg.password='rotated',f=>f.state.arps[0]['mac-address']='AA:BB:CC:DD:EE:03',f=>f.state.a.accessRevision++,f=>f.advance(300001)]){
  const f=await prepared(t);edit(f);await assert.rejects(f.execute());assert.deepEqual(f.state.writes,[]);
 }
 const f=await prepared(t);let reads=0;f.state.onRead=async()=>{if(++reads===23)f.state.grants[0].revokedAt=new Date();};await assert.rejects(f.execute());assert.deepEqual(f.state.writes,[]);
 const u=await prepared(t);u.state.failWrite=true;await assert.rejects(u.execute(),/unconfirmed/);assert.equal(u.state.works[0].status,'unconfirmed');assert.equal(u.state.a.observedState,'unknown');await assert.rejects(u.execute());assert.equal(u.state.writes.length,1);
});
test('independent grant rejects forged tokens, PPPoE and broad firewall/queue paths, direct or managed without separate gate',async t=>{
 const f=fixture(t),args={tenantId:tenant,serverId:routerId};
 await assert.rejects(f.manager.sendCommand('/queue/simple/set',['=.id=*14','=comment=sb-static-assignment:'+assignmentId],args),/WG_RELAY_READ_ONLY/);
 await assert.rejects(f.manager.sendCommand('/queue/simple/set',['=.id=*14','=comment=sb-static-assignment:'+assignmentId],{...args,staticControlCapability:{}}),/WG_RELAY_READ_ONLY/);
 const token=capability.issue({cfg:f.cfg,route:f.route,path:'/queue/simple/set',words:['=.id=*14','=comment=sb-static-assignment:'+assignmentId],guard:async()=>{},verifyRouter:async()=>{}},f.deps.env);
 await assert.rejects(f.manager.sendCommand('/ppp/secret/set',['=.id=*14','=disabled=no'],{...args,staticControlCapability:token}),/WG_RELAY_READ_ONLY/);
 await assert.rejects(f.manager.sendCommand('/queue/simple/set',['=.id=*14','=comment=sb-static-assignment:'+assignmentId],{tenantId:other,serverId:routerB,staticControlCapability:token}),/WG_RELAY_READ_ONLY/);
 assert.throws(()=>capability.issue({cfg:f.cfg,route:{...f.route,managed:true},path:'/queue/simple/set',words:['=.id=*14','=comment=sb-static-assignment:'+assignmentId]},f.deps.env));
 assert.deepEqual(f.state.writes,[]);
});
test('actual Express routes reject operator bulk legacy/direct bypass, platform realm and tenant scope; exact review through user endpoint',async t=>{
 const platform=require('../routes/platformStaticControl'),network=require('../routes/networkAssignments'),legacy=require('../routes/staticControl');
 const app=express();app.use(express.json());
 app.use((req,res,next)=>{req.tenantId=tenant;req.user={sub:actorId,isSuper:req.headers['x-super']==='yes'};req.authRealm=req.headers['x-realm'];req.membership={role:req.headers['x-role']};next();});
 app.use('/platform-api/static-control',platform);app.use('/api/static',legacy);app.use('/api/network/assignments',network);
 const f=fixture(t),orig={...service};for(const k of ['inspectGrant','approveGrant','revokeGrant','review','execute','latest'])service[k]=args=>orig[k](args,f.deps);t.after(()=>Object.assign(service,orig));
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());
 const url='http://127.0.0.1:'+server.address().port;
 async function post(path,body,headers){const r=await fetch(url+path,{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json',...headers}});return {status:r.status,data:await r.json()};}
 const p='/platform-api/static-control/approve',q='/api/network/assignments/'+assignmentId+'/static-reconciliation';
 assert.equal((await post('/api/static/adopt',{ip:'10.1.1.2'},{'x-role':'operator'})).status,403);
 assert.equal((await post('/api/static/adopt',{ip:'10.1.1.2'},{'x-role':'owner'})).status,409);
 assert.equal((await post(p,grantInput,{'x-realm':'tenant-staff','x-super':'yes'})).status,403);
 assert.equal((await post(p,grantInput,{'x-realm':'platform-admin','x-super':'yes'})).status,201);
 assert.equal((await post(q+'/review',input,{'x-role':'operator'})).status,403);
 const review=await post(q+'/review',{...input,tenantId:other,actorId:actorB},{'x-role':'owner'});assert.equal(review.status,201);
 const done=await post(q+'/execute',{...input,reviewId:review.data.reviewId,confirmIp:f.state.a.ipAddress,tenantId:other},{'x-role':'owner'});assert.equal(done.status,200);assert.equal(done.data.status,'confirmed');
});
