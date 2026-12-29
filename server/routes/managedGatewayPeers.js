'use strict';
const express=require('express');
const { enrollmentConfig,MAX_ROUTES }=require('../services/managedWireGuardEnrollment');
const { validTunnel,id,key,staticBinding }=require('../services/managedWireGuardRelay');
const Route=require('../models/ManagedWireGuardRoute');
const Router=require('../models/MikrotikConnection');
const router=express.Router();
// Separate, read-only gateway credential: no tenant or platform-admin token is accepted.
router.get('/', async (req,res)=>{
  try{
    const cfg=enrollmentConfig();
    const rows=await Route.find({origin:'enrollment',enabled:true,revokedAt:null,approvedBy:{$ne:null}}).select('tenantId routerId tunnelHost peerPublicKey approvedBy').limit(MAX_ROUTES+1).lean();
    if(rows.length>MAX_ROUTES)throw Error();
    const saved=await Router.find({_id:{$in:rows.map(r=>r.routerId)}}).select('tenant host port tls connectionMode').lean();
    const byId=new Map(saved.map(r=>[String(r._id),r]));
    const peers=[];
    for(const binding of rows){
      if(staticBinding(binding.tenantId,binding.routerId))continue;
      if(!id(binding.approvedBy)||!validTunnel(binding.tunnelHost,cfg)||!key(binding.peerPublicKey))throw Error();
      const record=byId.get(String(binding.routerId));
      if(!record||String(record.tenant)!==String(binding.tenantId)||record.host!==binding.tunnelHost||record.connectionMode!=='wireguard'||record.tls||Number(record.port)!==8728)continue;
      peers.push({publicKey:binding.peerPublicKey,tunnelIp:binding.tunnelHost});
    }
    res.json({ok:true,hubPublicKey:cfg.hubPublicKey,subnet:cfg.cidr,hubAddress:cfg.hub,peers});
  }catch{res.status(503).json({ok:false,error:'Managed peer inventory unavailable'});}
});
module.exports=router;
