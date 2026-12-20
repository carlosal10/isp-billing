'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  formatLogEntry,
  evaluateOperationalAlerts,
} = require('../utils/structuredLogger');

test('formatLogEntry emits valid JSON and redacts secret fields recursively', () => {
  const line = formatLogEntry('warn', 'Router sync failed', {
    tenantId: 't-1',
    password: 'super-secret-password',
    nested: { apiKey: 'ak-123', host: '10.77.0.2' },
  });
  const parsed = JSON.parse(line);
  assert.equal(parsed.level, 'warn');
  assert.equal(parsed.tenantId, 't-1');
  assert.equal(parsed.password, '[REDACTED]');
  assert.equal(parsed.nested.apiKey, '[REDACTED]');
  assert.equal(parsed.nested.host, '10.77.0.2');
});

test('evaluateOperationalAlerts flags failed jobs, dead-letter outbox items, and offline routers', () => {
  assert.equal(evaluateOperationalAlerts().healthy, true);

  const report = evaluateOperationalAlerts({
    failedJobsCount: 3,
    deadLetterOutboxCount: 2,
    offlineRoutersCount: 1,
  });
  assert.equal(report.healthy, false);
  assert.equal(report.alertCount, 3);
  assert.deepEqual(
    report.alerts.map((a) => a.code),
    ['FAILED_JOBS_PRESENT', 'OUTBOX_DEAD_LETTERS', 'OFFLINE_ROUTERS']
  );
});
