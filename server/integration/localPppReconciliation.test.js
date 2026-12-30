'use strict';
const {before,after,test}=require('node:test'),assert=require('node:assert/strict');
const {configureTestEnvironment,createTestDatabase}=require('../testing/environment');
configureTestEnvironment();
const mongoose=require('mongoose'),{EventEmitter,once}=require('node:events'),express=require('express');
const A=require('../models/NetworkAssignment'),O=require('../models/NetworkOperation'),C=require('../models/customers'),Payment=require('../models/Payment'),Router=require('../models/MikrotikConnection');
const G=require('../models/LocalPppControlGrant'),W=require('../models/LocalPppReconciliation'),X=require('../models/AccessOutbox');
const service=require('../services/localPppReconciliationService'),finance=require('../services/billingFinanceService');
const {createConnectionManager}=require('../utils/mikrotikConnectionManager');
const {loadRouterConfig}=require('../services/routerConfigurationService');
let db,seed;
before(async()=>{db=await createTestDatabase();await mongoose.connect(process.env.MONGO_URI);seed=await require('../testing/seed').seedTestData();for(const model of Object.values(mongoose.models))await model.init();},{timeout:180000});
after(async()=>{await mongoose.disconnect();if(db)await db.stop();});
test('replica-set indexed grant, real payment ledger, one-use reviews and assignment leases isolate two tenants',async t=>{
 const previous={...process.env};Object.assign(process.env,{LOCAL_PPPOE_RECONCILIATION_ENABLED:'true',WG_RELAY_ENABLED:'true',WG_RELAY_MODE:'static',JOBS_ENABLED:'false'});delete process.env.WG_LINKED_PPP_CONTROL_ROUTES_JSON;
 t.after(()=>{for(const k of Object.keys(process.env))if(!(k in previous))delete process.env[k];Object.assign(process.env,previous);});
 const tenantId=String(seed.tenants[0]._id),actorId=String(seed.users.owner._id),other=String(seed.tenants[1]._id);
 const customer=await C.create({tenantId,plan:seed.plans[0]._id,accountNumber:'LOCAL-SYNTHETIC',connectionType:'pppoe',networkWorkflowVersion:2});
 const inv=await finance.issueInvoiceForPlan({tenantId,customerId:customer._id,planId:customer.plan});
 const payment=await Payment.create({tenantId,customer:customer._id,plan:customer.plan,invoice:inv._id,accountNumber:customer.accountNumber,amount:2500,method:'manual',status:'Success',validatedAt:new Date()});
 await finance.syncPaymentFinancials({paymentId:payment._id});
 const router=await Router.create({tenant:tenantId,name:'Synthetic private router',host:'10.8.0.2',port:8728,username:'fixture',password:'SyntheticRouterOnly',connectionMode:'wireguard'});
 const routerId=String(router._id);
 const routerOther=await Router.create({tenant:other,name:'Other private router',host:'10.8.0.3',port:8728,username:'fixture',password:'SyntheticRouterOnly',connectionMode:'wireguard'});
 const otherAssignment=await A.create({tenantId:other,routerId:routerOther._id,customerId:seed.customers[1]._id,accessType:'pppoe',authenticationMode:'local',provisioningMode:'link',username:customer.accountNumber,pppProfile:'Basic',manualState:'present',billingState:'blocked',desiredState:'suspended',status:'provisioning',linkedAccount:{routerId:'*14',originalComment:'existing'}});
 const row={'.id':'*14',name:customer.accountNumber,service:'pppoe',profile:'Basic',comment:'existing',disabled:'no'},writes=[];
 const route={tenantId,routerId,tunnelHost:router.host,relayHost:'10.42.42.42',relayPort:18728};
 const select=async(t,c)=>t===tenantId&&c.id===routerId?route:null;
 class Fake extends EventEmitter{async connect(){}async close(){}async write(path,words){
  if(path==='/ppp/secret/print')return [{...row}];if(path==='/ppp/profile/print')return [{name:'Basic','rate-limit':seed.plans[0].rateLimit}];
  if(path==='/ppp/secret/set'){writes.push(words);assert.equal(words[0],'=.id=*14');row.comment=words[1].slice('=comment='.length);return [];}throw Error('Unexpected router operation');
 }}
 const manager=createConnectionManager({relaySelector:select,relayFactory:()=>({ready:Promise.resolve({host:'fixture',port:1234}),close(){}}),clientFactory:()=>new Fake()});
 manager.setConfigLoader(loadRouterConfig);t.after(()=>manager.shutdown());
 // Exercise the real existing-account link route and its queue producer,
 // with only the RouterOS transport replaced by the isolated fixture.
 const liveManager=require('../utils/mikrotikConnectionManager'),originalSend=liveManager.sendCommand;
 const app=express();app.use(express.json());
 app.use((req,res,next)=>{req.tenantId=tenantId;req.user={sub:actorId};req.membership={role:'owner'};next();});
 app.use('/api/network/assignments',require('../routes/networkAssignments'));
 const http=app.listen(0,'127.0.0.1');await once(http,'listening');
 let linked;
 try {
  liveManager.sendCommand=manager.sendCommand;
  const response=await fetch('http://127.0.0.1:'+http.address().port+'/api/network/assignments/link',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({customerId:String(customer._id),routerId,username:customer.accountNumber})});
  linked=await response.json();assert.equal(response.status,201,JSON.stringify(linked));assert.equal(linked.enforcementConfirmed,false);
 }finally{liveManager.sendCommand=originalSend;await new Promise(resolve=>http.close(resolve));}
 const a=await A.findById(linked.assignment._id).lean(),assignmentId=String(a._id);
 assert.equal(a.provisioningMode,'link');assert.equal(a.desiredState,'present');assert.equal(a.billingState,'allowed');assert.deepEqual(a.linkedAccount,{routerId:'*14',originalComment:'existing'});
 const old=await O.findById(linked.operation._id).lean();
 assert.equal(old.operationType,'assignment.provision');assert.deepEqual(old.desiredState,{status:'present'});
 assert.equal(old.status,'pending');assert.equal(old.leaseUntil,null);assert.equal(writes.length,0);
 const originalAccess=await X.findOne({tenantId,customerId:customer._id}).lean();assert.equal(originalAccess.status,'pending');assert.ok(originalAccess.generation>0);
 const deps={selectRelay:select,send:manager.sendCommand,invalidate:manager.invalidate};
 const args={tenantId,assignmentId,actorId};
 await service.approveGrant({tenantId,routerId,actorId,confirmHost:router.host,confirmTransport:'legacy',confirmCapability:true},deps);
 assert.equal(await G.countDocuments({tenantId,routerId}),1);
 const r=await service.review(args,deps);assert.equal(r.desiredState,'present');assert.ok(r.paidThrough);assert.equal(r.networkWorkWillConfirm,true);assert.equal(r.accessWorkWillConfirm,true);
 const result=await Promise.allSettled([1,2].map(()=>service.execute({...args,reviewId:r.reviewId,confirmUsername:customer.accountNumber},deps)));
 assert.equal(result.filter(x=>x.status==='fulfilled').length,1);assert.equal(result.filter(x=>x.status==='rejected').length,1);
 assert.equal(writes.length,1);assert.equal((await A.findById(a._id)).observedState,'present');
 assert.equal((await A.findById(otherAssignment._id)).observedState,'unknown');
 assert.equal((await O.findById(old._id)).status,'complete');assert.equal((await X.findOne({tenantId,customerId:customer._id})).status,'complete');assert.equal((await X.findOne({tenantId,customerId:customer._id})).generation,originalAccess.generation);assert.equal((await W.findById(r.reviewId)).status,'confirmed');
 const r2=await service.review(args,deps);await service.revokeGrant({tenantId,routerId,actorId},deps);
 await assert.rejects(service.execute({...args,reviewId:r2.reviewId,confirmUsername:customer.accountNumber},deps));assert.equal(writes.length,1);
 assert.equal(await W.countDocuments({tenantId:other}),0);
 assert.ok((await G.collection.indexes()).some(i=>i.unique&&i.key.tenantId===1&&i.key.routerId===1));
});
