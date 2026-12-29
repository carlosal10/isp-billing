'use strict';
const { allocateNextTunnelIp } = require('./wireguardCryptoService');
const { validRouterHost } = require('./routerConnectionDiagnostics');
const { settings, validTunnel, key, id, staticBinding } = require('./managedWireGuardRelay');
const MAX_ROUTES=4096;
const error=(statusCode,message)=>Object.assign(new Error(message),{statusCode});
function enrollmentConfig(env=process.env) {
  const network=settings(env);
  const endpointHost=env.WG_MANAGED_PUBLIC_HOST, hubPublicKey=env.WG_MANAGED_HUB_PUBLIC_KEY, port=Number(env.WG_MANAGED_UDP_PORT||51820);
  if (!validRouterHost(endpointHost)||!key(hubPublicKey)||!Number.isInteger(port)||port<1||port>65535) throw error(503,'Managed enrollment is not configured');
  const reserved=(env.WG_MANAGED_RESERVED_IPS||'').split(',').map(s=>s.trim()).filter(Boolean);
  if (reserved.some(ip=>!validTunnel(ip,network))) throw error(503,'Managed enrollment is not configured');
  return {...network,endpointHost,hubPublicKey,udpPort:port,reserved};
}
function serialize(binding) {
  return {id:String(binding._id),routerId:String(binding.routerId),tunnelHost:binding.tunnelHost,peerPublicKey:binding.peerPublicKey,
    status:binding.revokedAt?'revoked':binding.enabled&&binding.approvedBy?'approved':'pending',origin:binding.origin||'external'};
}
function configForTenant(env=process.env) {
  const cfg=enrollmentConfig(env);
  return {endpointHost:cfg.endpointHost,hubPublicKey:cfg.hubPublicKey,udpPort:cfg.udpPort,hubAddress:cfg.hub,keepaliveSeconds:25};
}
async function requestEnrollment({tenantId,routerId,peerPublicKey,actorId}, env=process.env, deps={}) {
  if (![tenantId,routerId,actorId].every(id)||!key(peerPublicKey)) throw error(400,'Invalid router enrollment');
  const Router=deps.Router||require('../models/MikrotikConnection'), Route=deps.Route||require('../models/ManagedWireGuardRoute');
  if (staticBinding(tenantId,routerId,env)) throw error(409,'Existing legacy relay requires a separately approved migration');
  const cfg=enrollmentConfig(env);
  if(peerPublicKey===cfg.hubPublicKey||peerPublicKey===Buffer.alloc(32).toString('base64'))throw error(400,'Invalid peer public key');
  const saved=await Router.findOne({_id:routerId,tenant:tenantId}).select('connectionMode port tls').lean();
  if (!saved||saved.connectionMode!=='wireguard'||saved.tls||Number(saved.port)!==8728) throw error(409,'Save a WireGuard router using port 8728 and TLS unchecked first');
  for(let attempt=0;attempt<8;attempt++){
    const existing=await Route.findOne({tenantId,routerId}).lean();
    if(existing){
      if(existing.origin==='enrollment'&&existing.peerPublicKey===peerPublicKey&&!existing.revokedAt)return {binding:serialize(existing),created:false};
      throw error(409,'Router already has a reserved binding; contact platform support');
    }
    const reserved=await Route.find({}).select('tunnelHost tenantId tenantSlot').limit(MAX_ROUTES+1).lean();
    if(reserved.length>=MAX_ROUTES)throw error(503,'Managed gateway capacity reached');
    const usedSlots=new Set(reserved.filter(r=>String(r.tenantId)===tenantId).map(r=>r.tenantSlot));
    const tenantSlot=Array.from({length:50},(_,i)=>i+1).find(n=>!usedSlots.has(n));
    if(!tenantSlot)throw error(409,'Workspace managed router capacity reached');
    let tunnelHost;
    try{tunnelHost=allocateNextTunnelIp(cfg.cidr,cfg.hub,[...cfg.reserved,...reserved.map(r=>r.tunnelHost)]);}
    catch{throw error(503,'Managed gateway address pool exhausted');}
    try{
      const record=await Route.create({tenantId,routerId,tunnelHost,peerPublicKey,origin:'enrollment',enabled:false,requestedBy:actorId,tenantSlot});
      return {binding:serialize(record),created:true};
    }catch(err){
      if(err.code!==11000)throw err;
      if(await Route.findOne({peerPublicKey}).select('_id').lean()){
        const same=await Route.findOne({tenantId,routerId}).lean();
        if(same&&same.origin==='enrollment'&&same.peerPublicKey===peerPublicKey&&!same.revokedAt)return {binding:serialize(same),created:false};
        throw error(409,'Peer key is already reserved');
      }
    }
  }
  throw error(503,'Address allocation busy; retry');
}
module.exports={enrollmentConfig,serialize,configForTenant,requestEnrollment,MAX_ROUTES};
