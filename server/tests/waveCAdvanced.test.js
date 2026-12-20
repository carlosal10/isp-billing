'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

if (!process.env.DATA_ENCRYPTION_KEY) {
  process.env.DATA_ENCRYPTION_KEY = 'f'.repeat(64);
}

const Tenant = require('../models/Tenant');
const Plan = require('../models/plan');
const Customer = require('../models/customers');
const MikroTikConnection = require('../models/MikrotikConnection');
const NetworkAssignment = require('../models/NetworkAssignment');
const NocIncident = require('../models/NocIncident');
const { encryptField } = require('../security/fieldEncryption');
const {
  RADIUS_CODE,
  buildRadiusCoaPacket,
  authorizeRadiusUser,
  authenticateRadiusUser,
} = require('../services/radiusAaaService');
const {
  pollRouterHealth,
  getRouterMetricsHistory,
  getNetworkGeoTopology,
} = require('../services/networkMonitoringService');
const {
  triggerGenieAcsTask,
  classifyOpticalPower,
  generateOltOnuProvisioningScript,
} = require('../services/acsOltService');

let mongoServer;
let tenant;
let routerDoc;
let plan;

test.before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  tenant = await Tenant.create({ name: 'WaveC Fiber', subdomain: 'wavec' });
  plan = await Plan.create({
    tenantId: tenant._id,
    name: '30Mbps Fiber',
    description: '30M symmetric',
    price: 4500,
    duration: '30 days',
    speed: 30,
    rateLimit: '30M/30M',
  });
  routerDoc = await MikroTikConnection.create({
    tenant: tenant._id,
    name: 'Westlands-Core',
    host: '10.77.0.20',
    port: 8728,
    username: 'api',
    password: 'router-secret-password',
    site: 'Westlands POP',
    location: { lat: -1.267, lng: 36.811, towerName: 'Westlands Mast 1' },
  });
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

test('FreeRADIUS rlm_rest authorize/authenticate and RFC 5176 CoA packet builder work properly', async () => {
  const customer = await Customer.create({
    tenantId: tenant._id,
    name: 'David Kimani',
    accountNumber: 'WC-001',
    connectionType: 'pppoe',
    status: 'active',
    plan: plan._id,
    expiryDate: new Date(Date.now() + 15 * 86400 * 1000),
  });

  await NetworkAssignment.create({
    tenantId: tenant._id,
    customerId: customer._id,
    routerId: routerDoc._id,
    accessType: 'pppoe',
    username: 'david_wc',
    provisioningPassword: encryptField('secret-ppp-pass'),
    ipAddress: '10.200.0.15',
    profileId: plan._id,
    status: 'active',
    desiredState: 'present',
  });

  const authz = await authorizeRadiusUser({ tenantId: tenant._id, username: 'david_wc' });
  assert.equal(authz.allowed, true);
  assert.equal(authz.attributes['control:Cleartext-Password'], 'secret-ppp-pass');
  assert.equal(authz.attributes['reply:Mikrotik-Rate-Limit'], '30M/30M');
  assert.equal(authz.attributes['reply:Framed-IP-Address'], '10.200.0.15');

  const okAuth = await authenticateRadiusUser({
    tenantId: tenant._id,
    username: 'david_wc',
    password: 'secret-ppp-pass',
  });
  assert.equal(okAuth.allowed, true);
  assert.equal(okAuth.attributes['control:Cleartext-Password'], undefined);

  const badAuth = await authenticateRadiusUser({
    tenantId: tenant._id,
    username: 'david_wc',
    password: 'wrong',
  });
  assert.equal(badAuth.allowed, false);
  assert.equal(badAuth.statusCode, 401);

  const coa = buildRadiusCoaPacket({
    code: RADIUS_CODE.COA_REQUEST,
    identifier: 7,
    secret: 'radius-shared-secret',
    username: 'david_wc',
    framedIp: '10.200.0.15',
    rateLimit: '10M/10M',
  });
  assert.equal(coa.packet[0], RADIUS_CODE.COA_REQUEST);
  assert.equal(coa.packet[1], 7);
  assert.equal(coa.packet.readUInt16BE(2), coa.packet.length);
  assert.ok(coa.packet.length > 40);
});

test('pollRouterHealth records telemetry, plots geo topology, and auto-creates NOC incident on outage', async () => {
  const onlineRes = await pollRouterHealth({
    tenantId: tenant._id,
    routerId: routerDoc._id,
    sendCommand: async (path) => {
      if (path === '/system/resource/print') {
        return [{ 'cpu-load': '18', 'total-memory': '1073741824', 'free-memory': '536870912', uptime: '12d4h', version: '7.15' }];
      }
      if (path === '/ppp/active/print') return [{ name: 'david_wc' }];
      if (path === '/ip/hotspot/active/print') return [];
      if (path === '/interface/print') return [{ name: 'ether1', running: 'true', 'rx-byte': '1000', 'tx-byte': '2000' }];
      return [];
    },
  });
  assert.equal(onlineRes.snapshot.status, 'online');
  assert.equal(onlineRes.snapshot.cpuLoadPercent, 18);
  assert.equal(onlineRes.snapshot.activePppoeCount, 1);
  assert.equal(onlineRes.incidentCreated, false);

  const offlineRes = await pollRouterHealth({
    tenantId: tenant._id,
    routerId: routerDoc._id,
    sendCommand: async () => {
      throw new Error('EHOSTUNREACH');
    },
  });
  assert.equal(offlineRes.snapshot.status, 'offline');
  assert.equal(offlineRes.incidentCreated, true);

  const incidents = await NocIncident.find({ tenantId: tenant._id }).lean();
  assert.equal(incidents.length, 1);
  assert.equal(incidents[0].severity, 'critical');

  const history = await getRouterMetricsHistory({ tenantId: tenant._id, routerId: routerDoc._id });
  assert.equal(history.length, 2);

  const topology = await getNetworkGeoTopology({ tenantId: tenant._id });
  assert.equal(topology.nodes.length, 1);
  assert.equal(topology.nodes[0].location.towerName, 'Westlands Mast 1');
});

test('GenieACS TR-069 task dispatcher and Huawei/ZTE/VSOL OLT ONU provisioning + optical signal classifier work', async () => {
  let calledUrl = '';
  const acs = await triggerGenieAcsTask({
    baseUrl: 'https://acs.wavec.local:7557',
    apiKey: 'acs-key',
    deviceId: '00259E-EG8145V5-485754431234',
    taskName: 'reboot',
    httpJson: async (url) => {
      calledUrl = url;
      return { _id: 'task-1', name: 'reboot' };
    },
  });
  assert.equal(acs.provider, 'genieacs_tr069');
  assert.ok(calledUrl.includes('/devices/00259E-EG8145V5-485754431234/tasks'));

  const huawei = generateOltOnuProvisioningScript({
    vendor: 'huawei',
    serialNumber: 'HWTC12345678',
    vlanId: 205,
  });
  assert.ok(huawei.script.includes('ont add'));
  assert.ok(huawei.script.includes('HWTC12345678'));

  const zte = generateOltOnuProvisioningScript({ vendor: 'zte', serialNumber: 'ZTEG87654321' });
  assert.ok(zte.script.includes('interface gpon-olt_'));

  const vsol = generateOltOnuProvisioningScript({ vendor: 'vsol', serialNumber: 'VSOL11223344' });
  assert.ok(vsol.script.includes('service-port vlan'));

  assert.equal(classifyOpticalPower(-18.5).status, 'good');
  assert.equal(classifyOpticalPower(-27.0).status, 'warning');
  assert.equal(classifyOpticalPower(-31.2).status, 'critical');
});
