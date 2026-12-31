'use strict';

const Customer = require('../models/customers');
const NetworkAssignment = require('../models/NetworkAssignment');
const Plan = require('../models/plan');
const MikroTikConnection = require('../models/MikrotikConnection');
const manager = require('../utils/mikrotikConnectionManager');

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function isRouterDisabled(row) {
  return ['yes', 'true', '1'].includes(String(row?.disabled || '').toLowerCase());
}

function extractIpv4(target) {
  const raw = String(target || '').split(',')[0].trim();
  const ip = raw.split('/')[0].trim();
  return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip) ? ip : '';
}

function sanitizeAccountNumber(seed, fallbackPrefix = 'IMP') {
  const cleaned = String(seed || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 24);
  return cleaned || `${fallbackPrefix}-${Date.now().toString(36).toUpperCase()}`;
}

function parseCsvText(csvText = '') {
  const text = String(csvText || '').replace(/^\uFEFF/, '');
  const rows = [];
  let current = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      current.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && next === '\n') i += 1;
      current.push(field.trim());
      field = '';
      if (current.some((cell) => cell !== '')) {
        rows.push(current);
      }
      current = [];
    } else {
      field += ch;
    }
  }
  current.push(field.trim());
  if (current.some((cell) => cell !== '')) {
    rows.push(current);
  }
  if (!rows.length) return { headers: [], records: [] };

  const headers = rows[0].map((h) =>
    String(h || '')
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, '')
  );

  const records = rows.slice(1).map((cols, idx) => {
    const obj = { _rowNumber: idx + 2 };
    headers.forEach((h, i) => {
      if (h) obj[h] = cols[i] !== undefined ? String(cols[i]).trim() : '';
    });
    return obj;
  });

  return { headers, records };
}

function pickField(record, aliases = []) {
  for (const alias of aliases) {
    const val = record[alias];
    if (val !== undefined && val !== '') return val;
  }
  return '';
}

function matchPlanByNameOrRate(plans, profileName, rateLimit) {
  const normProfile = String(profileName || '').trim().toLowerCase();
  const normRate = String(rateLimit || '').trim().toLowerCase();
  if (normProfile) {
    const exact = plans.find((p) => String(p.name || '').trim().toLowerCase() === normProfile);
    if (exact) return exact;
    const partial = plans.find((p) => String(p.name || '').trim().toLowerCase().includes(normProfile));
    if (partial) return partial;
  }
  if (normRate) {
    const byRate = plans.find((p) => String(p.rateLimit || '').trim().toLowerCase() === normRate);
    if (byRate) return byRate;
  }
  return null;
}

