'use strict';

const crypto = require('crypto');
const dgram = require('dgram');
const NetworkAssignment = require('../models/NetworkAssignment');
const Customer = require('../models/customers');
const Plan = require('../models/plan');
const { decryptField } = require('../security/fieldEncryption');

const RADIUS_CODE = Object.freeze({
  DISCONNECT_REQUEST: 40,
  DISCONNECT_ACK: 41,
  DISCONNECT_NAK: 42,
  COA_REQUEST: 43,
  COA_ACK: 44,
  COA_NAK: 45,
});

function timingSafeEquals(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function encodeTlv(type, valueBuf) {
  const buf = Buffer.isBuffer(valueBuf) ? valueBuf : Buffer.from(String(valueBuf), 'utf8');
  const out = Buffer.alloc(2 + buf.length);
  out[0] = type;
  out[1] = 2 + buf.length;
  buf.copy(out, 2);
  return out;
}

function encodeIpv4Attr(type, ip) {
  const parts = String(ip || '').split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    throw new Error(`Invalid IPv4 address for RADIUS attribute: ${ip}`);
  }
  return encodeTlv(type, Buffer.from(parts));
}

function encodeMikrotikVsa(vendorType, strValue) {
  // MikroTik Enterprise ID = 14988, Vendor-Specific Attribute = 26
  const val = Buffer.from(String(strValue), 'utf8');
  const vsaInner = Buffer.alloc(4 + 2 + val.length);
  vsaInner.writeUInt32BE(14988, 0);
  vsaInner[4] = vendorType;
  vsaInner[5] = 2 + val.length;
  val.copy(vsaInner, 6);
  return encodeTlv(26, vsaInner);
}

function buildRadiusCoaPacket({
  code = RADIUS_CODE.DISCONNECT_REQUEST,
  identifier = Math.floor(Math.random() * 255),
  secret,
  username = '',
  framedIp = '',
  rateLimit = '',
  acctSessionId = '',
}) {
  if (!secret) throw new Error('RADIUS shared secret is required.');
  const attrs = [];
  if (username) attrs.push(encodeTlv(1, username)); // User-Name
  if (framedIp) attrs.push(encodeIpv4Attr(8, framedIp)); // Framed-IP-Address
  if (acctSessionId) attrs.push(encodeTlv(44, acctSessionId)); // Acct-Session-Id
  if (rateLimit) attrs.push(encodeMikrotikVsa(8, rateLimit)); // Mikrotik-Rate-Limit

  const attrsBuf = Buffer.concat(attrs);
  const length = 20 + attrsBuf.length;
  const packet = Buffer.alloc(length);
  packet[0] = code;
  packet[1] = identifier & 0xff;
  packet.writeUInt16BE(length, 2);
  // RFC 5176 Request Authenticator = MD5(Code + ID + Length + 16 zero octets + Attributes + Secret)
  packet.fill(0, 4, 20);
  attrsBuf.copy(packet, 20);

  const authHash = crypto
    .createHash('md5')
    .update(packet)
    .update(Buffer.from(String(secret), 'utf8'))
    .digest();
  authHash.copy(packet, 4);

  return { packet, code, identifier: identifier & 0xff, length };
}

function sendRadiusCoaPacket({
  host,
  port = 3799,
  secret,
  action = 'disconnect',
  username = '',
  framedIp = '',
  rateLimit = '',
  acctSessionId = '',
  timeoutMs = 5000,
}) {
  const code = action === 'coa' ? RADIUS_CODE.COA_REQUEST : RADIUS_CODE.DISCONNECT_REQUEST;
  const built = buildRadiusCoaPacket({ code, secret, username, framedIp, rateLimit, acctSessionId });

  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    const timer = setTimeout(() => {
      socket.close();
      reject(Object.assign(new Error(`RADIUS ${action} timed out after ${timeoutMs}ms`), { statusCode: 504 }));
    }, timeoutMs);

    socket.on('error', (err) => {
      clearTimeout(timer);
      socket.close();
      reject(err);
    });

    socket.on('message', (msg) => {
      clearTimeout(timer);
      socket.close();
      const replyCode = msg[0];
      const accepted =
        replyCode === RADIUS_CODE.DISCONNECT_ACK || replyCode === RADIUS_CODE.COA_ACK;
      resolve({
        ok: accepted,
        replyCode,
        action,
        host,
        port,
        username,
      });
    });

    socket.send(built.packet, Number(port) || 3799, host);
  });
}

