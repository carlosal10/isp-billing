'use strict';
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { configureTestEnvironment, createTestDatabase } = require('../testing/environment');
configureTestEnvironment();
const mongoose = require('mongoose');
let replica, app, base, seed, tokens, superId;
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
  await require('../models/PlatformAdmin').updateOne({_id:superId},{$set:{isSuper:false}});
  assert.equal((await request('/platform-api/control-center/overview',tokens.super)).status,403);
});
