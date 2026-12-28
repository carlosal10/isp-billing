'use strict';
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { configureTestEnvironment, createTestDatabase } = require('../testing/environment');
configureTestEnvironment();
const mongoose = require('mongoose');
let replica, app, base, seed, tokens, superId, staffId;
before(async () => {
  replica = await createTestDatabase();
  app = require('../App');
  const server = await app.start({ port:0,host:'127.0.0.1',jobs:false,signals:false });
  base = 'http://127.0.0.1:' + server.address().port;
  for (const model of Object.values(mongoose.models)) await model.init();
  seed = await require('../testing/seed').seedTestData();
  const Admin = require('../models/PlatformAdmin'), jwt = require('../utils/jwt');
  const [superAdmin, staff] = await Admin.create([
    {username:'Platform owner test',email:'owner-platform@example.test',passwordHash:'test-only-placeholder-hash',isSuper:true},
    {username:'Platform staff test',email:'staff-platform@example.test',passwordHash:'test-only-placeholder-hash',isSuper:false}
  ]);
  superId = superAdmin._id;
  staffId = staff._id;
  tokens = {
    tenant: jwt.signTenantAccessToken({user:seed.users.owner,tenantId:seed.tenants[0]._id}),
    customer: jwt.signCustomerPortalAccessToken({tenant:seed.tenants[0],customer:seed.customers[0]}),
    super: jwt.signPlatformAccessToken({admin:superAdmin}),
    staff: jwt.signPlatformAccessToken({admin:staff})
  };
}, { timeout:180000 });
after(async () => { if (app) await app.stop(); if (replica) await replica.stop(); });
const request = (url, token, method='GET') => fetch(base + url,{ method,headers:token ? {Authorization:'Bearer '+token} : {} });
test('platform owner inventory is super-admin only and tenant admins cannot run shared jobs', async () => {
  for (const url of ['/platform-api/control-center/overview','/platform-api/control-center/tenants','/platform-api/jobs/definitions']) {
    for(const token of [null,tokens.tenant,tokens.customer]) assert.equal((await request(url,token)).status,401);
    assert.equal((await request(url,tokens.staff)).status,403);
    assert.equal((await request(url,tokens.super)).status,200);
  }
  for (const method of ['run','pause','resume']) {
    const url='/api/jobs/enforceAllExpired/'+method;
    assert.equal((await request(url,tokens.tenant,'POST')).status,403);
    assert.equal((await request('/platform-api/jobs/enforceAllExpired/'+method,tokens.staff,'POST')).status,403);
  }
  const summary=await (await request('/platform-api/control-center/overview',tokens.super)).json();
  assert.equal(summary.counts.tenants,2);
  assert.equal(typeof summary.infrastructure.jobsEnabled,'boolean');
  const directory=await (await request('/platform-api/control-center/tenants?pageSize=1',tokens.super)).json();
  assert.equal(directory.total,2);
  assert.equal(directory.items.length,1);
  assert.deepEqual(Object.keys(directory.items[0]).sort(),['id','name','subdomain','createdAt','customers','activeEntitlements','routers','verifiedRouters','staff'].sort());
  const search=await (await request('/platform-api/control-center/tenants?q='+encodeURIComponent(seed.tenants[0].name),tokens.super)).json();
  assert.equal(search.total,1);
  assert.equal((await request('/platform-api/control-center/staff',tokens.super)).status,200);
});

test('platform staff controls cannot be used by tenant users, customers, or platform support and cannot alter super-admin accounts',async()=>{
  const url='/platform-api/control-center/staff';
  const action=(target,token,method,body)=>fetch(base+target,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  for(const token of [tokens.tenant,tokens.customer,tokens.staff]){
    const status=token===tokens.staff?403:401;
    assert.equal((await request(url,token)).status,status);
    assert.equal((await action(url,token,'POST',{})).status,status);
    assert.equal((await action(url+'/'+staffId+'/access',token,'PATCH',{isActive:false})).status,status);
  }
  const directory=await (await request(url,tokens.super)).json();
  assert.equal(directory.total,2);
  assert.equal(directory.items.length,2);
  assert.equal(directory.items.some(row=>'passwordHash' in row || 'sessionVersion' in row),false);
  assert.equal((await action(url+'/'+superId+'/access',tokens.super,'PATCH',{isActive:false})).status,404);
  assert.equal((await action(url,tokens.super,'POST',{username:'New Support',email:'new-support@example.test',password:'test-only-long-password',isSuper:true})).status,400);
  const created=await action(url,tokens.super,'POST',{username:'New Support',email:'new-support@example.test',password:'test-only-long-password'});
  assert.equal(created.status,201);
  const body=await created.json();
  assert.equal(body.item.isSuper,false);
  assert.equal(body.item.createdBy,String(superId));
  assert.equal('token' in body,false);
  assert.equal('passwordHash' in body.item,false);
  const Admin=require('../models/PlatformAdmin'),bcrypt=require('bcrypt');
  const persisted=await Admin.findById(body.item.id).lean();
  assert.equal(await bcrypt.compare('test-only-long-password',persisted.passwordHash),true);
  for(const isActive of [false,true]){
    const response=await action(url+'/'+staffId+'/access',tokens.super,'PATCH',{isActive});
    assert.equal(response.status,200);
    const account=(await response.json()).item;
    assert.equal(account.isActive,isActive);
    assert.equal(account.accessChangedBy,String(superId));
    assert.equal((await request('/platform-api/auth/verify',tokens.staff)).status,401);
  }
  await Admin.updateOne({_id:superId},{$set:{isSuper:false}});
  assert.equal((await request('/platform-api/control-center/staff',tokens.super)).status,403);
  assert.equal((await request('/platform-api/control-center/overview',tokens.super)).status,403);
});
