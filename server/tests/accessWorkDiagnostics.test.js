'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');
const Access = require('../models/AccessOutbox');
const Network = require('../models/NetworkOperation');
const Customer = require('../models/customers');
const Assignment = require('../models/NetworkAssignment');
const { readAccessWork, overdueWorkFilter } = require('../services/accessWorkDiagnostics');
const tenant = '507f1f77bcf86cd799439011', foreign = '507f1f77bcf86cd799439012';
const cid = '507f1f77bcf86cd799439013', aid = '507f1f77bcf86cd799439014', routerId = '507f1f77bcf86cd799439015';
const id = i => i.toString(16).padStart(24,'0');
const now = new Date('2026-12-30T12:00:00Z'), old = new Date(+now-11*60000), boundary = new Date(+now-10*60000), future=new Date(+now+60000);
function q(rows, inspect={}) {
  return { select(value){inspect.select?.(value);return this;}, sort(value){inspect.sort?.(value);return this;},
    hint(value){assert.deepEqual(value,{tenantId:1,_id:1});return this;},
    limit(value){inspect.limit?.(value);return this;}, maxTimeMS(value){assert.equal(value,5000);return this;}, lean:async()=>rows };
}
test('bounded tenant keyset query and safe joins exclude unrelated/anonymized identities and raw job payloads', async t => {
  const marker='SYNTHETIC_SECRET_NOT_FOR_RESPONSE';
  t.mock.method(Network,'find',filter=>{
    assert.equal(filter.tenantId,tenant); assert.equal(String(filter._id.$gt),id(1));
    assert.deepEqual(filter.status.$in,['pending','processing','failed','dead-letter']);
    return q([
      {_id:id(2),customerId:cid,assignmentId:aid,routerId,status:'processing',operationType:'assignment.reconcile',nextAttemptAt:old,leaseUntil:future,attempts:3,lastError:marker,leaseToken:marker,desiredState:{password:marker}},
      {_id:id(3),customerId:foreign,assignmentId:foreign,routerId,status:'dead-letter',operationType:marker,lastError:marker},
      {_id:id(4),status:'pending'},
    ],{limit:n=>assert.equal(n,3),sort:s=>assert.deepEqual(s,{_id:1}),select:s=>assert.ok(!/lastError|leaseToken|desiredState|idempotencyKey/.test(s))});
  });
  t.mock.method(Customer,'find',filter=>{
    assert.deepEqual(filter,{tenantId:tenant,_id:{$in:[cid,foreign]},status:{$ne:'anonymized'},'privacyProfile.isAnonymized':{$ne:true}});
    return q([{_id:cid,status:'active',phone:marker}],{limit:n=>assert.equal(n,2)});
  });
  t.mock.method(Assignment,'find',filter=>{
    assert.deepEqual(filter,{tenantId:tenant,_id:{$in:[aid,foreign]}});
    return q([{_id:aid,customerId:cid,routerId,authenticationMode:'radius',desiredState:'present',observedState:'present',lastSynchronizedAt:future,provisioningPassword:marker},
      {_id:foreign,customerId:foreign,routerId,observedState:'present',lastSynchronizedAt:old}],{limit:n=>assert.equal(n,2),select:s=>assert.ok(!/password|username|metadata|radiusMigration/i.test(s))});
  });
  const data=await readAccessWork({tenantId:tenant,query:{queue:'network',view:'open',limit:'2',cursor:id(1),tenantId:foreign},now});
  assert.equal(data.nextCursor,id(3)); assert.equal(data.items.length,2);
  assert.equal(data.items[0].classification,'leased'); assert.equal(data.items[0].leaseState,'active'); assert.equal(data.items[0].assignment.confirmed,'unknown');
  assert.equal(data.items[0].assignment.confirmedAt,null); assert.equal(data.items[0].customer.id,cid);
  assert.equal(data.items[1].classification,'failed'); assert.equal(data.items[1].kind,'unknown');
  assert.equal(data.items[1].customer,null); assert.equal(data.items[1].assignment,null);
  assert.ok(!JSON.stringify(data).includes(marker)); assert.ok(!JSON.stringify(data).includes(foreign));
});
test('overdue filter matches existing counts exactly and open work distinguishes scheduled, expired, recent and unknown',async t=>{
 const rows=[
  {_id:id(1),status:'pending',nextAttemptAt:old,leaseUntil:new Date(+now-1)},
  {_id:id(2),status:'pending',nextAttemptAt:boundary},
  {_id:id(3),status:'processing',nextAttemptAt:future},
  {_id:id(4),status:'processing',nextAttemptAt:null},
  {_id:id(5),status:'failed',nextAttemptAt:old},
  {_id:id(6),status:'pending',nextAttemptAt:old,leaseUntil:'invalid'},
 ];
 t.mock.method(Access,'find',filter=>{
   assert.equal(filter.tenantId,tenant);
   if(filter.status.$in.length===2) {assert.deepEqual(filter,{tenantId:tenant,...overdueWorkFilter(now)});return q([rows[0]]);}
   return q(rows);
 });
 const overdue=await readAccessWork({tenantId:tenant,now});
 assert.equal(overdue.items[0].classification,'overdue'); assert.equal(overdue.nextCursor,null);
 const open=await readAccessWork({tenantId:tenant,query:{view:'open'},now});
 assert.deepEqual(open.items.map(r=>r.classification),['overdue','due','retry-scheduled','unverified-schedule','failed','unverified-schedule']);
 assert.deepEqual(open.items.map(r=>r.leaseState),['expired','none-recorded','none-recorded','none-recorded','none-recorded','unverified']);
});
test('invalid filters, tenant IDs and multiple query arguments fail before database reads',async t=>{
 t.mock.method(Access,'find',()=>{throw Error('must not query');});
 for(const query of [{queue:['access']},{queue:'bad'},{view:'complete'},{limit:'51'},{limit:['1','2']},{limit:'0'},{cursor:'bad'},{cursor:{foo:1}}]){
   await assert.rejects(readAccessWork({tenantId:tenant,query}),{statusCode:400});
 }
 await assert.rejects(readAccessWork({tenantId:'invalid'}),{statusCode:400});
});
test('actual ops-health HTTP route is owner/admin-only, ignores tenant override and returns unavailable on database error',async t=>{
 let fail=false, reads=0;
 t.mock.method(Access,'find',filter=>{reads++;assert.equal(filter.tenantId,tenant);if(fail)throw Error('SYNTHETIC_RAW_ERROR');return q([]);});
 const app=express();
 app.use((req,_res,next)=>{req.tenantId=tenant;req.user={sub:'synthetic'};req.membership={role:req.headers['x-test-role']||'owner'};next();});
 app.use('/ops-health',require('../routes/opsHealth'));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 const url='http://127.0.0.1:'+server.address().port+'/ops-health/access-work';
 try{
   let res=await fetch(url+'?tenantId='+foreign);assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'no-store');
   assert.deepEqual((await res.json()).items,[]);
   assert.equal((await fetch(url,{headers:{'x-test-role':'admin'}})).status,200);
   assert.equal((await fetch(url,{headers:{'x-test-role':'operator'}})).status,403);assert.equal(reads,2);
   assert.equal((await fetch(url+'?queue=access&queue=network')).status,400);assert.equal(reads,2);
   fail=true;res=await fetch(url);assert.equal(res.status,500);
   assert.deepEqual(await res.json(),{error:'Access work could not be verified'});
 }finally{await new Promise(resolve=>server.close(resolve));}
});
