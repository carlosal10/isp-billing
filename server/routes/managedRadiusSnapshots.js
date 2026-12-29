'use strict';
// Only mount this route once platform binding provisioning and gateway
// acceptance are both ready. No tenant JWT or tenant headers grant access.
const express=require('express');
const {issueSnapshot}=require('../services/managedRadiusSnapshotService');
function createRouter({issue=issueSnapshot}={}){
 const router=express.Router();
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
 return router;
}
module.exports={createRouter};
