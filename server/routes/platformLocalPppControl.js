'use strict';
const express=require('express');
const service=require('../services/localPppReconciliationService');
const router=express.Router();
router.use((req,res,next)=>{
  if(req.authRealm!=='platform-admin'||req.user?.isSuper!==true)return res.status(403).json({error:'Platform super administrator required'});
  res.setHeader('Cache-Control','no-store');next();
});
router.get('/',async(req,res)=>res.json(await service.inspectGrant({tenantId:req.query.tenantId,routerId:req.query.routerId})));
router.post('/approve',async(req,res)=>{
  const {tenantId,routerId,confirmHost,confirmTransport,confirmCapability}=req.body||{};
  res.status(201).json({grant:await service.approveGrant({tenantId,routerId,confirmHost,confirmTransport,confirmCapability,actorId:req.user.sub})});
});
router.post('/revoke',async(req,res)=>{
  const {tenantId,routerId}=req.body||{};
  await service.revokeGrant({tenantId,routerId,actorId:req.user.sub});res.json({ok:true});
});
router.use((err,req,res,next)=>res.status(err.statusCode|| (err.code===11000?409:503)).json({error:err.statusCode?err.message:'Router control request not confirmed'}));
module.exports=router;
