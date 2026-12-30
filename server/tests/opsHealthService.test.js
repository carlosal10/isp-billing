'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  calculateHealthScore,
  countBySeverity,
  healthLabel,
  makeIssue,
  moduleStatusFromIssues,
  severityRank,
  tenantMatchValue,
} = require('../services/opsHealthService');

test('calculateHealthScore applies weighted penalties and clamps at zero', () => {
  const issues = [
    makeIssue({ severity: 'critical', code: 'a', module: 'x' }),
    makeIssue({ severity: 'warning', code: 'b', module: 'x' }),
    makeIssue({ severity: 'info', code: 'c', module: 'x' }),
  ];

  assert.equal(calculateHealthScore(issues), 65);
  assert.equal(calculateHealthScore(new Array(10).fill(makeIssue({ severity: 'critical', code: 'x', module: 'x' }))), 0);
});

test('healthLabel maps score ranges into operator friendly states', () => {
  assert.equal(healthLabel(95), 'healthy');
  assert.equal(healthLabel(80), 'watch');
  assert.equal(healthLabel(60), 'degraded');
  assert.equal(healthLabel(30), 'critical');
});

test('countBySeverity and moduleStatusFromIssues summarize issue state', () => {
  const issues = [
    makeIssue({ severity: 'warning', code: 'one', module: 'jobs' }),
    makeIssue({ severity: 'critical', code: 'two', module: 'jobs' }),
    makeIssue({ severity: 'info', code: 'three', module: 'jobs' }),
  ];

  assert.deepEqual(countBySeverity(issues), { critical: 1, warning: 1, info: 1 });
  assert.equal(moduleStatusFromIssues(issues), 'critical');
  assert.equal(moduleStatusFromIssues([issues[0]]), 'watch');
  assert.equal(moduleStatusFromIssues([]), 'healthy');
});

test('severityRank sorts critical issues above warnings and info', () => {
  assert.equal(severityRank('critical') > severityRank('warning'), true);
  assert.equal(severityRank('warning') > severityRank('info'), true);
  assert.equal(severityRank('unknown'), 0);
});

test('tenantMatchValue preserves non-object-id tenant ids for aggregate safety', () => {
  assert.equal(tenantMatchValue('tenant-slug'), 'tenant-slug');
  assert.equal(String(tenantMatchValue('507f1f77bcf86cd799439011')), '507f1f77bcf86cd799439011');
});

test('service outcome reader sends tenant-scoped count pipelines and keeps observation categories distinct', async t => {
  const tenant = '507f1f77bcf86cd799439011';
  const now = new Date('2026-12-29T20:00:00Z');
  const Assignment = require('../models/NetworkAssignment');
  const Access = require('../models/AccessOutbox');
  const Network = require('../models/NetworkOperation');
  const Session = require('../models/RadiusSession');
  const { summarizeServiceOutcomes } = require('../services/opsHealthService');
  function counts(Model, values, inspect) {
    t.mock.method(Model, 'aggregate', async (pipeline, options) => {
      assert.equal(options.maxTimeMS, 5000);
      assert.equal(String(pipeline[0].$match.tenantId), tenant);
      const facets = pipeline[1].$facet;
      for (const key of Object.keys(values)) assert.deepEqual(facets[key][1], { $count: 'count' });
      inspect(facets);
      return [Object.fromEntries(Object.entries(values).map(([key, count]) => [key, count ? [{ count }] : []]))];
    });
  }
  counts(Assignment, { expectedAccess: 5, lastConfirmedPresent: 1, lastConfirmedRestricted: 2 }, facets => {
    assert.equal(facets.expectedAccess[0].$match.billingState, 'allowed');
    assert.equal(facets.expectedAccess[0].$match.desiredState, 'present');
    assert.equal(facets.expectedAccess[0].$match.manualState.$ne, 'suspended');
    assert.equal(facets.expectedAccess[0].$match['fup.desired'].$ne, 'blocked');
    assert.equal(facets.lastConfirmedPresent[0].$match.lastSynchronizedAt.$lte, now);
    assert.deepEqual(facets.lastConfirmedRestricted[0].$match.observedState.$in, ['absent', 'suspended']);
  });
  function inspectQueue(facet) {
    assert.deepEqual(facet.status.$in, ['pending', 'processing']);
    assert.equal(+facet.nextAttemptAt.$lt, +now - 600000);
    assert.deepEqual(facet.$or, [{ leaseUntil: null }, { leaseUntil: { $lte: now } }]);
  }
  counts(Access, { overdueAccessSync: 2, failedAccessSync: 0 }, facets => inspectQueue(facets.overdueAccessSync[0].$match));
  counts(Network, { overdueNetworkWork: 1, failedNetworkWork: 1 }, facets => inspectQueue(facets.overdueNetworkWork[0].$match));
  counts(Session, { retainedSessions: 10, activeSnapshots: 5, freshActiveSnapshots: 3, staleActiveSnapshots: 1 }, facets => {
    assert.equal(+facets.freshActiveSnapshots[0].$match.lastEventAt.$gte, +now - 900000);
    assert.equal(+facets.staleActiveSnapshots[0].$match.lastEventAt.$lt, +now - 900000);
    assert.equal(facets.freshActiveSnapshots[0].$match.lastEventAt.$lte, now);
  });
  const issues = [];
  const [service, accounting] = await summarizeServiceOutcomes(tenant, issues, now);
  assert.equal(service.metrics.unconfirmedAccess, 2);
  assert.equal(service.metrics.lastConfirmedRestricted, 2);
  assert.equal(accounting.metrics.unknownActiveSnapshots, 1);
  assert.equal(issues.find(x => x.code === 'service_delivery.overdue_queue').metric, 3);
  assert.equal(issues.find(x => x.code === 'radius_accounting.unverified_snapshot').metric, 2);
  assert.match(service.note, /not proof of full payment/);
  assert.match(accounting.note, /unknown, not zero/);
  await assert.rejects(summarizeServiceOutcomes(null, [], now), /Invalid tenant/);
});