async function previewMikrotikImport({
  tenantId,
  routerId,
  sendCommand = (...args) => manager.sendCommand(...args),
}) {
  const router = await MikroTikConnection.findOne({ _id: routerId, tenant: tenantId }).lean();
  if (!router) throw httpError(404, 'MikroTik router not found.');

  const ctx = {
    tenantId: String(tenantId),
    serverId: String(router._id),
    timeoutMs: 12000,
    retryCount: 0,
  };

  const [secretsRaw, profilesRaw, queuesRaw, existingCustomers, existingAssignments, plans] =
    await Promise.all([
      sendCommand('/ppp/secret/print', [], ctx).catch(() => []),
      sendCommand('/ppp/profile/print', [], ctx).catch(() => []),
      sendCommand('/queue/simple/print', [], ctx).catch(() => []),
      Customer.find({ tenantId }).select('accountNumber name staticConfig.ip').lean(),
      NetworkAssignment.find({ tenantId, status: { $ne: 'released' } })
        .select('username ipAddress accessType routerId')
        .lean(),
      Plan.find({ tenantId }).lean(),
    ]);

  const existingAccounts = new Set(
    existingCustomers.map((c) => String(c.accountNumber || '').toUpperCase()).filter(Boolean)
  );
  const existingIps = new Set([
    ...existingCustomers.map((c) => c.staticConfig?.ip).filter(Boolean),
    ...existingAssignments.map((a) => a.ipAddress).filter(Boolean),
  ]);
  const existingUsernames = new Set(
    existingAssignments.map((a) => String(a.username || '').toLowerCase()).filter(Boolean)
  );

  const profileMap = new Map(
    (Array.isArray(profilesRaw) ? profilesRaw : []).map((p) => [p.name, p])
  );

  const pppoe = (Array.isArray(secretsRaw) ? secretsRaw : [])
    .filter((s) => s && s.name)
    .map((s) => {
      const username = String(s.name).trim();
      const accountNumber = sanitizeAccountNumber(username, 'PPP');
      const profileObj = profileMap.get(s.profile) || null;
      const rateLimit = profileObj?.['rate-limit'] || '';
      const suggestedPlan = matchPlanByNameOrRate(plans, s.profile, rateLimit);
      const duplicate =
        existingUsernames.has(username.toLowerCase()) ||
        existingAccounts.has(accountNumber.toUpperCase());

      return {
        source: 'mikrotik_pppoe',
        accessType: 'pppoe',
        username,
        accountNumber,
        name: String(s.comment || username).trim(),
        pppProfile: s.profile || 'default',
        rateLimit,
        localAddress: s['local-address'] || profileObj?.['local-address'] || '',
        remoteAddress: s['remote-address'] || '',
        disabled: isRouterDisabled(s),
        originalComment: s.comment || '',
        suggestedPlanId: suggestedPlan ? String(suggestedPlan._id) : null,
        suggestedPlanName: suggestedPlan?.name || null,
        duplicate,
      };
    });

  const staticQueues = (Array.isArray(queuesRaw) ? queuesRaw : [])
    .filter((q) => q && q.target)
    .map((q) => {
      const ipAddress = extractIpv4(q.target);
      if (!ipAddress) return null;
      const name = String(q.name || ipAddress).trim();
      const accountNumber = sanitizeAccountNumber(name, 'STA');
      const rateLimit = q['max-limit'] || '';
      const suggestedPlan = matchPlanByNameOrRate(plans, name, rateLimit);
      const duplicate =
        existingIps.has(ipAddress) || existingAccounts.has(accountNumber.toUpperCase());

      return {
        source: 'mikrotik_static',
        accessType: 'static',
        name,
        accountNumber,
        ipAddress,
        rateLimit,
        disabled: isRouterDisabled(q),
        originalComment: q.comment || '',
        suggestedPlanId: suggestedPlan ? String(suggestedPlan._id) : null,
        suggestedPlanName: suggestedPlan?.name || null,
        duplicate,
      };
    })
    .filter(Boolean);

  return {
    router: {
      _id: router._id,
      name: router.name || router.host,
      host: router.host,
    },
    profiles: (Array.isArray(profilesRaw) ? profilesRaw : []).map((p) => ({
      name: p.name,
      rateLimit: p['rate-limit'] || '',
      localAddress: p['local-address'] || '',
    })),
    pppoe,
    staticQueues,
    summary: {
      pppoeTotal: pppoe.length,
      pppoeNew: pppoe.filter((i) => !i.duplicate).length,
      staticTotal: staticQueues.length,
      staticNew: staticQueues.filter((i) => !i.duplicate).length,
    },
  };
}

