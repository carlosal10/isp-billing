'use strict';
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { configureTestEnvironment, createTestDatabase } = require('../testing/environment');
configureTestEnvironment();
const mongoose = require('mongoose');
let replica, app, base, data, tokens, Customer;
before(async () => {
  replica = await createTestDatabase(); // disposable database only
  app = require('../App');
  const server = await app.start({ port: 0, host: '127.0.0.1', jobs: false, signals: false });
  base = `http://127.0.0.1:${server.address().port}`;
  for (const model of Object.values(mongoose.models)) await model.init();
  data = await require('../testing/seed').seedTestData();
  Customer = require('../models/customers');
  const rows = data.tenants.flatMap((tenant, t) => Array.from({ length: 60 }, (_, i) => ({
    tenantId: tenant._id, accountNumber: `PAGE-${i}`, name: i === 0 ? 'Literal .*[x] fixture' : `Subscriber ${i}`,
    connectionType: 'pppoe', portalProfile: { pinHash: 'synthetic-hash', isEnabled: false },
    billingProfile: { stripeCustomerId: 'synthetic-not-returned' },
    plan: data.plans[t]._id,
  })));
  await Customer.insertMany(rows);
  // A corrupted cross-tenant plan reference must not expose the other tenant's plan.
  await Customer.updateOne({ tenantId: data.tenants[0]._id, accountNumber: 'PAGE-0' }, { $set: { plan: data.plans[1]._id } });
  const jwt = require('../utils/jwt');
  tokens = {
    owner: jwt.signTenantAccessToken({ user: data.users.owner, tenantId: data.tenants[0]._id }),
    other: jwt.signTenantAccessToken({ user: data.users.owner, tenantId: data.tenants[1]._id }),
    portal: jwt.signCustomerPortalAccessToken({ tenant: data.tenants[0], customer: data.customers[0] }),
  };
}, { timeout: 180000 });
after(async () => { if (app) await app.stop(); if (replica) await replica.stop(); });
const request = (path, token = tokens.owner, headers = {}) => fetch(base + '/api/customers' + path, {
  headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
});

test('mounted browser route enforces tenant staff identity and bounded keyset pagination', async () => {
  assert.equal((await request('/browser', null)).status, 401);
  assert.equal((await request('/browser', tokens.portal)).status, 401);
  assert.equal((await request('/browser', tokens.other)).status, 403);
  assert.equal((await request('/browser', tokens.owner, { 'x-isp-id': String(data.tenants[1]._id) })).status, 403);
  const expected = (await Customer.find({ tenantId: data.tenants[0]._id }).sort({ _id: -1 }).select('_id').lean()).map(row => String(row._id));
  const seen = [];
  let cursor = null;
  do {
    const response = await request('/browser?limit=25&tenantId=' + data.tenants[1]._id + (cursor ? '&cursor=' + cursor : ''));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const page = await response.json();
    assert.ok(page.items.length <= 25);
    for (const item of page.items) {
      assert.equal('billingProfile' in item, false);
      assert.equal('pinHash' in (item.portalProfile || {}), false);
      assert.equal('tenantId' in item, false);
      assert.equal(seen.includes(item._id), false);
      seen.push(item._id);
    }
    cursor = page.nextCursor;
  } while (cursor);
  assert.deepEqual(seen, expected);
});

test('literal search, cross-tenant population, and legacy routes preserve semantics', async () => {
  const search = await request('/browser?query=' + encodeURIComponent('.*[x]'));
  assert.equal(search.status, 200);
  const {items, nextCursor} = await search.json();
  assert.equal(items.length, 1);
  assert.equal(nextCursor, null);
  assert.equal(items[0].plan, null);
  const detail = await request('/by-id/' + items[0]._id);
  assert.equal(detail.status, 200);
  assert.equal((await detail.json()).plan, null);
  assert.equal((await request('/by-id/' + data.customers[1]._id)).status, 404);
  const legacy = await request('/search?query=' + encodeURIComponent('.*[x]'));
  assert.equal(legacy.status, 200);
  assert.equal((await legacy.json()).length, 1);
  assert.equal((await request('/browser?limit=101')).status, 400);
});

test('compound tenant/id keyset plan reads no more than a bounded page on synthetic database', async () => {
  const filter = { tenantId: data.tenants[0]._id };
  const result = await Customer.collection.find(filter).sort({ _id: -1 }).limit(26).explain('executionStats');
  assert.equal(result.executionStats.nReturned, 26);
  assert.ok(result.executionStats.totalKeysExamined <= 27, JSON.stringify(result.executionStats));
  assert.ok(result.executionStats.totalDocsExamined <= 26);
  const indexes = await Customer.collection.indexes();
  assert.ok(indexes.some(index => index.key.tenantId === 1 && index.key._id === -1));
  console.log('Synthetic first-page plan:', { returned: result.executionStats.nReturned, keys: result.executionStats.totalKeysExamined, docs: result.executionStats.totalDocsExamined });
});
