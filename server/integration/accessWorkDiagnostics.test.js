'use strict';
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { configureTestEnvironment, createTestDatabase } = require('../testing/environment');
configureTestEnvironment();
const mongoose = require('mongoose');
const Access = require('../models/AccessOutbox');
const Network = require('../models/NetworkOperation');
const Customer = require('../models/customers');
const Assignment = require('../models/NetworkAssignment');
const { readAccessWork } = require('../services/accessWorkDiagnostics');
const oid=()=>new mongoose.Types.ObjectId();
const tenant=oid(), other=oid(), customer=oid(), foreignCustomer=oid(), anon=oid(), router=oid(), assignment=oid();
const now=new Date(), old=new Date(+now-11*60000), future=new Date(+now+60000);
let db;
before(async()=>{
 db=await createTestDatabase();await mongoose.connect(process.env.MONGO_URI);
 for(const model of [Access,Network,Customer,Assignment])await model.init();
 await Customer.collection.insertMany([
  {_id:customer,tenantId:tenant,accountNumber:'synthetic-a',status:'active'},
  {_id:foreignCustomer,tenantId:other,accountNumber:'foreign-a',status:'active'},
  {_id:anon,tenantId:tenant,accountNumber:'anonymous',status:'anonymized',privacyProfile:{isAnonymized:true}},
 ]);
 const key=oid();
 await Access.collection.insertMany([
  {tenantId:tenant,customerId:customer,status:'pending',nextAttemptAt:old,leaseUntil:new Date(+now-1),attempts:3,lastError:'SYNTHETIC_SECRET'},
  {tenantId:tenant,customerId:anon,status:'failed',nextAttemptAt:old},
  {tenantId:tenant,customerId:key,status:'processing',nextAttemptAt:old,leaseUntil:future},
  {tenantId:other,customerId:foreignCustomer,status:'pending',nextAttemptAt:old},
 ]);
 await Assignment.collection.insertOne({_id:assignment,tenantId:tenant,customerId:customer,routerId:router,accessType:'pppoe',authenticationMode:'radius',status:'active',desiredState:'present',observedState:'present',lastSynchronizedAt:old});
 await Network.collection.insertMany([
  {tenantId:tenant,customerId:customer,assignmentId:assignment,routerId:router,status:'pending',operationType:'assignment.reconcile',idempotencyKey:'one',nextAttemptAt:old,desiredState:{password:'SYNTHETIC_SECRET'}},
  {tenantId:tenant,customerId:foreignCustomer,assignmentId:assignment,routerId:router,status:'failed',operationType:'assignment.reconcile',idempotencyKey:'two',lastError:'SYNTHETIC_SECRET'},
  {tenantId:other,customerId:foreignCustomer,status:'failed',operationType:'assignment.reconcile',idempotencyKey:'foreign'},
 ]);
},{timeout:180000});
after(async()=>{await mongoose.disconnect();if(db)await db.stop();});
test('actual indexed tenant queries distinguish work records and exclude sensitive references',async()=>{
 const result=await readAccessWork({tenantId:tenant,now});
 assert.equal(result.items.length,1);assert.equal(result.items[0].leaseState,'expired');assert.equal(result.items[0].customer.id,String(customer));
 const failed=await readAccessWork({tenantId:tenant,query:{view:'failed'},now});
 assert.equal(failed.items.length,1);assert.equal(failed.items[0].customer,null);
 const page=await readAccessWork({tenantId:tenant,query:{queue:'network',view:'open',limit:'1'},now});
 assert.equal(page.items.length,1);assert.ok(page.nextCursor);
 const next=await readAccessWork({tenantId:tenant,query:{queue:'network',view:'open',limit:'1',cursor:page.nextCursor},now});
 const items=[...page.items,...next.items];assert.equal(items.length,2);assert.equal(next.nextCursor,null);
 const valid=items.find(i=>i.customer);assert.equal(valid.assignment.confirmed,'present');
 const unavailable=items.find(i=>!i.customer);assert.equal(unavailable.assignment,null);
 assert.ok(!JSON.stringify(items).includes('SYNTHETIC_SECRET'));
 assert.ok(!JSON.stringify(items).includes(String(foreignCustomer)));
 const indexes=await Access.collection.indexes();assert.ok(indexes.some(i=>i.key.tenantId===1&&i.key._id===1));
});
