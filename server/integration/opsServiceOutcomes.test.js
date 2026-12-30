'use strict';
const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { configureTestEnvironment, createTestDatabase } = require('../testing/environment');
configureTestEnvironment();
const mongoose = require('mongoose');
const express = require('express');
const Assignment = require('../models/NetworkAssignment');
const Access = require('../models/AccessOutbox');
const Network = require('../models/NetworkOperation');
const Session = require('../models/RadiusSession');
const { summarizeServiceOutcomes } = require('../services/opsHealthService');
const oid = () => new mongoose.Types.ObjectId();
const tenant = oid(), other = oid(), empty = oid();
let db, server, url;
const now = new Date();
const ago = minutes => new Date(+now - minutes * 60000);
const future = minutes => new Date(+now + minutes * 60000);
before(async () => {
  db = await createTestDatabase();
  await mongoose.connect(process.env.MONGO_URI);
  for (const model of Object.values(mongoose.models)) await model.init();
  const app = express();
  // Stub only authenticated tenant membership; mount the actual HTTP route.
  app.use((req, res, next) => {
    req.tenantId = String(req.headers['x-test-tenant'] || tenant);
    req.user = { sub: String(oid()) };
    req.membership = { role: req.headers['x-test-role'] || 'owner' };
    next();
  });
  app.use('/ops-health', require('../routes/opsHealth'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  url = 'http://127.0.0.1:' + server.address().port + '/ops-health/summary';

  function assignment(extra = {}) {
    return { tenantId: tenant, customerId: oid(), routerId: oid(), accessType: 'pppoe',
      status: 'active', desiredState: 'present', billingState: 'allowed',
      manualState: 'present', observedState: 'present', lastSynchronizedAt: ago(10), ...extra };
  }
  // Insert raw legacy-shaped records too, to exercise missing timestamps/state.
  await Assignment.collection.insertMany([
    assignment(), assignment({ observedState: 'suspended' }), assignment({ observedState: 'absent' }),
    assignment({ observedState: 'unknown' }), assignment({ observedState: 'error' }),
    assignment({ lastSynchronizedAt: null }), assignment({ lastSynchronizedAt: future(60) }),
    assignment({ billingState: 'blocked' }), assignment({ manualState: 'suspended' }),
    assignment({ status: 'released' }), assignment({ releasedAt: ago(60) }),
    assignment({ fup: { desired: 'blocked' } }), assignment({ desiredState: 'suspended' }),
    assignment({ tenantId: other, observedState: 'absent' }),
  ]);
  function work(extra = {}) {
    return { tenantId: tenant, customerId: oid(), assignmentId: oid(), operationType: 'assignment.reconcile',
      idempotencyKey: String(oid()), status: 'pending', nextAttemptAt: ago(30), ...extra };
  }
  const workFixtures = [
    work(), work({ status: 'processing', leaseUntil: ago(10) }),
    work({ status: 'processing', leaseUntil: future(10) }),
    work({ status: 'pending', nextAttemptAt: ago(5) }),
    work({ status: 'pending', nextAttemptAt: future(10) }),
    work({ status: 'complete' }), work({ status: 'failed' }),
    work({ tenantId: other }), work({ tenantId: other, status: 'failed' }),
  ];
  await Access.collection.insertMany(workFixtures);
  // A valid separate tenant and completed/historical records must never inflate overdue counts.
  await Network.collection.insertMany([...workFixtures.map(({_id, ...row}) => row), work({ status: 'dead-letter' })]);
  function snapshot(extra = {}) {
    return { tenantId: tenant, routerId: oid(), sessionKey: String(oid()),
      username: 'synthetic-private-name', status: 'active', expiresAt: future(60), lastEventAt: ago(2), ...extra };
  }
  await Session.collection.insertMany([
    snapshot(), snapshot({ lastEventAt: ago(40) }), snapshot({ lastEventAt: null }),
    snapshot({ lastEventAt: future(60) }), snapshot({ lastEventAt: 'malformed' }),
    snapshot({ status: 'stopped', lastEventAt: ago(60) }),
    snapshot({ tenantId: other, lastEventAt: ago(120) }),
  ]);
}, { timeout: 180000 });
after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
  if (db) await db.stop();
});

test('actual owner endpoint counts only tenant records and does not claim customer outages', async () => {
  const response = await fetch(url + '?tenantId=' + other);
  assert.equal(response.status, 200);
  const body = await response.json();
  const delivery = body.modules.find(m => m.key === 'service_delivery');
  const accounting = body.modules.find(m => m.key === 'radius_accounting');
  assert.deepEqual(delivery.metrics, {
    expectedAccess: 7, lastConfirmedPresent: 1, lastConfirmedRestricted: 2, unconfirmedAccess: 4,
    overdueAccessSync: 2, failedAccessSync: 1, overdueNetworkWork: 2, failedNetworkWork: 2,
  });
  assert.deepEqual(accounting.metrics, {
    retainedSessions: 6, activeSnapshots: 5, freshActiveSnapshots: 1,
    staleActiveSnapshots: 1, unknownActiveSnapshots: 3,
  });
  assert.equal(delivery.status, 'watch');
  assert.equal(accounting.status, 'watch');
  assert.match(delivery.note, /not proof of full payment/);
  assert.match(accounting.note, /unknown, not zero/);
  assert.ok(body.issues.some(i => i.code === 'service_delivery.overdue_queue' && i.metric === 4));
  assert.ok(body.issues.some(i => i.code === 'radius_accounting.unverified_snapshot' && i.metric === 4));
  assert.ok(!JSON.stringify([delivery, accounting]).includes('synthetic-private-name'));
  assert.equal((await fetch(url, { headers: { 'x-test-role': 'operator' } })).status, 403);
});

test('no accounting and no managed assignments are unverified, not healthy or an outage', async () => {
  const response = await fetch(url, { headers: { 'x-test-tenant': String(empty), 'x-test-role': 'admin' } });
  assert.equal(response.status, 200);
  const body = await response.json();
  for (const key of ['service_delivery', 'radius_accounting']) {
    const module = body.modules.find(m => m.key === key);
    assert.equal(module.status, 'unverified');
    assert.ok(Object.values(module.metrics).every(x => x === 0));
    assert.ok(!body.issues.some(i => i.module === key));
  }
  assert.match(body.modules.find(m => m.key === 'radius_accounting').note, /No retained RADIUS session records/);
});

test('boundary freshness and queue due-age use precise strict cutoff', async () => {
  const third = oid();
  await Session.collection.insertOne({ tenantId: third, routerId: oid(), sessionKey: 'boundary',
    username: 'anonymous', status: 'active', lastEventAt: ago(15), expiresAt: future(60) });
  await Access.collection.insertOne({ tenantId: third, customerId: oid(), status: 'pending', nextAttemptAt: ago(10) });
  const issues = [];
  const [delivery, accounting] = await summarizeServiceOutcomes(third, issues, now);
  assert.equal(delivery.metrics.overdueAccessSync, 0);
  assert.equal(accounting.metrics.freshActiveSnapshots, 1);
  assert.equal(accounting.metrics.staleActiveSnapshots, 0);
  assert.equal(issues.length, 0);
});