test('service outcome reader labels absent coverage unverified and propagates database failure', async t => {
  const Models = ['NetworkAssignment', 'AccessOutbox', 'NetworkOperation', 'RadiusSession'].map(name => require('../models/' + name));
  const { summarizeServiceOutcomes } = require('../services/opsHealthService');
  const tenant = '507f1f77bcf86cd799439011';
  for (const Model of Models) t.mock.method(Model, 'aggregate', async () => []);
  const issues = [];
  const [service, accounting] = await summarizeServiceOutcomes(tenant, issues);
  assert.equal(service.status, 'unverified');
  assert.equal(accounting.status, 'unverified');
  assert.match(accounting.note, /No retained RADIUS session records/);
  assert.equal(issues.length, 0);
  Models[3].aggregate = async () => { throw new Error('synthetic database failure'); };
  await assert.rejects(summarizeServiceOutcomes(tenant, []), /synthetic database failure/);
});

test('Ops Health HTTP endpoint includes the service outcome modules for owners but denies other roles', async t => {
  const express = require('express');
  const tenant = '507f1f77bcf86cd799439011';
  const other = '507f1f77bcf86cd799439012';
  function stubQuery(name, method, result) {
    const model = require('../models/' + name);
    t.mock.method(model, method, () => ({ sort() { return this; }, limit() { return this; }, select() { return this; }, lean: async () => result }));
  }
  stubQuery('MikrotikConnection', 'find', []);
  stubQuery('JobRun', 'find', []);
  stubQuery('PaymentConfig', 'find', []);
  stubQuery('SmsSettings', 'findOne', null);
  for (const name of ['JobRun','Invoice','customers','PaymentGatewayEvent','SupportTicket','NocIncident','MessageDelivery']) {
    t.mock.method(require('../models/' + name), 'countDocuments', async () => 0);
  }
  t.mock.method(require('../models/Invoice'), 'aggregate', async () => []);
  for (const name of ['NetworkAssignment', 'AccessOutbox', 'NetworkOperation', 'RadiusSession']) {
    t.mock.method(require('../models/' + name), 'aggregate', async pipeline => {
      assert.equal(String(pipeline[0].$match.tenantId), tenant);
      return [];
    });
  }
  const app = express();
  app.use((req, _res, next) => {
    req.tenantId = tenant;
    req.user = { sub: 'synthetic-owner' };
    req.membership = { role: req.headers['x-test-role'] || 'owner' };
    next();
  });
  app.use('/ops-health', require('../routes/opsHealth'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/ops-health/summary?tenantId=' + other;
    const response = await fetch(url);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.modules.find(m => m.key === 'service_delivery').status, 'unverified');
    assert.equal(data.modules.find(m => m.key === 'radius_accounting').status, 'unverified');
    assert.equal((await fetch(url, { headers: { 'x-test-role': 'operator' } })).status, 403);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
