'use strict';
const {isIPv4}=require('node:net');
const {approvedSource}=require('./managedRadiusSnapshotService');
const {staticBinding}=require('./managedWireGuardRelay');
const ID=/^[a-f0-9]{24}$/;
const valid=v=>typeof v==='string'&&ID.test(v);
const fail=(statusCode,message)=>Object.assign(Error(message),{statusCode});
const recordName=routerId=>'Managed RADIUS '+routerId;
function privateHub(host){
 return typeof host==='string'&&isIPv4(host)&&(host.startsWith('10.')||host.startsWith('192.168.')||/^172\.(1[6-9]|2[0-9]|3[01])\./.test(host));
}
async function register({tenantId,routerId,confirmRouterId,sharedSecret,adminId},{env=process.env,Router,RadiusServer,sourceCheck=approvedSource,transaction,audit}={}){
 if(env.MANAGED_RADIUS_SYNC_ENABLED!=='true'||env.MANAGED_RADIUS_MIGRATION_ENABLED!=='true')throw fail(404,'Controlled RADIUS setup disabled');
 if(![tenantId,routerId,adminId].every(valid)||confirmRouterId!==routerId||typeof sharedSecret!=='string'||!/^[A-Za-z0-9_-]{24,128}$/.test(sharedSecret))throw fail(400,'Confirm exact router and provide its existing supported RADIUS shared secret');
 const R=Router||require('../models/MikrotikConnection'),S=RadiusServer||require('../models/RadiusServer');
 const transact=transaction||require('./financialTransaction').financialTransaction;
 const log=audit||((doc)=>require('../models/AuditLog').create(doc));
 return transact(async()=>{
  const router=await R.findOne({_id:routerId,tenant:tenantId,connectionMode:'wireguard'}).select('host').lean();
  if(!router||!await sourceCheck({tenantId,routerId,sourceIp:router.host},{env}))throw fail(409,'Router lacks an approved private gateway');
  const hub=staticBinding(tenantId,routerId,env)?env.MANAGED_RADIUS_LEGACY_HUB_IP:env.WG_MANAGED_TUNNEL_HUB_IP;
  if(!privateHub(hub)||hub===router.host)throw fail(409,'Approved private gateway address unavailable');
  const name=recordName(routerId);
  if(await S.exists({tenantId,$or:[{managedRouterId:routerId},{name}]}))throw fail(409,'A managed registration already exists for this router; refresh and review it');
  const item=await S.create({tenantId,name,host:hub,authenticationPort:1812,accountingPort:1813,sharedSecret,protocol:'udp',connectionMode:'wireguard',managedRouterId:routerId,enabled:true,interimAccountingInterval:300,createdBy:adminId,updatedBy:adminId});
  const safe={_id:item._id,name:item.name,host:item.host,managedRouterId:routerId};
  await log({tenantId,actor:adminId,action:'managed-radius.server.register',payload:{routerId,radiusServerId:item._id,host:hub}});
  return {item:safe,authorizationEnabled:false};
 });
}
module.exports={register,recordName};