async function authorizeRadiusUser({ tenantId, username }) {
  const cleanUser = String(username || '').trim();
  if (!cleanUser) {
    return { allowed: false, statusCode: 400, reason: 'Missing username' };
  }

  const assignment = await NetworkAssignment.findOne({
    tenantId,
    username: cleanUser,
    status: { $ne: 'released' },
  })
    .select('+provisioningPassword')
    .lean();

  if (!assignment) {
    return { allowed: false, statusCode: 404, reason: 'Subscriber not found' };
  }

  // A platform-managed RADIUS identity is never exported through the legacy
  // tenant API key path, even while its binding is staged.
  if(await require('../models/ManagedRadiusBinding').exists({tenantId,approvedAssignmentIds:assignment._id,revokedAt:null}))return {allowed:false,statusCode:403,reason:'Use the platform-managed RADIUS gateway'};
  const [customer, plan] = await Promise.all([
    Customer.findOne({ _id: assignment.customerId, tenantId }).lean(),
    assignment.profileId ? Plan.findOne({ _id: assignment.profileId, tenantId }).lean() : null,
  ]);

  if (
    assignment.status === 'suspended' ||
    assignment.desiredState === 'suspended' ||
    assignment.billingState === 'blocked' ||
    assignment.fup?.desired === 'blocked' ||
    customer?.status === 'suspended'
  ) {
    return {
      allowed: false,
      statusCode: 401,
      reason: 'Subscriber access is suspended or blocked.',
    };
  }

  const now = Date.now();
  const expiryMs = customer?.expiryDate ? new Date(customer.expiryDate).getTime() : null;
  if (expiryMs && expiryMs <= now) {
    return {
      allowed: false,
      statusCode: 401,
      reason: 'Subscription has expired.',
    };
  }

  const sessionTimeout = expiryMs ? Math.max(60, Math.floor((expiryMs - now) / 1000)) : 86400;
  let cleartextPassword = '';
  if (assignment.provisioningPassword) {
    try {
      cleartextPassword = decryptField(assignment.provisioningPassword);
    } catch {
      cleartextPassword = assignment.provisioningPassword;
    }
  }

  const rateLimit = plan?.rateLimit || customer?.pppoeConfig?.rateLimit || '';

  return {
    allowed: true,
    statusCode: 200,
    attributes: {
      'control:Cleartext-Password': cleartextPassword,
      ...(rateLimit ? { 'reply:Mikrotik-Rate-Limit': rateLimit } : {}),
      ...(assignment.ipAddress ? { 'reply:Framed-IP-Address': assignment.ipAddress } : {}),
      'reply:Session-Timeout': sessionTimeout,
      'reply:Acct-Interim-Interval': 300,
    },
  };
}

async function authenticateRadiusUser({ tenantId, username, password }) {
  const authz = await authorizeRadiusUser({ tenantId, username });
  if (!authz.allowed) return authz;

  const expected = authz.attributes['control:Cleartext-Password'] || '';
  if (!expected || !timingSafeEquals(expected, password)) {
    return { allowed: false, statusCode: 401, reason: 'Invalid credentials' };
  }

  const replyAttrs = { ...authz.attributes };
  delete replyAttrs['control:Cleartext-Password'];
  return {
    allowed: true,
    statusCode: 200,
    attributes: replyAttrs,
  };
}

module.exports = {
  RADIUS_CODE,
  buildRadiusCoaPacket,
  sendRadiusCoaPacket,
  authorizeRadiusUser,
  authenticateRadiusUser,
};
