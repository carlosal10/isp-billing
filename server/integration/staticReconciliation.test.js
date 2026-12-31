'use strict';
const {before,after,test}=require('node:test'),assert=require('node:assert/strict');
const {configureTestEnvironment,createTestDatabase}=require('../testing/environment');
configureTestEnvironment();
const mongoose=require('mongoose'),{EventEmitter,once}=require('node:events'),express=require('express');
const A=require('../models/NetworkAssignment'),O=require('../models/NetworkOperation'),C=require('../models/customers'),Payment=require('../models/Payment'),Router=require('../models/MikrotikConnection'),G=require('../models/StaticControlGrant'),W=require('../models/StaticReconciliation'),X=require('../models/AccessOutbox');
const service=require('../services/staticReconciliationService'),finance=require('../services/billingFinanceService');
const {createConnectionManager}=require('../utils/mikrotikConnectionManager');
const {loadRouterConfig}=require('../services/routerConfigurationService');
let db,seed;
before(async()=>{db=await createTestDatabase();await mongoose.connect(process.env.MONGO_URI);seed=await require('../testing/seed').seedTestData();for(const model of Object.values(mongoose.models))await model.init();},{timeout:180000});
after(async()=>{await mongoose.disconnect();if(db)await db.stop();});
test('actual static assignment HTTP reservation, real ledger and exact reviewed queue acknowledgement with isolated router fixture',async t=>{
 const previous={...process.env};Object.assign(process.env,{STATIC_RECONCILIATION_ENABLED:'true',WG_RELAY_ENABLED:'true',WG_RELAY_MODE:'static',JOBS_ENABLED:'false'});delete process.env.WG_LINKED_PPP_CONTROL_ROUTES_JSON;
 t.after(()=>{for(const k of Object.keys(process.env))if(!(k in previous))delete process.env[k];Object.assign(process.env,previous);});
 const tenantId=String(seed.tenants[0]._id),actorId=String(seed.users.owner._id),other=String(seed.tenants[1]._id),ip='10.254.251.2';
 const customer=await C.create({tenantId,plan:seed.plans[0]._id,accountNumber:'STATIC-SYNTHETIC',connectionType:'static',networkWorkflowVersion:2});
 const inv=await finance.issueInvoiceForPlan({tenantId,customerId:customer._id,planId:customer.plan});
 const payment=await Payment.create({tenantId,customer:customer._id,plan:customer.plan,invoice:inv._id,accountNumber:customer.accountNumber,amount:2500,method:'manual',status:'Success',validatedAt:new Date()});
 await finance.syncPaymentFinancials({paymentId:payment._id});
 const router=await Router.create({tenant:tenantId,name:'Static isolated router',host:'10.8.0.2',port:8728,username:'fixture',password:'SyntheticRouterOnly',connectionMode:'wireguard'});
 const routerId=String(router._id),routerOther=await Router.create({tenant:other,name:'Other isolated router',host:'10.8.0.3',port:8728,username:'fixture',password:'SyntheticRouterOnly',connectionMode:'wireguard'});
 const otherAssignment=await A.create({tenantId:other,routerId:routerOther._id,customerId:seed.customers[1]._id,accessType:'static',authenticationMode:'local',provisioningMode:'link',ipAddress:ip,manualState:'present',billingState:'blocked',desiredState:'suspended',status:'provisioning'});
 const app=express();app.use(express.json());app.use((req,res,next)=>{req.tenantId=tenantId;req.user={sub:actorId};req.membership={role:'owner'};next();});
 app.use('/api/network/assignments',require('../routes/networkAssignments'));
 const http=app.listen(0,'127.0.0.1');await once(http,'listening');t.after(()=>new Promise(resolve=>http.close(resolve)));
 const response=await fetch('http://127.0.0.1:'+http.address().port+'/api/network/assignments',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({customerId:String(customer._id),routerId,accessType:'static',ipAddress:ip})});
 const reserved=await response.json();assert.equal(response.status,201,JSON.stringify(reserved));assert.equal(reserved.assignment.observedState,'unknown');assert.equal(reserved.assignment.desiredState,'present');
 const assignmentId=reserved.assignment._id,old=await O.findById(reserved.operation._id).lean();assert.deepEqual(old.desiredState,{status:'present'});
 const access=await X.findOne({tenantId,customerId:customer._id}).lean();assert.equal(access.status,'pending');
 const queue={'.id':'*14',name:customer.accountNumber,target:ip+'/32','max-limit':seed.plans[0].rateLimit,disabled:'false',parent:'none',comment:'legacy'};
 const mac='AA:BB:CC:DD:EE:02',segment='bridge-lab',writes=[];
 const route={tenantId,routerId,tunnelHost:router.host,relayHost:'10.42.42.42',relayPort:18728},select=async(t,c)=>t===tenantId&&c.id===routerId?route:null;
 class Fake extends EventEmitter{
  async connect(){}async close(){}async write(path,words){
   const inventory={'/queue/simple/print':[queue],'/interface/print':[{name:segment,running:'true',disabled:'false'}],'/ip/address/print':[{'.id':'*50',address:'10.254.251.1/30',interface:segment,disabled:'false'}],
    '/ip/arp/print':[{'.id':'*51',address:ip,'mac-address':mac,interface:segment,dynamic:'false'}],'/ip/dhcp-server/lease/print':[],'/ip/pool/print':[],'/ppp/active/print':[],'/ip/hotspot/active/print':[], '/ipv6/address/print':[],'/ip/firewall/address-list/print':[],'/ip/firewall/filter/print':[]};
   if(path in inventory)return structuredClone(inventory[path]);
   if(path==='/queue/simple/set'){writes.push(words);assert.equal(words[0],'=.id=*14');queue.comment=words[1].slice('=comment='.length);return [];}
   throw Error('Unexpected router mutation');
  }
 }
 const manager=createConnectionManager({relaySelector:select,relayFactory:()=>({ready:Promise.resolve({host:'fixture',port:1234}),close(){}}),clientFactory:()=>new Fake()});
 manager.setConfigLoader(loadRouterConfig);t.after(()=>manager.shutdown());
 const deps={selectRelay:select,send:manager.sendCommand,invalidate:manager.invalidate},args={tenantId,assignmentId,actorId,queueName:queue.name,segment,macAddress:mac};
 await service.approveGrant({tenantId,routerId,actorId,confirmHost:router.host,confirmTransport:'legacy',confirmCapability:true},deps);
 const r=await service.review(args,deps);assert.ok(r.paidThrough);assert.ok(r.networkWorkWillConfirm);assert.ok(r.accessWorkWillConfirm);assert.equal(r.desiredState,'present');
 const outcomes=await Promise.allSettled([1,2].map(()=>service.execute({...args,reviewId:r.reviewId,confirmIp:ip},deps)));
 assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);assert.equal(outcomes.filter(x=>x.status==='rejected').length,1);
 assert.equal(writes.length,1);assert.equal((await A.findById(assignmentId)).staticIdentity.queueId,'*14');assert.equal((await A.findById(assignmentId)).observedState,'present');
 assert.equal((await O.findById(old._id)).status,'complete');assert.equal((await X.findById(access._id)).status,'complete');assert.equal((await W.findById(r.reviewId)).status,'confirmed');
 assert.equal((await A.findById(otherAssignment._id)).observedState,'unknown');
 assert.ok((await G.collection.indexes()).some(i=>i.unique&&i.key.tenantId===1&&i.key.routerId===1));
 const r2=await service.review(args,deps);await service.revokeGrant({tenantId,routerId,actorId},deps);
 await assert.rejects(service.execute({...args,reviewId:r2.reviewId,confirmIp:ip},deps));assert.equal(writes.length,1);
});
