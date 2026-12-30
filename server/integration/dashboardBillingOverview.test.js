'use strict';
const {before,after,test}=require('node:test'),assert=require('node:assert/strict');
const {configureTestEnvironment,createTestDatabase}=require('../testing/environment');configureTestEnvironment();
const mongoose=require('mongoose'),Customer=require('../models/customers'),Payment=require('../models/Payment'),Plan=require('../models/plan');
const {dashboardBillingOverview}=require('../services/dashboardBillingOverview'),{dashboardSessionCustomers}=require('../services/dashboardSessionCustomers');
let replica;
before(async()=>{replica=await createTestDatabase();await mongoose.connect(process.env.MONGO_URI);await Promise.all([Customer.init(),Payment.init(),Plan.init()]);},{timeout:180000});
after(async()=>{await mongoose.disconnect();if(replica)await replica.stop();});
test('complete billing counts and receipts across historical payments, page bounds and tenant isolation',async()=>{
 const tenantId=new mongoose.Types.ObjectId(),other=new mongoose.Types.ObjectId(),plan=new mongoose.Types.ObjectId(),now=()=>Date.parse('2026-12-29T11:00:00Z'),day=86400000;
 const a=(accountNumber,expiryDate,attrs={})=>({tenantId,accountNumber,name:accountNumber,connectionType:'pppoe',expiryDate,...attrs});
 const rows=await Customer.insertMany([...Array.from({length:31},(_,i)=>a('due-'+i,new Date(now()+i*1000))),...Array.from({length:32},(_,i)=>a('expired-'+i,new Date(now()-day-i*1000),{status:'inactive'})),a('archived',new Date(now()-day),{status:'archived'}),a('anonymous',new Date(now()-day),{privacyProfile:{isAnonymized:true}}),a('no-expiry',null,{connectionType:'static',status:'inactive'}),a('later',new Date(now()+4*day)),a('other-scope',new Date(now()+1000),{tenantId:other})]);
 const first=rows.find(r=>r.accountNumber==='due-0'),target=rows.find(r=>r.accountNumber==='expired-31');
 const p=(attrs={})=>({tenantId,customer:first._id,plan,accountNumber:first.accountNumber,method:'manual',amount:1.25,status:'Validated',isFinanciallyApplied:true,financialAppliedAt:new Date(now()-10000),currency:'KES',...attrs});
 await Payment.insertMany([...Array.from({length:260},()=>p()),p({customer:target._id,accountNumber:target.accountNumber,financialAppliedAt:new Date(now()-30*day),expiryDate:new Date(now()+20*day)}),p({tenantId:other,amount:999}),p({isFinanciallyApplied:false,amount:999}),p({status:'Pending',amount:999}),p({status:'Reversed',amount:999}),p({status:'Refunded',amount:999}),p({status:'Chargeback',amount:999}),p({isDeleted:true,amount:999}),p({currency:'USD',amount:999}),p({financialAppliedAt:new Date(now()+10000),amount:999}),p({financialAppliedAt:null,amount:999})]);
 const r=await dashboardBillingOverview({tenantId},{now});assert.deepEqual(r.counts,{totalCustomers:67,dueCount:31,expiredCount:32,staticInactiveCount:1});assert.equal(r.dueSoon.rows.length,25);assert.equal(r.expired.rows.length,25);assert.equal(r.expired.rows[0].accountNumber,'expired-31');assert.equal(+r.expired.rows[0].lastPaymentAt,now()-30*day);assert.deepEqual(r.collections.days.at(-1),{date:'2026-12-29',amountMinor:32500});
 const next=await dashboardBillingOverview({tenantId,duePage:'2',expiredPage:'2'},{now});assert.deepEqual(next.counts,r.counts);assert.equal(next.dueSoon.rows.length,6);assert.equal(next.expired.rows.length,7);
 assert.equal((await dashboardBillingOverview({tenantId:other},{now})).counts.totalCustomers,1);
});
test('synthetic exact alias and bounded index preflight',async()=>{
 const tenantId=new mongoose.Types.ObjectId(),other=new mongoose.Types.ObjectId(),now=new Date('2026-12-29T12:00:00Z');
 const p=await Plan.create({tenantId,name:'Fixture',description:'fixture',price:10,duration:'30 days',speed:1,rateLimit:'1M/1M'});
 const q=await Plan.create({tenantId:other,name:'Other',description:'fixture',price:10,duration:'30 days',speed:1,rateLimit:'1M/1M'});
 await Customer.insertMany(Array.from({length:200},(_,i)=>({tenantId,accountNumber:'fixture-'+i,connectionType:'pppoe',expiryDate:new Date(+now+i*1000),accountAliases:['alias-'+i],plan:i===1?q._id:p._id})));
 await Customer.insertMany(Array.from({length:200},(_,i)=>({tenantId:other,accountNumber:'fixture-'+i,connectionType:'pppoe',expiryDate:new Date(+now+i*1000),accountAliases:['alias-'+i],plan:q._id})));
 const r=await dashboardSessionCustomers(tenantId,[{source:'PPPoE',account:'alias-0'},{source:'PPPoE',account:'alias-1'},{source:'PPPoE',account:'absent'}]);assert.deepEqual(r.items.map(x=>x?.accountNumber||null),['fixture-0','fixture-1',null]);assert.equal(r.items[1].plan,null);
 const expiry=await Customer.collection.find({tenantId,expiryDate:{$gte:now}}).sort({expiryDate:1,_id:1}).hint({tenantId:1,expiryDate:1,_id:1}).limit(25).explain('executionStats');assert.equal(expiry.executionStats.nReturned,25);assert.ok(expiry.executionStats.totalKeysExamined<=26);
 const alias=await Customer.collection.find({tenantId,accountAliases:{$in:['alias-1']}}).hint({tenantId:1,accountAliases:1}).limit(2).explain('executionStats');assert.equal(alias.executionStats.nReturned,1);assert.ok(alias.executionStats.totalKeysExamined<=2);
});
