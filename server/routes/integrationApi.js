'use strict';

const express = require('express');
const { apiKeyAuth, requireApiKeyScope } = require('../middleware/apiKey');
const {
  createIntegrationSupportTicket,
  getIntegrationCustomer,
  getIntegrationInvoice,
  listIntegrationCustomers,
  listIntegrationInvoices,
  listIntegrationPayments,
} = require('../services/integrationApiService');

const router = express.Router();

function apiKeyActor(req) {
  const key = req.apiKey || {};
  return {
    id: key.prefix ? `api-key:${key.prefix}` : `api-key:${key._id || 'unknown'}`,
    role: 'api-key',
  };
}

function serializeApiKeyContext(apiKey) {
  return {
    id: String(apiKey?._id || ''),
    label: apiKey?.label || null,
    prefix: apiKey?.prefix || null,
    scopes: Array.isArray(apiKey?.scopes) ? apiKey.scopes : [],
    expiresAt: apiKey?.expiresAt || null,
    lastUsedAt: apiKey?.lastUsedAt || null,
  };
}

function handleRouteError(res, err, fallbackMessage) {
  const status = err?.statusCode || 500;
  if (status >= 500) {
    console.error('[integration-api] route error:', err);
  }
  return res.status(status).json({ error: err?.message || fallbackMessage });
}

router.use(apiKeyAuth);

router.get('/v1/network/fup-policy', requireApiKeyScope('network:fup'), async (req, res) => {
  try { res.json(await require('../services/radiusFupService').radiusPolicy(req.tenantId, req.query.routerId, req.query.username)); }
  catch (error) { res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Policy lookup failed' }); }
});
router.post('/v1/network/fup-policy/acknowledge', requireApiKeyScope('network:fup'), async (req, res) => {
  if (req.body.authorizationVerified !== true) return res.status(400).json({ error: 'Confirm the policy is enforced by RADIUS authorization' });
  try { res.json(await require('../services/radiusFupService').acknowledgeRadiusPolicy(req.tenantId, req.body.assignmentId, req.body.generation)); }
  catch (error) { res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Policy acknowledgment failed' }); }
});

const accountingLimiter = require('express-rate-limit')({ windowMs: 60000, limit: 600, keyGenerator: req => String(req.apiKey._id), standardHeaders: true, legacyHeaders: false });
router.post('/v1/network/accounting', requireApiKeyScope('network:accounting'), accountingLimiter, async (req, res) => {
  try {
    const result = await require('../services/radiusAccountingService').ingestAccounting(req.tenantId, req.body, req.apiKey._id);
    res.json({ ok: true, ...result });
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Accounting could not be stored. Retry this snapshot.' });
  }
});

const wireguardSyncLimiter = require('express-rate-limit')({ windowMs: 60000, limit: 120, keyGenerator: req => String(req.apiKey._id), standardHeaders: true, legacyHeaders: false });
router.get('/v1/network/wireguard/config', requireApiKeyScope('network:wireguard'), wireguardSyncLimiter, async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const agent = req.headers['x-wireguard-agent'] || req.apiKey?.label || `api-key:${req.apiKey?.prefix || 'unknown'}`;
    const rendered = await require('../services/wireguardService').renderTenantHubConfig(req.tenantId, { agentLabel: String(agent) });
    res.json({ ok: true, ...rendered });
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Unable to load WireGuard gateway config.' });
  }
});
router.post('/v1/network/wireguard/status', requireApiKeyScope('network:wireguard'), wireguardSyncLimiter, async (req, res) => {
  try {
    const agent = req.headers['x-wireguard-agent'] || req.apiKey?.label || `api-key:${req.apiKey?.prefix || 'unknown'}`;
    const result = await require('../services/wireguardService').ingestGatewayStatus(req.tenantId, req.body || {}, String(agent));
    res.json({ ok: true, ...result });
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Unable to record WireGuard status.' });
  }
});

router.get('/v1/health', (req, res) => {
  res.json({
    ok: true,
    version: 'v1',
    tenantId: String(req.tenantId || ''),
    apiKey: serializeApiKeyContext(req.apiKey),
  });
});

router.get('/v1/customers', requireApiKeyScope('customers:read'), async (req, res) => {
  try {
    const customers = await listIntegrationCustomers(req.tenantId, {
      q: req.query.q,
      status: req.query.status,
      limit: req.query.limit,
    });
    res.json({ data: customers });
  } catch (err) {
    handleRouteError(res, err, 'Failed to fetch customers');
  }
});

router.get('/v1/customers/:id', requireApiKeyScope('customers:read'), async (req, res) => {
  try {
    const customer = await getIntegrationCustomer(req.tenantId, req.params.id);
    res.json({ data: customer });
  } catch (err) {
    handleRouteError(res, err, 'Failed to fetch customer');
  }
});

router.get('/v1/invoices', requireApiKeyScope('invoices:read'), async (req, res) => {
  try {
    const invoices = await listIntegrationInvoices(req.tenantId, {
      customerId: req.query.customerId,
      status: req.query.status,
      limit: req.query.limit,
    });
    res.json({ data: invoices });
  } catch (err) {
    handleRouteError(res, err, 'Failed to fetch invoices');
  }
});

router.get('/v1/invoices/:id', requireApiKeyScope('invoices:read'), async (req, res) => {
  try {
    const invoice = await getIntegrationInvoice(req.tenantId, req.params.id);
    res.json({ data: invoice });
  } catch (err) {
    handleRouteError(res, err, 'Failed to fetch invoice');
  }
});

router.get('/v1/payments', requireApiKeyScope('payments:read'), async (req, res) => {
  try {
    const payments = await listIntegrationPayments(req.tenantId, {
      limit: req.query.limit,
    });
    res.json({ data: payments });
  } catch (err) {
    handleRouteError(res, err, 'Failed to fetch payments');
  }
});

router.post('/v1/support/tickets', requireApiKeyScope('support:write'), async (req, res) => {
  try {
    const ticket = await createIntegrationSupportTicket(req.tenantId, req.body || {}, apiKeyActor(req));
    res.status(201).json({ data: ticket });
  } catch (err) {
    handleRouteError(res, err, 'Failed to create support ticket');
  }
});

const {
  authorizeRadiusUser,
  authenticateRadiusUser,
} = require('../services/radiusAaaService');

router.post('/v1/radius/authorize', requireApiKeyScope('network:radius'), async (req, res) => {
  try {
    const username = req.body?.username || req.body?.['User-Name'] || req.query.username;
    const result = await authorizeRadiusUser({ tenantId: req.tenantId, username });
    if (!result.allowed) {
      return res.status(result.statusCode || 401).json({ error: result.reason });
    }
    return res.status(200).json(result.attributes);
  } catch (err) {
    return handleRouteError(res, err, 'RADIUS authorization failed');
  }
});

router.post('/v1/radius/authenticate', requireApiKeyScope('network:radius'), async (req, res) => {
  try {
    const username = req.body?.username || req.body?.['User-Name'];
    const password = req.body?.password || req.body?.['User-Password'];
    const result = await authenticateRadiusUser({ tenantId: req.tenantId, username, password });
    if (!result.allowed) {
      return res.status(result.statusCode || 401).json({ error: result.reason });
    }
    return res.status(200).json(result.attributes);
  } catch (err) {
    return handleRouteError(res, err, 'RADIUS authentication failed');
  }
});

module.exports = router;
