const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const express = require('express');
const Customer = require('../models/customers');
const { browseCustomers, searchCustomers } = require('../services/customerReadService');
const router = require('../routes/Customer');
const tenant = 'a'.repeat(24), otherTenant = 'b'.repeat(24);
const ids = ['f'.repeat(24), 'e'.repeat(24), 'd'.repeat(24)];

function fakeFind(t, rows = []) {
  const calls = [];
  const chain = {
    sort(value) { calls.push(['sort', value]); return this; },
    limit(value) { calls.push(['limit', value]); return this; },
    maxTimeMS(value) { calls.push(['maxTimeMS', value]); return this; },
    populate(value) { calls.push(['populate', value]); return this; },
    async lean() { return rows; },
  };
  t.mock.method(Customer, 'find', (filter, fields) => {
    calls.push(['find', filter, fields]); return chain;
  });
  return calls;
}

test('bounded tenant keyset query and search escapes regex metacharacters', async t => {
  const calls = fakeFind(t, ids.map((_id) => ({ _id, name: 'Fixture' })));
  const page = await browseCustomers(tenant, { query: '.*[x]\\', limit: '2', cursor: ids[0] });
  assert.equal(page.items.length, 2);
  assert.equal(page.nextCursor, ids[1]);
  const [, filter, fields] = calls[0];
  assert.equal(filter.tenantId, tenant);
  assert.equal(String(filter._id.$lt), ids[0]);
  assert.equal(filter.$or.length, 5);
  for (const entry of filter.$or) {
    const pattern = Object.values(entry)[0];
    assert.equal(pattern.test('literal .*[x]\\ text'), true);
    assert.equal(pattern.test('not the literal'), false);
  }
  assert.equal(fields['portalProfile.isEnabled'], 1);
  assert.equal(fields.billingProfile, undefined);
  assert.equal(fields.portalProfile, undefined);
  assert.equal(fields.kraPin, undefined);
  assert.deepEqual(calls.find(c => c[0] === 'sort'), ['sort', { _id: -1 }]);
  assert.deepEqual(calls.find(c => c[0] === 'limit'), ['limit', 3]);
  assert.deepEqual(calls.find(c => c[0] === 'populate')[1].match, { tenantId: tenant });
});

test('rejects malformed/multiple query, cursor and limit before contacting database', async t => {
  const calls = fakeFind(t);
  for (const params of [
    { query: ['a', 'b'] }, { query: { $regex: '.' } }, { query: 'x'.repeat(101) },
    { query: '\n' }, { cursor: 'short' }, { cursor: ['a'] }, { cursor: { $lt: 'x' } },
    { limit: '0' }, { limit: '101' }, { limit: '1.0' }, { limit: ['2'] }, { limit: '2e1' },
  ]) await assert.rejects(browseCustomers(tenant, params), { statusCode: 400 });
  await assert.rejects(browseCustomers(undefined, {}), { statusCode: 403 });
  assert.equal(calls.length, 0);
});

test('default cap, terminal page and masked summaries; legacy search remains array', async t => {
  const calls = fakeFind(t, [{ _id: ids[0], name: 'Ada', email: 'ada@example.test' }]);
  const page = await browseCustomers(tenant, {}, { privacyMode: 'masked' });
  assert.equal(page.nextCursor, null);
  assert.notEqual(page.items[0].email, 'ada@example.test');
  assert.deepEqual(calls.find(c => c[0] === 'limit'), ['limit', 26]);
  const result = await searchCustomers(tenant, '.*');
  assert.ok(Array.isArray(result));
  const searchCall = calls.filter(c => c[0] === 'find')[1];
  assert.equal(searchCall[1].$or[0].name.test('anything'), false);
});

test('HTTP route uses authenticated tenant scope, ignores query tenantId and validates inputs', async t => {
  const calls = fakeFind(t);
  const app = express();
  app.use('/customers', (req, res, next) => { req.tenantId = tenant; next(); }, router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port + '/customers/browser';
  const ok = await fetch(base + '?tenantId=' + otherTenant + '&limit=10');
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await ok.json(), { items: [], nextCursor: null });
  assert.equal(calls[0][1].tenantId, tenant);
  assert.equal(calls[0][1].tenantId === otherTenant, false);
  for (const invalid of ['?limit=101', '?query=a&query=b', '?cursor=invalid']) {
    const response = await fetch(base + invalid);
    assert.equal(response.status, 400);
  }
  assert.equal(calls.filter(c => c[0] === 'find').length, 1);
});
