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

// Managed gateway requests reserve addresses globally but cannot authorize themselves.
const managedEnrollment = require('../services/managedWireGuardEnrollment');
const ManagedRoute = require('../models/ManagedWireGuardRoute');
const { managedModeEnabled, staticBindings } = require('../services/managedWireGuardRelay');
const managedEnabled = () => managedModeEnabled() && process.env.WG_MANAGED_ENROLLMENT_ENABLED === 'true';
router.get('/managed/enrollments', async (req,res) => {
  res.setHeader('Cache-Control','no-store');
  if (!managedEnabled()) return res.json({ok:true,managed:managedModeEnabled(),enabled:false,enrollments:[]});
  try {
    const gateway=managedEnrollment.configForTenant();
    const staticRouterIds = staticBindings().filter(r=>String(r.tenantId)===String(req.tenantId)).map(r=>String(r.routerId));
    const rows=await ManagedRoute.find({tenantId:req.tenantId}).sort({createdAt:-1}).limit(100).lean();
    res.json({ok:true,managed:true,enabled:true,gateway,staticRouterIds,enrollments:rows.filter(r=>!staticRouterIds.includes(String(r.routerId))).map(managedEnrollment.serialize)});
  } catch (err) { handleError(res,err,'Managed enrollment unavailable'); }
});
router.post('/managed/enrollments', async (req,res) => {
  res.setHeader('Cache-Control','no-store');
  if (!managedEnabled()) return res.status(404).json({ok:false,error:'Managed enrollment disabled'});
  if (!req.body || Object.keys(req.body).sort().join(',') !== 'peerPublicKey,routerId') return res.status(400).json({ok:false,error:'Only routerId and peerPublicKey are accepted'});
  try {
    const result=await managedEnrollment.requestEnrollment({tenantId:String(req.tenantId),routerId:req.body.routerId,peerPublicKey:req.body.peerPublicKey,actorId:String(req.user.sub)});
    res.status(result.created?201:200).json({ok:true,...result,gateway:managedEnrollment.configForTenant()});
  } catch (err) { handleError(res,err,'Managed enrollment unavailable'); }
});
router.post('/managed/enrollments/:id/revoke', async (req,res) => {
  if (!managedEnabled()) return res.status(404).json({ok:false,error:'Managed enrollment disabled'});
  const {id}=require('../services/managedWireGuardRelay');
  if (!id(req.params.id)||!id(req.user.sub)) return res.status(400).json({ok:false,error:'Invalid enrollment'});
  const binding=await ManagedRoute.findOneAndUpdate({_id:req.params.id,tenantId:req.tenantId,origin:'enrollment',revokedAt:null},{$set:{enabled:false,revokedAt:new Date(),revokedBy:req.user.sub}},{returnDocument:'after'}).lean();
  if (!binding) return res.status(404).json({ok:false,error:'Enrollment not found'});
  await require('../utils/mikrotikConnectionManager').invalidate(String(binding.tenantId),String(binding.routerId));
  const reconciliation=await require('../services/managedEnrollmentWake').signal();
  res.json({ok:true,reconciliation});
});
router.use((req,res,next) => {
  if (managedModeEnabled()) {
    return res.status(409).json({ok:false,error:'The managed WireGuard hub is administered by the platform'});
  }
  next();
});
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
