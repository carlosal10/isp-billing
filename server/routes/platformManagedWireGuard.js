'use strict';
const express = require('express');
const { z } = require('zod');
const Route = require('../models/ManagedWireGuardRoute');
const Router = require('../models/MikrotikConnection');
const { settings, validTunnel, id, key } = require('../services/managedWireGuardRelay');
const manager = require('../utils/mikrotikConnectionManager');
const router = express.Router();

router.use((req,res,next) => {
  if (req.authRealm !== 'platform-admin' || req.user?.isSuper !== true) return res.status(403).json({ok:false,error:'Platform super administrator required'});
  if (process.env.WG_RELAY_ENABLED !== 'true' || process.env.WG_RELAY_MODE !== 'managed') return res.status(404).json({ok:false,error:'Managed relay not enabled'});
  res.setHeader('Cache-Control','no-store');
  next();
});
const input = z.object({ tenantId:z.string().refine(id), routerId:z.string().refine(id), peerPublicKey:z.string().refine(key) }).strict();
router.get('/', async (req,res) => {
  if (!id(req.query.tenantId)) return res.status(400).json({ok:false,error:'tenantId required'});
  const bindings = await Route.find({tenantId:req.query.tenantId}).sort({createdAt:-1}).limit(100).lean();
  res.json({ok:true,bindings});
});
router.post('/', async (req,res) => {
  const parsed=input.safeParse(req.body);
  if (!parsed.success || !id(req.user.sub)) return res.status(400).json({ok:false,error:'Invalid binding'});
  const {tenantId,routerId,peerPublicKey}=parsed.data;
  try {
    const saved=await Router.findOne({_id:routerId,tenant:tenantId}).select('host port tls connectionMode').lean();
    if (!saved || saved.connectionMode !== 'wireguard' || saved.tls || Number(saved.port)!==8728 || !validTunnel(saved.host,settings())) {
      return res.status(409).json({ok:false,error:'Saved router must use a valid managed WireGuard address and port 8728'});
    }
    // The operator must independently verify that the actual gateway peer belongs
    // to this ISP. Gateway enforcement checks that exact public key for the /32.
    const binding=await Route.create({tenantId,routerId,tunnelHost:saved.host,peerPublicKey,approvedBy:req.user.sub,enabled:true});
    await manager.invalidate(tenantId,routerId);
    res.status(201).json({ok:true,binding});
  } catch (err) {
    if (err.code===11000) return res.status(409).json({ok:false,error:'Router, tunnel IP or peer key is already reserved'});
    res.status(500).json({ok:false,error:'Managed route could not be approved'});
  }
});
router.post('/:id/revoke', async (req,res) => {
  if (!id(req.params.id) || !id(req.user.sub)) return res.status(400).json({ok:false,error:'Invalid route ID'});
  const binding=await Route.findOneAndUpdate({_id:req.params.id,enabled:true},{$set:{enabled:false,revokedAt:new Date(),revokedBy:req.user.sub}},{returnDocument:'after'}).lean();
  if (!binding) return res.status(404).json({ok:false,error:'Active binding not found'});
  await manager.invalidate(String(binding.tenantId),String(binding.routerId));
  res.json({ok:true});
});
module.exports=router;
