'use strict';
const express = require('express');
const { z } = require('zod');
const Route = require('../models/ManagedWireGuardRoute');
const Router = require('../models/MikrotikConnection');
const { settings, validTunnel, id, key, managedModeEnabled, staticBinding } = require('../services/managedWireGuardRelay');
const manager = require('../utils/mikrotikConnectionManager');
const wake = require('../services/managedEnrollmentWake');
const router = express.Router();

router.use((req,res,next) => {
  if (req.authRealm !== 'platform-admin' || req.user?.isSuper !== true) return res.status(403).json({ok:false,error:'Platform super administrator required'});
  if (!managedModeEnabled()) return res.status(404).json({ok:false,error:'Managed relay not enabled'});
  res.setHeader('Cache-Control','no-store');
  next();
});
const input = z.object({ tenantId:z.string().refine(id), routerId:z.string().refine(id), peerPublicKey:z.string().refine(key) }).strict();
router.get('/', async (req,res) => {
  if (!id(req.query.tenantId)) return res.status(400).json({ok:false,error:'tenantId required'});
  const bindings = await Route.find({tenantId:req.query.tenantId}).sort({createdAt:-1}).limit(100).lean();
  res.json({ok:true,bindings});
});
router.get('/pending', async (req,res) => {
  const rows=await Route.find({origin:'enrollment',enabled:false,revokedAt:null,approvedBy:null}).sort({createdAt:1}).limit(100).lean();
  const routers=await Router.find({_id:{$in:rows.map(r=>r.routerId)}}).select('tenant name host').lean();
  const byRouter=new Map(routers.map(r=>[String(r._id),r]));
  const tenants=await require('../models/Tenant').find({_id:{$in:rows.map(r=>r.tenantId)}}).select('name').lean();
  const byTenant=new Map(tenants.map(r=>[String(r._id),r.name]));
  res.json({ok:true,onDemandEnabled:wake.enabled(),bindings:rows.filter(r=>!staticBinding(r.tenantId,r.routerId)).map(r=>{
    const saved=byRouter.get(String(r.routerId)),owned=saved&&String(saved.tenant)===String(r.tenantId);
    return {_id:r._id,tenantId:r.tenantId,routerId:r.routerId,tenantName:byTenant.get(String(r.tenantId))||null,
      routerName:owned?saved.name:null,routerHost:owned?saved.host:null,tunnelHost:r.tunnelHost,peerPublicKey:r.peerPublicKey,createdAt:r.createdAt};
  })});
});
router.post('/', async (req,res) => {
  const parsed=input.safeParse(req.body);
  if (!parsed.success || !id(req.user.sub)) return res.status(400).json({ok:false,error:'Invalid binding'});
  const {tenantId,routerId,peerPublicKey}=parsed.data;
  try {
    if (staticBinding(tenantId,routerId)) return res.status(409).json({ok:false,error:'Existing legacy relay requires a separately approved migration'});
    const saved=await Router.findOne({_id:routerId,tenant:tenantId}).select('host port tls connectionMode').lean();
    if (!saved || saved.connectionMode !== 'wireguard' || saved.tls || Number(saved.port)!==8728 || !validTunnel(saved.host,settings())) {
      return res.status(409).json({ok:false,error:'Saved router must use a valid managed WireGuard address and port 8728'});
    }
    // The operator must independently verify that the actual gateway peer belongs
    // to this ISP. Gateway enforcement checks that exact public key for the /32.
    const binding=await Route.create({tenantId,routerId,tunnelHost:saved.host,peerPublicKey,approvedBy:req.user.sub,enabled:true,origin:'external'});
    await manager.invalidate(tenantId,routerId);
    res.status(201).json({ok:true,binding});
  } catch (err) {
    if (err.code===11000) return res.status(409).json({ok:false,error:'Router, tunnel IP or peer key is already reserved'});
    res.status(500).json({ok:false,error:'Managed route could not be approved'});
  }
});
router.post('/reconcile', async (req,res) => {
  if (!wake.enabled()) return res.status(404).json({ok:false,error:'On-demand reconciliation not enabled'});
  const reconciliation=await wake.signal();
  res.status(reconciliation==='queued'?202:503).json({ok:reconciliation==='queued',reconciliation,...(reconciliation==='queued'?{}:{error:'Gateway notification unconfirmed; approval records remain unchanged'})});
});
router.post('/:id/approve', async (req,res) => {
  if (!id(req.params.id) || !id(req.user.sub)) return res.status(400).json({ok:false,error:'Invalid route ID'});
  const pending=await Route.findOne({_id:req.params.id,origin:'enrollment',enabled:false,revokedAt:null,approvedBy:null}).lean();
  if (!pending) return res.status(404).json({ok:false,error:'Pending enrollment not found'});
  if (staticBinding(pending.tenantId,pending.routerId)) return res.status(409).json({ok:false,error:'Existing legacy relay requires a separately approved migration'});
  const saved=await Router.findOne({_id:pending.routerId,tenant:pending.tenantId}).select('host port tls connectionMode').lean();
  if (!saved||saved.host!==pending.tunnelHost||saved.connectionMode!=='wireguard'||saved.tls||Number(saved.port)!==8728||!validTunnel(saved.host,settings())) return res.status(409).json({ok:false,error:'Set saved router management address to the allocated tunnel IP first'});
  const binding=await Route.findOneAndUpdate({_id:pending._id,enabled:false,revokedAt:null,approvedBy:null},{$set:{enabled:true,approvedBy:req.user.sub}},{returnDocument:'after'}).lean();
  if (!binding) return res.status(409).json({ok:false,error:'Enrollment changed; reload'});
  await manager.invalidate(String(binding.tenantId),String(binding.routerId));
  const reconciliation=await wake.signal();
  res.json({ok:true,binding,reconciliation});
});
router.post('/:id/revoke', async (req,res) => {
  if (!id(req.params.id) || !id(req.user.sub)) return res.status(400).json({ok:false,error:'Invalid route ID'});
  const binding=await Route.findOneAndUpdate({_id:req.params.id,revokedAt:null},{$set:{enabled:false,revokedAt:new Date(),revokedBy:req.user.sub}},{returnDocument:'after'}).lean();
  if (!binding) return res.status(404).json({ok:false,error:'Active binding not found'});
  await manager.invalidate(String(binding.tenantId),String(binding.routerId));
  const reconciliation=binding.origin==='enrollment'?await wake.signal():'not_required';
  res.json({ok:true,reconciliation});
});
module.exports=router;
