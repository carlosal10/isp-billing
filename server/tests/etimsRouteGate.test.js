'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { configureTestEnvironment } = require('../testing/environment');
configureTestEnvironment();
// This exercises the actual App mount with fixture identity lookup, no DB or jobs.
process.env.MONGO_URI = 'mongodb://127.0.0.1:1/tax_gate_never_connect';
process.env.MONGODB_URI = process.env.MONGO_URI;
const app = require('../App');
const { signTenantAccessToken } = require('../utils/jwt');
const User = require('../models/User');
const Membership = require('../models/Membership');
const Tenant = require('../models/Tenant');
const Invoice = require('../models/Invoice');
const user = { _id: '000000000000000000000001', email: 'fixture@example.test', isActive: true, sessionVersion: 1 };
const tenant = '000000000000000000000002';
const invoice = '000000000000000000000003';
const query = value => ({ select() { return this; }, async lean() { return value; } });

test('actual application tax endpoint remains disabled, scoped and owner/admin only', async t => {
  t.mock.method(User, 'findById', id => { assert.equal(id, user._id); return query(user); });
  let role = 'owner';
  t.mock.method(Membership, 'findOne', filter => {
    assert.deepEqual(filter, { user: user._id, tenant });
    return query({ role });
  });
  // The disabled endpoint must not even load tenant billing data, an invoice, or invoke provider adapter.
  t.mock.method(Tenant, 'findById', () => assert.fail('unexpected tenant query'));
  t.mock.method(Invoice, 'findOne', () => assert.fail('unexpected invoice query'));
  t.mock.method(Invoice, 'updateOne', () => assert.fail('unexpected invoice write'));
  const server = app.httpServer;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const realFetch = fetch;
    t.mock.method(globalThis, 'fetch', (...args) => assert.fail('unexpected provider fetch'));
    const token = signTenantAccessToken({ user, tenantId: tenant });
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    const submitUrl = base + '/api/tax/invoices/' + invoice + '/etims/submit';
    for (const ownerRole of ['owner', 'admin']) {
      role = ownerRole;
      const res = await realFetch(submitUrl, {method: 'POST', headers, body: '{}'});
      assert.equal(res.status, 503);
      assert.match((await res.json()).error, /verified provider acceptance/);
    }
    role = 'operator';
    assert.equal((await realFetch(submitUrl, {method: 'POST', headers, body: '{}'})).status, 403);
    assert.equal((await realFetch(submitUrl, {method: 'POST', headers: {...headers, 'x-isp-id': invoice}, body: '{}'})).status, 403);
    assert.equal((await realFetch(submitUrl, {method: 'POST'})).status, 401);
    role = 'owner';
    const vat = await realFetch(base + '/api/tax/calculate', {method: 'POST', headers, body: JSON.stringify({amount: 11600, vatRatePercent: 16})});
    assert.equal(vat.status, 200);
    assert.equal((await vat.json()).vatAmount, 1600);
  } finally { await app.stop(); }
});
