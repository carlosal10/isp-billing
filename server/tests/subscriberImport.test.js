'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

if (!process.env.DATA_ENCRYPTION_KEY) {
  process.env.DATA_ENCRYPTION_KEY = 'b'.repeat(64);
}

const Tenant = require('../models/Tenant');
const Plan = require('../models/plan');
const MikroTikConnection = require('../models/MikrotikConnection');
const Customer = require('../models/customers');
const NetworkAssignment = require('../models/NetworkAssignment');
const {
  parseCsvText,
  previewMikrotikImport,
  executeMikrotikImport,
  previewCsvImport,
  executeCsvImport,
} = require('../services/subscriberImportService');

let mongoServer;
let tenant;
let routerDoc;
let plan10m;

test.before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  tenant = await Tenant.create({ name: 'Import ISP', subdomain: 'import-isp' });
  plan10m = await Plan.create({
    tenantId: tenant._id,
    name: '10Mbps Home',
    description: '10M residential',
    price: 2500,
    duration: '30 days',
    speed: 10,
    rateLimit: '10M/10M',
  });
  routerDoc = await MikroTikConnection.create({
    tenant: tenant._id,
    name: 'Core-RB5009',
    host: '10.99.0.2',
    port: 8728,
    username: 'api-user',
    password: 'router-secret-password',
  });
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

test('parseCsvText handles quoted commas, BOM, and flexible headers', () => {
  const csv = '\uFEFFName,Phone,Address,Connection Type\r\n"Doe, Jane",254712345678,"Westlands, Apt 4",pppoe\r\n';
  const { records } = parseCsvText(csv);
  assert.equal(records.length, 1);
  assert.equal(records[0].name, 'Doe, Jane');
  assert.equal(records[0].address, 'Westlands, Apt 4');
  assert.equal(records[0].connectiontype, 'pppoe');
});

test('previewMikrotikImport and executeMikrotikImport link PPPoE and leave static import preview-only with zero router writes', async () => {
  const commandsCalled = [];
  const mockSend = async (path) => {
    commandsCalled.push(path);
    if (path === '/ppp/secret/print') {
      return [
        { name: 'alice_pppoe', profile: '10Mbps Home', comment: 'Alice Kamau', disabled: 'false' },
        { name: 'bob_paused', profile: '10Mbps Home', comment: 'Bob Ochieng', disabled: 'true' },
      ];
    }
    if (path === '/ppp/profile/print') {
      return [{ name: '10Mbps Home', 'rate-limit': '10M/10M', 'local-address': '10.0.0.1' }];
    }
    if (path === '/queue/simple/print') {
      return [{ name: 'CyberCafe1', target: '192.168.88.50/32', 'max-limit': '10M/10M', disabled: 'false' }];
    }
    return [];
  };

  const preview = await previewMikrotikImport({
    tenantId: tenant._id,
    routerId: routerDoc._id,
    sendCommand: mockSend,
  });

  assert.deepEqual(commandsCalled.sort(), ['/ppp/profile/print', '/ppp/secret/print', '/queue/simple/print']);
  assert.equal(preview.summary.pppoeNew, 2);
  assert.equal(preview.summary.staticNew, 1);
  assert.equal(preview.pppoe[0].suggestedPlanId, String(plan10m._id));

  const commit = await executeMikrotikImport({
    tenantId: tenant._id,
    routerId: routerDoc._id,
    items: [...preview.pppoe, ...preview.staticQueues],
    defaultPlanId: plan10m._id,
  });

  assert.equal(commit.importedCount, 2);
  assert.equal(commit.skippedCount, 0);
  assert.equal(commit.errorCount, 1);

  const assignments = await NetworkAssignment.find({ tenantId: tenant._id }).lean();
  assert.equal(assignments.length, 2);
  assert.ok(assignments.every((a) => a.provisioningMode === 'link'));
  const bobAssignment = assignments.find((a) => a.username === 'bob_paused');
  assert.equal(bobAssignment.status, 'suspended');

  // Re-running skips the two linked PPPoE rows; static stays preview-only.
  const secondCommit = await executeMikrotikImport({
    tenantId: tenant._id,
    routerId: routerDoc._id,
    items: [...preview.pppoe, ...preview.staticQueues],
  });
  assert.equal(secondCommit.importedCount, 0);
  assert.equal(secondCommit.skippedCount, 2);
  assert.equal(secondCommit.errorCount,1);
});

test('previewCsvImport validates rows and executeCsvImport imports valid subscribers', async () => {
  const csvText = [
    'name,phone,accountNumber,connectionType,username,ipAddress,plan,status',
    'Grace Wambui,254700112233,CSV-001,pppoe,grace_ppp,,10Mbps Home,active',
    'Bad Static,254700112244,CSV-002,static,,not-an-ip,10Mbps Home,active',
    'Duplicate Row,254700112255,CSV-001,pppoe,dup_ppp,,10Mbps Home,active',
  ].join('\n');

  const preview = await previewCsvImport({ tenantId: tenant._id, csvText });
  assert.equal(preview.summary.total, 3);
  assert.equal(preview.summary.valid, 1);
  assert.equal(preview.summary.invalid, 1);
  assert.equal(preview.summary.duplicates, 1);

  const result = await executeCsvImport({
    tenantId: tenant._id,
    csvText,
    routerId: routerDoc._id,
    defaultPlanId: plan10m._id,
  });
  assert.equal(result.importedCount, 1);
  assert.equal(result.skippedCount, 1);
  assert.equal(result.errorCount, 1);

  const created = await Customer.findOne({ tenantId: tenant._id, accountNumber: 'CSV-001' }).lean();
  assert.ok(created);
  assert.equal(created.name, 'Grace Wambui');
});