async function executeMikrotikImport({
  tenantId,
  routerId,
  items = [],
  defaultPlanId = null,
  defaultExpiryDays = 30,
}) {
  const router = await MikroTikConnection.findOne({ _id: routerId, tenant: tenantId }).lean();
  if (!router) throw httpError(404, 'MikroTik router not found.');
  if (!Array.isArray(items) || !items.length) {
    throw httpError(400, 'Select at least one subscriber to import.');
  }

  const expiryDays = Math.max(1, Number(defaultExpiryDays) || 30);
  const defaultExpiry = new Date(Date.now() + expiryDays * 86400 * 1000);
  const imported = [];
  const skipped = [];
  const errors = [];

  for (const item of items) {
    try {
      const accessType = item.accessType === 'static' ? 'static' : 'pppoe';
      if(accessType==='static'){errors.push({accountNumber:item.accountNumber,error:'Static import is preview-only. Create a billing customer and reserve/review the exact existing static service.'});continue;}
      const accountNumber = sanitizeAccountNumber(
        item.accountNumber || item.username || item.ipAddress || item.name
      );
      const username = accessType === 'pppoe' ? String(item.username || '').trim() : null;
      const ipAddress = accessType === 'static' ? extractIpv4(item.ipAddress) : null;

      if (accessType === 'pppoe' && !username) {
        errors.push({ item, error: 'PPPoE subscriber missing username.' });
        continue;
      }
      if (accessType === 'static' && !ipAddress) {
        errors.push({ item, error: 'Static subscriber missing valid IPv4 address.' });
        continue;
      }

      const existingCustomer = await Customer.findOne({
        tenantId,
        $or: [
          { accountNumber },
          ...(ipAddress ? [{ 'staticConfig.ip': ipAddress }] : []),
        ],
      }).lean();

      if (existingCustomer) {
        skipped.push({ accountNumber, reason: 'Customer already exists' });
        continue;
      }

      const existingAssignment = await NetworkAssignment.findOne({
        tenantId,
        status: { $ne: 'released' },
        $or: [
          ...(username ? [{ username, accessType: 'pppoe' }] : []),
          ...(ipAddress ? [{ ipAddress, routerId: router._id }] : []),
        ],
      }).lean();

      if (existingAssignment) {
        skipped.push({ accountNumber, reason: 'Network assignment already linked' });
        continue;
      }

      const planId = item.planId || item.suggestedPlanId || defaultPlanId || undefined;
      const disabled = Boolean(item.disabled);

      const customer = await Customer.create({
        tenantId,
        name: String(item.name || username || ipAddress).trim(),
        phone: String(item.phone || '').trim() || undefined,
        email: String(item.email || '').trim() || undefined,
        address: String(item.address || '').trim() || undefined,
        accountNumber,
        plan: planId,
        connectionType: accessType,
        status: disabled ? 'suspended' : 'active',
        expiryDate: item.expiryDate ? new Date(item.expiryDate) : defaultExpiry,
        routerIp: router.host || null,
        pppoeConfig:
          accessType === 'pppoe'
            ? {
                profile: item.pppProfile || 'default',
                localAddress: item.localAddress || undefined,
                rateLimit: item.rateLimit || undefined,
              }
            : undefined,
        staticConfig:
          accessType === 'static'
            ? {
                ip: ipAddress,
              }
            : undefined,
      });

      const assignment = await NetworkAssignment.create({
        tenantId,
        customerId: customer._id,
        routerId: router._id,
        accessType,
        provisioningMode: 'link',
        linkedAccount: {
          routerId: String(router._id),
          originalComment: String(item.originalComment || ''),
        },
        pppProfile: accessType === 'pppoe' ? item.pppProfile || 'default' : null,
        username,
        ipAddress,
        profileId: planId || null,
        status: disabled ? 'suspended' : 'active',
        desiredState: disabled ? 'suspended' : 'present',
        observedState: disabled ? 'suspended' : 'present',
        lastSynchronizedAt: new Date(),
      });

      imported.push({
        customerId: customer._id,
        assignmentId: assignment._id,
        accountNumber: customer.accountNumber,
        name: customer.name,
        accessType,
      });
    } catch (err) {
      errors.push({
        accountNumber: item.accountNumber || item.username || item.name,
        error: err?.message || 'Import failed',
      });
    }
  }

  return {
    importedCount: imported.length,
    skippedCount: skipped.length,
    errorCount: errors.length,
    imported,
    skipped,
    errors,
  };
}

