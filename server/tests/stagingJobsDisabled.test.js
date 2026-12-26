'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const cron = require('node-cron');
const { configureTestEnvironment } = require('../testing/environment');

test('read-only staging startup never registers workers and refuses jobs-on configuration', async t => {
  configureTestEnvironment();
  process.env.MONGO_URI = 'mongodb://127.0.0.1:27017/staging_guard_test';
  process.env.WG_RELAY_ENABLED = 'true';
  process.env.JOBS_ENABLED = 'false';
  const connect = t.mock.method(mongoose, 'connect', async () => mongoose);
  t.mock.method(mongoose, 'disconnect', async () => {});
  const schedule = t.mock.method(cron, 'schedule', () => { throw new Error('Unexpected cron registration'); });
  const app = require('../App');
  const registerPath = require.resolve('../jobs/register');
  const accessPath = require.resolve('../jobs/accessRecovery');
  const server = await app.start({ port: 0, host: '127.0.0.1', signals: false });
  try {
    assert.equal(server.listening, true);
    assert.equal(connect.mock.callCount(), 1);
    assert.equal(schedule.mock.callCount(), 0);
    assert.equal(require.cache[registerPath], undefined);
    assert.equal(require.cache[accessPath], undefined);
    // Defensive guard also covers explicit registration with jobs off.
    require('../jobs/register').registerJobs();
    assert.equal(schedule.mock.callCount(), 0);
    assert.equal(require.cache[accessPath], undefined);
  } finally { await app.stop(); }
  process.env.JOBS_ENABLED = 'true';
  await assert.rejects(app.start({ port: 0, host: '127.0.0.1', signals: false }), /requires JOBS_ENABLED=false/);
  assert.equal(connect.mock.callCount(), 1, 'misconfigured relay must fail before connecting the database');
  assert.equal(schedule.mock.callCount(), 0);
});
