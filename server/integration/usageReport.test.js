'use strict';
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { configureTestEnvironment, createTestDatabase } = require('../testing/environment');
configureTestEnvironment();
const mongoose = require('mongoose');
const UsageEvent = require('../models/UsageEvent');
const { getRecordedBandwidth } = require('../services/usageReportService');
let replica;
before(async () => { replica = await createTestDatabase(); await mongoose.connect(process.env.MONGO_URI); }, { timeout: 180000 });
after(async () => { await mongoose.disconnect(); if (replica) await replica.stop(); });
test('daily bandwidth only totals actual tenant and selected-router accounting events', async () => {
  const tenantId = new mongoose.Types.ObjectId(), otherTenant = new mongoose.Types.ObjectId();
  const routerId = new mongoose.Types.ObjectId(), otherRouter = new mongoose.Types.ObjectId();
  const date = new Date('2026-12-28T12:00:00Z');
  const event = (tenantId, routerId, uploadBytes, downloadBytes, occurredAt = date) => ({
    tenantId, routerId, uploadBytes, downloadBytes, occurredAt, source:'radius', sessionKey: 'fixture'
  });
  await UsageEvent.create([
    event(tenantId, routerId, '100','200'), event(tenantId, routerId,'30','40'),
    event(tenantId, otherRouter,'500','1000'), event(otherTenant, routerId,'900','900'),
    event(tenantId, routerId,'1000','1000',new Date('2026-12-26T12:00:00Z')),
  ]);
  const fromDate = new Date('2026-12-28T00:00:00Z');
  const rows = await getRecordedBandwidth({ tenantId: String(tenantId), routerId: String(routerId), fromDate });
  assert.deepEqual(rows, [{ date: fromDate, bytesIn:'130', bytesOut:'240', recordedEvents:2 }]);
  const all = await getRecordedBandwidth({ tenantId, fromDate });
  assert.equal(all[0].bytesIn,'630');
  assert.equal(all[0].bytesOut,'1240');
  assert.deepEqual(await getRecordedBandwidth({ tenantId: new mongoose.Types.ObjectId(), fromDate }), []);
  await assert.rejects(getRecordedBandwidth({tenantId,routerId:'not-an-id',fromDate}), /Invalid usage scope/);
});