async function previewCsvImport({ tenantId, csvText }) {
  const { records } = parseCsvText(csvText);
  if (!records.length) {
    throw httpError(400, 'CSV file has no subscriber rows.');
  }

  const [existingCustomers, plans] = await Promise.all([
    Customer.find({ tenantId }).select('accountNumber staticConfig.ip').lean(),
    Plan.find({ tenantId }).lean(),
  ]);

  const existingAccounts = new Set(
    existingCustomers.map((c) => String(c.accountNumber || '').toUpperCase()).filter(Boolean)
  );
  const existingIps = new Set(
    existingCustomers.map((c) => c.staticConfig?.ip).filter(Boolean)
  );
  const seenAccounts = new Set();

  const rows = records.map((rec) => {
    const errors = [];
    const name = pickField(rec, ['name', 'fullname', 'customername', 'subscriber']);
    const phone = pickField(rec, ['phone', 'phonenumber', 'mobile', 'msisdn']);
    const email = pickField(rec, ['email', 'emailaddress']);
    const address = pickField(rec, ['address', 'location', 'estate']);
    const rawConn = pickField(rec, ['connectiontype', 'type', 'service']).toLowerCase();
    const connectionType = ['pppoe', 'static', 'hotspot'].includes(rawConn) ? rawConn : 'pppoe';
    const username = pickField(rec, ['username', 'pppoeuser', 'pppoeusername']);
    const ipRaw = pickField(rec, ['ip', 'ipaddress', 'staticip']);
    const ipAddress = ipRaw ? extractIpv4(ipRaw) : '';
    const rawAccount = pickField(rec, ['accountnumber', 'account', 'accno']) || username || name;
    const accountNumber = sanitizeAccountNumber(rawAccount, 'CSV');
    const planName = pickField(rec, ['plan', 'planname', 'package']);
    const profile = pickField(rec, ['profile', 'pppprofile']);
    const expiryRaw = pickField(rec, ['expirydate', 'expiry', 'expiresat']);
    const statusRaw = pickField(rec, ['status']).toLowerCase();
    const status = statusRaw === 'suspended' ? 'suspended' : 'active';

    if (!name) errors.push('Missing customer name');
    if (ipRaw && !ipAddress) errors.push(`Invalid IPv4 address "${ipRaw}"`);
    if (connectionType === 'static' && !ipAddress) errors.push('Static connection requires an IPv4 address');

    let expiryDate = null;
    if (expiryRaw) {
      const parsed = new Date(expiryRaw);
      if (Number.isNaN(parsed.getTime())) {
        errors.push(`Invalid expiryDate "${expiryRaw}"`);
      } else {
        expiryDate = parsed.toISOString();
      }
    }

    const matchedPlan = matchPlanByNameOrRate(plans, planName || profile, '');
    const duplicate =
      existingAccounts.has(accountNumber.toUpperCase()) ||
      seenAccounts.has(accountNumber.toUpperCase()) ||
      (ipAddress && existingIps.has(ipAddress));

    if (!duplicate) seenAccounts.add(accountNumber.toUpperCase());

    return {
      rowNumber: rec._rowNumber,
      name,
      phone,
      email,
      address,
      accountNumber,
      connectionType,
      username: username || (connectionType === 'pppoe' ? accountNumber.toLowerCase() : ''),
      ipAddress,
      pppProfile: profile || matchedPlan?.name || '',
      planName,
      matchedPlanId: matchedPlan ? String(matchedPlan._id) : null,
      matchedPlanName: matchedPlan?.name || null,
      expiryDate,
      status,
      duplicate,
      valid: errors.length === 0 && !duplicate,
      errors,
    };
  });

  return {
    rows,
    summary: {
      total: rows.length,
      valid: rows.filter((r) => r.valid).length,
      duplicates: rows.filter((r) => r.duplicate).length,
      invalid: rows.filter((r) => r.errors.length > 0).length,
    },
  };
}

