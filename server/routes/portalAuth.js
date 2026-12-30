'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const Customer = require('../models/customers');
const Tenant = require('../models/Tenant');
const requirePortalAuth = require('../middleware/requirePortalAuth');
const {
  normalizePortalAccountNumber,
  normalizePortalTenantLookup,
  resolvePortalLoginMethod, portalIdentityAvailable, portalSessionVersion, portalVersionFilter,
} = require('../services/customerPortalIdentity');
const { getPortalCustomer } = require('../services/customerPortalService');
const { signCustomerPortalAccessToken } = require('../utils/jwt');
const { portalLoginLimiter,portalChallengeLimiter,portalChallengeCompleteLimiter } = require('../middleware/riskRateLimits');
const { issuePortalChallenge, completePortalChallenge } = require('../services/portalChallengeService');

const router = express.Router();

const validIdentifier = value => typeof value === 'string' && value.trim().length > 0 &&
  value.length <= 120 && !/[\u0000-\u001f\u007f]/.test(value);

const LoginSchema = z
  .object({
    tenantName: z.string().refine(validIdentifier),
    accountNumber: z.string().refine(validIdentifier),
    credential: z.string().max(120).optional(),
    pin: z.string().max(8).optional(),
  })
  .refine((value) => value.credential || value.pin, {
    message: 'credential or pin is required',
    path: ['credential'],
  });

function exactMatchRegex(value) {
  const safe = String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${safe}$`, 'i');
}

async function resolvePortalCustomer({ tenantName, accountNumber }) {
  const tenantLookup = normalizePortalTenantLookup(tenantName);
  const normalizedAccountNumber = normalizePortalAccountNumber(accountNumber);
  const tenants = await Tenant.find({
    $or: [
      { name: exactMatchRegex(tenantLookup) },
      { subdomain: exactMatchRegex(tenantLookup) },
    ],
  }).select('_id name').limit(2).maxTimeMS(5000).lean();
  // Case-insensitive names/subdomains may collide. Never choose arbitrarily.
  if (tenants.length !== 1) return { tenant: null, customer: null };
  const tenant = tenants[0];

  const customers = await Customer.find({
    tenantId: tenant._id,
    accountNumber: exactMatchRegex(normalizedAccountNumber),
  }).select('_id tenantId phone status privacyProfile.isAnonymized portalProfile.pinHash portalProfile.isEnabled portalProfile.sessionVersion').limit(2).maxTimeMS(5000).lean();

  return { tenant, customer: customers.length === 1 ? customers[0] : null };
}

router.post('/challenge', portalChallengeLimiter, async (req, res) => {
  try {
    const { tenantName, accountNumber } = req.body || {};
    if (!validIdentifier(tenantName) || !validIdentifier(accountNumber)) {
      return res.status(400).json({ ok: false, error: 'Workspace and account number are required' });
    }
    return res.json(await issuePortalChallenge(await resolvePortalCustomer({ tenantName, accountNumber })));
  } catch { return res.status(503).json({ ok: false, error: 'Verification is temporarily unavailable' }); }
});

router.post('/challenge/complete', portalChallengeCompleteLimiter, async (req, res) => {
  try { return res.json(await completePortalChallenge(req.body || {})); }
  catch (err) { return res.status(err.statusCode || 503).json({ ok: false, error: err.statusCode ? err.message : 'Verification is temporarily unavailable' }); }
});

router.post('/login', portalLoginLimiter, async (req, res) => {
  try {
    const parsed = LoginSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Invalid payload' });
    }

    const { tenantName, accountNumber, credential, pin } = parsed.data;
    const { tenant, customer } = await resolvePortalCustomer({ tenantName, accountNumber });
    if (!tenant || !portalIdentityAvailable(customer) || portalSessionVersion(customer) === null) {
      return res.status(401).json({ ok: false, error: 'Invalid portal credentials' });
    }

    const loginMethod = await resolvePortalLoginMethod(
      customer,
      { credential, pin },
      { comparePin: bcrypt.compare }
    );
    if (!loginMethod) {
      return res.status(401).json({ ok: false, error: 'Invalid portal credentials' });
    }

    // Sign only the epoch whose PIN was verified, not a newer credential.
    const verifiedVersion = portalSessionVersion(customer);
    const hydratedCustomer = await getPortalCustomer(String(tenant._id), String(customer._id)).catch(err => {
      if (err?.statusCode === 404) return null;
      throw err;
    });
    if (!portalIdentityAvailable(hydratedCustomer) || portalSessionVersion(hydratedCustomer) !== verifiedVersion ||
      hydratedCustomer.portalProfile?.pinHash !== customer.portalProfile?.pinHash) {
      return res.status(401).json({ ok: false, error: 'Invalid portal credentials' });
    }
    const token = signCustomerPortalAccessToken({ tenant, customer: { ...hydratedCustomer, portalProfile: { ...hydratedCustomer.portalProfile, sessionVersion: verifiedVersion } } });

    await Customer.updateOne(
      { _id: customer._id, tenantId: tenant._id, ...portalVersionFilter(verifiedVersion),
        'portalProfile.pinHash': customer.portalProfile.pinHash },
      {
        $set: {
          'portalProfile.lastLoginAt': new Date(),
          'portalProfile.lastLoginMethod': loginMethod,
          'portalProfile.lastSeenAt': new Date(),
        },
      }
    ).catch(() => null);

    return res.json({
      ok: true,
      token,
      user: {
        id: String(hydratedCustomer._id),
        displayName: hydratedCustomer.name || hydratedCustomer.accountNumber || 'Customer',
        email: hydratedCustomer.email || null,
        phone: hydratedCustomer.phone || null,
        accountNumber: hydratedCustomer.accountNumber || null,
        tenantName: tenant.name || null,
        role: 'customer',
      },
    });
  } catch (err) {
    console.error('portal login error:', err?.name || 'Error');
    return res.status(500).json({ ok: false, error: 'Server error' });
  }
});

router.get('/verify', requirePortalAuth, async (req, res) => {
  try {
    const customer = await getPortalCustomer(req.tenantId, req.portalCustomerId);
    await Customer.updateOne(
      { _id: customer._id, tenantId: req.tenantId },
      { $set: { 'portalProfile.lastSeenAt': new Date() } }
    ).catch(() => null);

    return res.json({
      ok: true,
      user: {
        id: String(customer._id),
        displayName: customer.name || customer.accountNumber || 'Customer',
        email: customer.email || null,
        phone: customer.phone || null,
        accountNumber: customer.accountNumber || null,
        tenantName: req.user?.tenantName || null,
        role: 'customer',
      },
    });
  } catch (err) {
    return res.status(err?.statusCode || 401).json({ ok: false, error: err?.message || 'Invalid portal session' });
  }
});

router.post('/logout', requirePortalAuth, async (req, res) => {
  await Customer.updateOne({ _id: req.portalCustomerId, tenantId: req.tenantId }, { $inc: { 'portalProfile.sessionVersion': 1 } });
  return res.json({ ok: true });
});

module.exports = router;
