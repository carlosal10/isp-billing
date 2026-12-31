'use strict';
const express=require('express');
const {stage,safeBinding,activate}=require('../services/managedRadiusBindingService');
const Binding=require('../models/ManagedRadiusBinding');
const router=express.Router();
router.use((req,res,next)=>{
 if(req.authRealm!=='platform-admin'||req.user?.isSuper!==true)return res.status(403).json({ok:false,error:'Platform super administrator required'});
 if(process.env.MANAGED_RADIUS_SYNC_ENABLED!=='true')return res.status(404).json({ok:false,error:'Managed RADIUS synchronization disabled'});
 res.setHeader('Cache-Control','no-store');next();
});
router.get('/',async(req,res)=>{
 if(typeof req.query.tenantId!=='string'||!/^[a-f0-9]{24}$/.test(req.query.tenantId))return res.status(400).json({ok:false});
 const items=await Binding.find({tenantId:req.query.tenantId}).sort({_id:-1}).limit(100).lean();
 res.json({ok:true,items:items.map(safeBinding)});
});
router.get('/candidates',async(req,res)=>{
 if(typeof req.query.tenantId!=='string'||!/^[a-f0-9]{24}$/.test(req.query.tenantId))return res.status(400).json({ok:false});
 const tenantId=req.query.tenantId;
 const [routers,servers,assignments]=await Promise.all([
   require('../models/MikrotikConnection').find({tenant:tenantId,connectionMode:'wireguard'}).select('name host').limit(100).lean(),
   require('../models/RadiusServer').find({tenantId,enabled:true,connectionMode:'wireguard',protocol:'udp',authenticationPort:1812,accountingPort:1813}).select('name host managedRouterId').limit(100).lean(),
   require('../models/NetworkAssignment').find({tenantId,accessType:'pppoe',status:{$ne:'released'},desiredState:{$ne:'absent'}}).select('routerId radiusServerId authenticationMode username pppProfile status desiredState radiusCutover.status').limit(500).lean()
 ]);
 res.json({ok:true,routers,servers,assignments,migrationEnabled:process.env.MANAGED_RADIUS_MIGRATION_ENABLED==='true',extensionEnabled:process.env.MANAGED_RADIUS_COHORT_EXTENSION_ENABLED==='true'&&(process.env.MANAGED_RADIUS_COORDINATED_CUTOVER_ENABLED!=='true'||require('../services/managedRadiusCoordinatedCutover').enabled()),coordinatedCutoverEnabled:require('../services/managedRadiusCoordinatedCutover').enabled()});
});
router.post('/register-server',async(req,res)=>{
 const {tenantId,routerId,confirmRouterId,sharedSecret}=req.body||{};
 try{
  const result=await require('../services/managedRadiusRegistrationService').register({tenantId,routerId,confirmRouterId,sharedSecret,adminId:req.user.sub});
  res.status(201).json({ok:true,...result});
 }catch(err){res.status(err.code===11000?409:err.statusCode||503).json({ok:false,error:err.statusCode?err.message:'Private RADIUS registration not confirmed'});}
});
router.post('/stage',async(req,res)=>{
 const {tenantId,routerId,radiusServerId,assignmentIds}=req.body||{};
 try{
  // Stage only. No service is enabled here. Activation needs its own
  // gateway setup and migration/rollback acceptance gate.
  const result=await stage({tenantId,routerId,radiusServerId,assignmentIds,adminId:req.user.sub});
  res.status(201).json({ok:true,...result});
 }catch(err){res.status(err.code===11000?409:err.statusCode||503).json({ok:false,error:err.statusCode?err.message:'RADIUS binding could not be staged'});}
});
router.get('/recovery-plan',async(req,res)=>{
 try{res.json({ok:true,...await require('../services/managedRadiusMigrationService').recoveryPlan({tenantId:req.query.tenantId,assignmentId:req.query.assignmentId})});}
 catch(err){res.status(err.statusCode||503).json({ok:false,error:err.statusCode?err.message:'Recovery plan unavailable'});}
});
router.post('/prepare-migration',async(req,res)=>{
 const {tenantId,assignmentId,radiusServerId,password,confirmAssignmentId}=req.body||{};
 try{const result=await require('../services/managedRadiusMigrationService').prepare({tenantId,assignmentId,radiusServerId,password,confirmAssignmentId,adminId:req.user.sub});res.json({ok:true,...result});}
 catch(err){res.status(err.statusCode||503).json({ok:false,error:err.statusCode?err.message:'Migration preparation could not be confirmed'});}
});
router.get('/:id/extension-plan',async(req,res)=>{
 const {tenantId,assignmentId,radiusServerId}=req.query;
 try{res.json({ok:true,...await require('../services/managedRadiusCohortService').extensionPlan({tenantId,bindingId:req.params.id,assignmentId,radiusServerId,...(process.env.MANAGED_RADIUS_COORDINATED_CUTOVER_ENABLED==='true'?{adminId:req.user.sub}:{})})});}
 catch(err){res.status(err.statusCode||503).json({ok:false,error:err.statusCode?err.message:'Cohort extension review unavailable'});}
});
router.get('/:id/cutover-status',async(req,res)=>{
 try{res.json({ok:true,...await require('../services/managedRadiusCoordinatedCutover').status({tenantId:req.query.tenantId,bindingId:req.params.id,assignmentId:req.query.assignmentId})});}
 catch(err){res.status(err.statusCode||503).json({ok:false,error:err.statusCode?err.message:'Cutover status unavailable; do not retry or restore blindly'});}
});
router.post('/:id/cutover-recover',async(req,res)=>{
 const {tenantId,assignmentId,confirmUsername,confirmRecovery}=req.body||{};
 try{res.json({ok:true,...await require('../services/managedRadiusCoordinatedCutover').recover({tenantId,bindingId:req.params.id,assignmentId,confirmUsername,confirmRecovery,adminId:req.user.sub})});}
 catch(err){res.status(err.statusCode||503).json({ok:false,error:err.statusCode?err.message:'Local recovery not confirmed; check recorded state'});}
});
router.post('/:id/extend',async(req,res)=>{
 const {tenantId,assignmentId,radiusServerId,password,confirmBindingId,confirmAssignmentId,confirmExistingPassword,confirmLegacyCompatibility,legacyReviewProof,revision,desiredGeneration,accessRevision,credentialVersion,confirmUsername,confirmStoredProfile,confirmProfile,confirmRouterObjectId,confirmRateLimit,confirmValidUntil,confirmPlanId,confirmCutover,confirmCutoverUsername,cutoverReviewProof}=req.body||{};
 try{
  const input={tenantId,bindingId:req.params.id,assignmentId,radiusServerId,password,confirmBindingId,confirmAssignmentId,confirmExistingPassword,confirmLegacyCompatibility,legacyReviewProof,revision,desiredGeneration,accessRevision,credentialVersion,confirmUsername,confirmStoredProfile,confirmProfile,confirmRouterObjectId,confirmRateLimit,confirmValidUntil,confirmPlanId,adminId:req.user.sub};
  const coordinated=require('../services/managedRadiusCoordinatedCutover');
  if(process.env.MANAGED_RADIUS_COORDINATED_CUTOVER_ENABLED==='true'||confirmCutover!==undefined){
   res.json({ok:true,...await coordinated.execute({...input,confirmCutover,confirmCutoverUsername,cutoverReviewProof})});
  }else res.json({ok:true,...await require('../services/managedRadiusCohortService').extend(input)});
 }
 catch(err){res.status(err.statusCode||503).json({ok:false,error:err.statusCode?err.message:'Cohort extension not confirmed'});}
});
router.post('/:id/activate',async(req,res)=>{
 try{
  const binding=await activate({bindingId:req.params.id,confirmBindingId:req.body?.confirmBindingId});
  res.json({ok:true,binding});
 }catch(err){res.status(err.statusCode||503).json({ok:false,error:err.statusCode?err.message:'Activation could not be confirmed'});}
});
module.exports=router;
