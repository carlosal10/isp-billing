'use strict';

const express = require('express');
const requireRole = require('../middleware/requireRole');
const wireguardService = require('../services/wireguardService');

const router = express.Router();

router.use(requireRole('owner', 'admin'));

function handleError(res, error, fallback) {
  if (error?.code === 11000) {
    return res.status(409).json({
      ok: false,
      error: 'A WireGuard peer with this name, tunnel IP, or public key already exists.',
    });
  }
  const status = error?.statusCode || (['ValidationError', 'CastError'].includes(error?.name) ? 400 : 500);
  if (status >= 500) {
    console.error('[wireguard] route error:', error);
  }
  return res.status(status).json({
    ok: false,
    error: status < 500 ? error.message : fallback,
  });
}

router.get('/hub', async (req, res) => {
  try {
    const hub = await wireguardService.getHub(req.tenantId);
    res.json({ ok: true, hub });
  } catch (error) {
    handleError(res, error, 'Failed to load WireGuard hub configuration.');
  }
});

router.put('/hub', async (req, res) => {
  try {
    const hub = await wireguardService.upsertHub(req.tenantId, req.body || {}, req.user || {});
    res.json({ ok: true, hub });
  } catch (error) {
    handleError(res, error, 'Failed to save WireGuard hub configuration.');
  }
});

router.get('/hub/config', async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const rendered = await wireguardService.renderTenantHubConfig(req.tenantId);
    res.json({ ok: true, ...rendered });
  } catch (error) {
    handleError(res, error, 'Failed to render WireGuard hub configuration.');
  }
});

router.get('/peers', async (req, res) => {
  try {
    const peers = await wireguardService.listPeers(req.tenantId);
    res.json({ ok: true, peers });
  } catch (error) {
    handleError(res, error, 'Failed to load WireGuard peers.');
  }
});

router.post('/peers', async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const result = await wireguardService.createPeer(req.tenantId, req.body || {}, req.user || {});
    res.status(201).json({ ok: true, ...result });
  } catch (error) {
    handleError(res, error, 'Failed to create WireGuard peer.');
  }
});

router.patch('/peers/:id', async (req, res) => {
  try {
    const peer = await wireguardService.updatePeer(
      req.tenantId,
      req.params.id,
      req.body || {},
      req.user || {}
    );
    res.json({ ok: true, peer });
  } catch (error) {
    handleError(res, error, 'Failed to update WireGuard peer.');
  }
});

router.delete('/peers/:id', async (req, res) => {
  try {
    const result = await wireguardService.deletePeer(req.tenantId, req.params.id, req.user || {});
    res.json({ ok: true, ...result });
  } catch (error) {
    handleError(res, error, 'Failed to delete WireGuard peer.');
  }
});

router.get('/peers/:id/config', async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const config = await wireguardService.getPeerProvisioningConfig(req.tenantId, req.params.id);
    res.json({ ok: true, ...config });
  } catch (error) {
    handleError(res, error, 'Failed to render WireGuard peer configuration.');
  }
});

module.exports = router;