async function executeCsvImport({
  tenantId,
  csvText,
  routerId = null,
  defaultPlanId = null,
  defaultExpiryDays = 30,
}) {
  const preview = await previewCsvImport({ tenantId, csvText });
  const expiryDays = Math.max(1, Number(defaultExpiryDays) || 30);
  const fallbackExpiry = new Date(Date.now() + expiryDays * 86400 * 1000);

  let router = null;
  if (routerId) {
    router = await MikroTikConnection.findOne({ _id: routerId, tenant: tenantId }).lean();
  }

  const imported = [];
  const skipped = [];
  const errors = [];

  for (const row of preview.rows) {
    if (row.errors.length > 0) {
      errors.push({ rowNumber: row.rowNumber, accountNumber: row.accountNumber, error: row.errors.join('; ') });
      continue;
    }
    if (row.duplicate) {
      skipped.push({ rowNumber: row.rowNumber, accountNumber: row.accountNumber, reason: 'Duplicate account or IP' });
      continue;
    }

    if(row.connectionType==='static'){errors.push({rowNumber:row.rowNumber,accountNumber:row.accountNumber,error:'Static import is preview-only. Create a billing customer and reserve/review the exact existing static service.'});continue;}
    try {
      const planId = row.matchedPlanId || defaultPlanId || undefined;
      const customer = await Customer.create({
        tenantId,
        name: row.name,
        phone: row.phone || undefined,
        email: row.email || undefined,
        address: row.address || undefined,
        accountNumber: row.accountNumber,
        plan: planId,
        connectionType: row.connectionType,
        status: row.status,
        expiryDate: row.expiryDate ? new Date(row.expiryDate) : fallbackExpiry,
        routerIp: router?.host || null,
        pppoeConfig:
          row.connectionType === 'pppoe'
            ? { profile: row.pppProfile || 'default' }
            : undefined,
        staticConfig:
          row.connectionType === 'static' && row.ipAddress
            ? { ip: row.ipAddress }
            : undefined,
      });

      let assignmentId = null;
      if (router) {
        const assignment = await NetworkAssignment.create({
          tenantId,
          customerId: customer._id,
          routerId: router._id,
          accessType: row.connectionType,
          provisioningMode: 'link',
          linkedAccount: { routerId: String(router._id), originalComment: 'csv-import' },
          pppProfile: row.connectionType === 'pppoe' ? row.pppProfile || 'default' : null,
          username: row.connectionType === 'pppoe' ? row.username : null,
          ipAddress: row.connectionType === 'static' ? row.ipAddress : null,
          profileId: planId || null,
          status: row.status === 'suspended' ? 'suspended' : 'active',
          desiredState: row.status === 'suspended' ? 'suspended' : 'present',
          observedState: row.status === 'suspended' ? 'suspended' : 'present',
          lastSynchronizedAt: new Date(),
        });
        assignmentId = assignment._id;
      }

      imported.push({
        rowNumber: row.rowNumber,
        customerId: customer._id,
        assignmentId,
        accountNumber: customer.accountNumber,
        name: customer.name,
      });
    } catch (err) {
      errors.push({
        rowNumber: row.rowNumber,
        accountNumber: row.accountNumber,
        error: err?.message || 'Failed to save subscriber',
      });
    }
  }

  return {
    importedCount: imported.length,
    skippedCount: skipped.length,
    errorCount: errors.length,
    imported,
    skipped,
    errors,
  };
}

const CSV_TEMPLATE = [
  'name,phone,email,address,accountNumber,connectionType,username,ipAddress,plan,profile,expiryDate,status',
  'Jane Wanjiku,254712345678,jane@example.com,Westlands Apt 4B,ACC-1001,pppoe,jane_pppoe,,10Mbps Home,10M-Profile,2027-01-31,active',
  'Apex Cyber Cafe,254722111222,ops@apex.co.ke,Moi Avenue,ACC-1002,static,,192.168.88.50,20Mbps Biz,,2027-01-31,active',
].join('\n');

module.exports = {
  parseCsvText,
  previewMikrotikImport,
  executeMikrotikImport,
  previewCsvImport,
  executeCsvImport,
  CSV_TEMPLATE,
};
