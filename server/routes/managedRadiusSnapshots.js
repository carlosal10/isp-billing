'use strict';
// Only mount this route once platform binding provisioning and gateway
// acceptance are both ready. No tenant JWT or tenant headers grant access.
const express=require('express');
const rateLimit=require('express-rate-limit');
const {issueSnapshot}=require('../services/managedRadiusSnapshotService');
const {acknowledge}=require('../services/managedRadiusReceiptService');
const {observe}=require('../services/managedRadiusObservationService');
const {recordReady}=require('../services/managedRadiusBindingService');
function createRouter({issue=issueSnapshot,ack=acknowledge,verifyRouter=observe,ready=recordReady}={}){
 const router=express.Router();
 router.use((req,res,next)=>process.env.MANAGED_RADIUS_SYNC_ENABLED==='true'?next():res.status(404).json({ok:false}));
 router.use(rateLimit({windowMs:60000,limit:120,standardHeaders:true,legacyHeaders:false}));
 router.post('/:bindingId/ready',async(req,res)=>{
   res.setHeader('Cache-Control','no-store');
   const match=typeof req.headers.authorization==='string'&&/^Bearer ([A-Za-z0-9+/]{43}=)$/.exec(req.headers.authorization);
   if(!match||!req.body||Object.keys(req.body).sort().join(',')!=='nonce,proof,timestamp')return res.status(401).json({ok:false});
   try{res.json({ok:true,...await ready({bindingId:req.params.bindingId,token:match[1],nonce:req.body.nonce,timestamp:req.body.timestamp,proof:req.body.proof})});}
   catch(err){res.status([400,401,404,409].includes(err.statusCode)?err.statusCode:503).json({ok:false});}
 });
 router.post('/:bindingId/snapshot',async(req,res)=>{
   res.setHeader('Cache-Control','no-store');
   const match=typeof req.headers.authorization==='string'&&/^Bearer ([A-Za-z0-9+/]{43}=)$/.exec(req.headers.authorization);
   if(!match||!req.body||Object.keys(req.body).length!==1||typeof req.body.requestNonce!=='string')return res.status(401).json({ok:false});
   try{
     const envelope=await issue({bindingId:req.params.bindingId,token:match[1],requestNonce:req.body.requestNonce});
     return res.json({ok:true,envelope});
   }catch(error){
     const status=[401,404,503].includes(error.statusCode)?error.statusCode:503;
     return res.status(status).json({ok:false});
   }
 });
 router.post('/:bindingId/ack',async(req,res)=>{
   res.setHeader('Cache-Control','no-store');
   const match=typeof req.headers.authorization==='string'&&/^Bearer ([A-Za-z0-9+/]{43}=)$/.exec(req.headers.authorization);
   if(!match||!req.body||!['generation,proof,revision','generation,legacyCapabilityProof,proof,revision'].includes(Object.keys(req.body).sort().join(',')))return res.status(401).json({ok:false});
   try{
     const receipt=await ack({bindingId:req.params.bindingId,token:match[1],revision:req.body.revision,generation:req.body.generation,proof:req.body.proof,...(Object.hasOwn(req.body,'legacyCapabilityProof')?{legacyCapabilityProof:req.body.legacyCapabilityProof}:{})});
     return res.json({ok:true,...receipt});
   }catch(error){return res.status([401,404,409].includes(error.statusCode)?error.statusCode:503).json({ok:false});}
 });
 router.post('/:bindingId/observe',async(req,res)=>{
   res.setHeader('Cache-Control','no-store');
   const match=typeof req.headers.authorization==='string'&&/^Bearer ([A-Za-z0-9+/]{43}=)$/.exec(req.headers.authorization);
   if(!match||!req.body||Object.keys(req.body).sort().join(',')!=='generation,proof,revision')return res.status(401).json({ok:false});
   try{
      const summary=await verifyRouter({bindingId:req.params.bindingId,token:match[1],revision:req.body.revision,generation:req.body.generation,proof:req.body.proof});
      return res.json({ok:true,...summary});
   }catch(error){return res.status([401,404,409].includes(error.statusCode)?error.statusCode:503).json({ok:false});}
 });
 return router;
}
module.exports={createRouter};
