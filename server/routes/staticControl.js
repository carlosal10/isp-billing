'use strict';
const express=require('express'),router=express.Router();
const limiter=require('express-rate-limit')({windowMs:5000,max:20,standardHeaders:true});
const requireRole=require('../middleware/requireRole');
const Router=require('../models/MikrotikConnection');
const manager=require('../utils/mikrotikConnectionManager');
const valid=v=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v);
router.use(requireRole('owner','admin'));
const retired=(req,res)=>res.status(409).json({ok:false,error:'Legacy bulk static writes are disabled. Review one existing static service from Subscriber connectivity.'});
router.post(['/bootstrap','/seed-allow','/enforce','/adopt','/rollback','/clean-lists'],limiter,retired);
async function inspect(req,res,next){
  try{
    if(!valid(req.query.routerId))return res.status(400).json({ok:false,error:'Select an exact router ID'});
    if(!await Router.exists({_id:req.query.routerId,tenant:req.tenantId}))return res.status(404).json({ok:false,error:'Router not found in workspace'});
    res.setHeader('Cache-Control','no-store');next();
  }catch{res.status(503).json({ok:false,error:'Router ownership could not be confirmed'});}
}
const read=async(req,path,words=[])=>{
  const rows=await manager.sendCommand(path,words,{tenantId:req.tenantId,serverId:req.query.routerId,timeoutMs:12000,retryCount:1});
  if(!Array.isArray(rows)||rows.length>2000)throw Error('Incomplete router inventory');
  return rows;
};
router.get('/detect',limiter,inspect,async(req,res)=>{
  try{
    // Sequential exact-router reads: failure is unavailable, never empty.
    const addresses=await read(req,'/ip/address/print',['=.proplist=address,interface,disabled']);
    const arps=await read(req,'/ip/arp/print',['=.proplist=address,mac-address,interface,dynamic']);
    const queues=await read(req,'/queue/simple/print',['=.proplist=name,target,max-limit,disabled']);
    const lists=await read(req,'/ip/firewall/address-list/print',['=.proplist=list,address']);
    const segments=addresses.filter(a=>a.interface&&a.address&&!['yes','true',true].includes(a.disabled)).map(a=>({name:a.interface,lanCidr:a.address}));
    const typed=Object.fromEntries(['STATIC_ALLOW','STATIC_BLOCK','UNKNOWN_SOURCES'].map(list=>[list,lists.filter(r=>r.list===list).map(r=>({address:r.address}))]));
    res.json({ok:true,snapshot:{routerId:req.query.routerId,segments,lists:typed,arpBindings:arps.map(r=>({address:r.address,mac:r['mac-address'],interface:r.interface,permanent:['no','false',false].includes(r.dynamic)})),simpleQueues:queues.map(r=>({name:r.name,target:r.target,maxLimit:r['max-limit'],disabled:['yes','true',true].includes(r.disabled)}))}});
  }catch{res.status(503).json({ok:false,error:'Complete router inventory unavailable; no assumptions or changes made'});}
});
router.get('/unknown-sources',limiter,inspect,async(req,res)=>{
  try{
    const list=await read(req,'/ip/firewall/address-list/print',['=.proplist=list,address','?list=UNKNOWN_SOURCES']);
    res.json({ok:true,items:list.filter(r=>r.list==='UNKNOWN_SOURCES').map(r=>({address:r.address}))});
  }catch{res.status(503).json({ok:false,error:'Unknown-source observation unavailable'});}
});
module.exports=router;
