'use strict';
// Unmounted, pure candidate only. Accepts explicitly projected, nonsecret
// metadata from a future trusted caller. Does not contact DB, RouterOS,
// WireGuard, environment, filesystem, or RADIUS or apply a firewall policy.
// The offline result is not proof of source authenticity or permission to apply.
const {isIPv4}=require('node:net');
const HUB='10.77.0.1',SUBNET='10.77.0.0/24',INTERFACE='sbwg-managed';
const MAX_NAS=250,MAX_RAW=64*1024;
const MAX_PLATFORM_AGE=30,MAX_OBSERVATION_AGE=15,MAX_SKEW=15,MAX_REVIEW_AGE=300;
const ID=/^[a-f0-9]{24}$/;
const KEY=/^[A-Za-z0-9+/]{43}=$/;
// Exact future read-only projection names drawn from the current models.
// No model import here; the caller must project & normalize ObjectIds itself.
const PROJECTIONS=Object.freeze({
 routes:Object.freeze(['_id','tenantId','routerId','tunnelHost','peerPublicKey','origin','enabled','approvedBy','revokedAt']),
 routers:Object.freeze(['_id','tenant','host','port','tls','connectionMode']),
 bindings:Object.freeze(['_id','tenantId','routerId','radiusServerId','sourceIp','approvedBy','enabled','revokedAt','retiring','revision','desiredGeneration']),
 radiusServers:Object.freeze(['_id','tenantId','managedRouterId','host','protocol','connectionMode','authenticationPort','accountingPort','enabled']),
 staticRoutes:Object.freeze(['tenantId','routerId','tunnelHost'])
});
const fail=code=>Object.assign(new Error(code),{code});
const disabled=()=>({version:1,enabled:false,peers:[],bindings:[]});
const object=v=>v!==null&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
const id=v=>typeof v==='string'&&v.length===24&&ID.test(v);
const int=v=>Number.isSafeInteger(v)&&v>=0&&v<Number.MAX_SAFE_INTEGER;
const publicKey=v=>typeof v==='string'&&KEY.test(v)&&Buffer.from(v,'base64').toString('base64')===v&&Buffer.from(v,'base64').some(b=>b!==0);
const managedIp=v=>typeof v==='string'&&isIPv4(v)&&v.startsWith('10.77.0.')&&Number(v.split('.')[3])>=2&&Number(v.split('.')[3])<=254;
const inManagedRange=v=>typeof v==='string'&&isIPv4(v)&&v.startsWith('10.77.0.');
const privateIp=v=>typeof v==='string'&&isIPv4(v)&&(/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(v));
const pair=(tenant,router)=>tenant+':'+router;
function exact(value,fields,code){
 if(!object(value)||Object.keys(value).length!==fields.length||fields.some(k=>!Object.hasOwn(value,k)))throw fail(code);
}
function rows(value,code,max=MAX_NAS){
 if(!Array.isArray(value)||value.length>max)throw fail(code);
 return value;
}
function put(map,key,value,code){
 if(map.has(key))throw fail(code);
 map.set(key,value);
}
function fresh(ts,now,max,code){
 if(!int(ts)||ts===0||ts>now||now-ts>max)throw fail(code);
}
// A complete raw "wg show sbwg-managed allowed-ips" listing, not the old
// snapshot_peers.py address map: the latter silently drops broad/IPv6 nets
// and ambiguous rows. Every actual peer must produce exactly one /32.
// A partial observation is insufficient; compiler later compares the entire
// peer set with the complete trusted enrolled route projection.
function parseCompleteAllowedIps(raw,hubKey){
 const code='MANAGED_RADIUS_PEER_OBSERVATION_INVALID';
 if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX_RAW||!publicKey(hubKey))throw fail(code);
 const byKey=new Map(),byIp=new Map();
 for(const line of raw.split(/\r?\n/)){
  if(!line.trim())continue;
  const parts=line.trim().split(/[ \t]+/);
  if(parts.length!==2||!publicKey(parts[0])||parts[0]===hubKey||!parts[1].endsWith('/32'))throw fail(code);
  const ip=parts[1].slice(0,-3);
  if(!managedIp(ip))throw fail(code);
  put(byKey,parts[0],ip,code);put(byIp,ip,parts[0],code);
  if(byKey.size>MAX_NAS)throw fail(code);
 }
 return byKey;
}
function platformRows(platform,now){
 const code='MANAGED_RADIUS_PLATFORM_SNAPSHOT_INVALID';
 exact(platform,['version','observedAt','hubPublicKey','subnet','hubAddress','routes','routers','radiusServers','bindings','staticRoutes'],code);
 if(platform.version!==1||!publicKey(platform.hubPublicKey)||platform.subnet!==SUBNET||platform.hubAddress!==HUB)throw fail(code);
 fresh(platform.observedAt,now,MAX_PLATFORM_AGE,'MANAGED_RADIUS_PLATFORM_SNAPSHOT_STALE');
 const staticPairs=new Set(),staticRouterIds=new Set();
 for(const r of rows(platform.staticRoutes,code,4096)){
  exact(r,PROJECTIONS.staticRoutes,code);
  if(!id(r.tenantId)||!id(r.routerId)||!privateIp(r.tunnelHost)||inManagedRange(r.tunnelHost)||staticPairs.has(pair(r.tenantId,r.routerId))||staticRouterIds.has(r.routerId))throw fail('MANAGED_RADIUS_STATIC_ROUTE_CONFLICT');
  staticPairs.add(pair(r.tenantId,r.routerId));staticRouterIds.add(r.routerId);
 }
 const routesByRouter=new Map(),routesByKey=new Map(),routesByIP=new Map(),routeIds=new Map();
 for(const r of rows(platform.routes,code)){
  exact(r,PROJECTIONS.routes,code);
  if(![r._id,r.tenantId,r.routerId,r.approvedBy].every(id)||r.origin!=='enrollment'||r.enabled!==true||r.revokedAt!==null||!managedIp(r.tunnelHost)||!publicKey(r.peerPublicKey)||r.peerPublicKey===platform.hubPublicKey||staticPairs.has(pair(r.tenantId,r.routerId))||staticRouterIds.has(r.routerId))throw fail('MANAGED_RADIUS_ROUTE_NOT_APPROVED');
  put(routeIds,r._id,r,code);put(routesByRouter,r.routerId,r,code);
  put(routesByKey,r.peerPublicKey,r,code);put(routesByIP,r.tunnelHost,r,code);
 }
 const routers=new Map();
 for(const r of rows(platform.routers,code)){
  exact(r,PROJECTIONS.routers,code);
  const route=routesByRouter.get(r._id);
  if(!id(r._id)||!id(r.tenant)||!route||route.tenantId!==r.tenant||r.host!==route.tunnelHost||r.port!==8728||r.tls!==false||r.connectionMode!=='wireguard')throw fail('MANAGED_RADIUS_ROUTER_SCOPE_MISMATCH');
  put(routers,r._id,r,code);
 }
 if(routers.size!==routesByRouter.size)throw fail('MANAGED_RADIUS_ROUTER_SCOPE_MISMATCH');
 const bindings=new Map(),bindingRouters=new Map(),bindingServers=new Map(),bindingIps=new Map();
 for(const b of rows(platform.bindings,code)){
  exact(b,PROJECTIONS.bindings,code);
  const route=routesByRouter.get(b.routerId);
  if(![b._id,b.tenantId,b.routerId,b.radiusServerId,b.approvedBy].every(id)||b.enabled!==true||b.revokedAt!==null||b.retiring!==false||!int(b.revision)||!int(b.desiredGeneration)||b.desiredGeneration===0||
      !route||route.tenantId!==b.tenantId||route.tunnelHost!==b.sourceIp||!managedIp(b.sourceIp)||staticRouterIds.has(b.routerId))throw fail('MANAGED_RADIUS_BINDING_NOT_APPROVED');
  put(bindings,b._id,b,code);put(bindingRouters,b.routerId,b,code);put(bindingServers,b.radiusServerId,b,code);put(bindingIps,b.sourceIp,b,code);
 }
 if(!bindings.size)throw fail('MANAGED_RADIUS_NO_APPROVED_BINDINGS');
 const servers=new Map();
 for(const r of rows(platform.radiusServers,code)){
  exact(r,PROJECTIONS.radiusServers,code);
  const b=bindingServers.get(r._id);
  if(![r._id,r.tenantId,r.managedRouterId].every(id)||!b||r.tenantId!==b.tenantId||r.managedRouterId!==b.routerId||r.host!==HUB||r.protocol!=='udp'||r.connectionMode!=='wireguard'||r.authenticationPort!==1812||r.accountingPort!==1813||r.enabled!==true)throw fail('MANAGED_RADIUS_SERVER_SCOPE_MISMATCH');
  put(servers,r._id,r,code);
 }
 if(servers.size!==bindingServers.size)throw fail('MANAGED_RADIUS_SERVER_SCOPE_MISMATCH');
 return {bindings,routesByRouter,routesByKey,routesByIP};
}
function reviewedPorts(records,bindings,routes,now){
 const code='MANAGED_RADIUS_PORT_REVIEW_INVALID',found=new Map();
 for(const r of rows(records,code)){
  exact(r,['bindingId','tenantId','routerId','radiusServerId','sourceIp','peerPublicKey','disconnectPort','approvedBy','revision','desiredGeneration','reviewedAt'],code);
  const b=bindings.get(r.bindingId),route=routes.get(r.routerId);
  if(!b||!route||!id(r.approvedBy)||r.tenantId!==b.tenantId||r.routerId!==b.routerId||r.radiusServerId!==b.radiusServerId||r.sourceIp!==b.sourceIp||r.peerPublicKey!==route.peerPublicKey||![1700,3799].includes(r.disconnectPort)||r.revision!==b.revision||r.desiredGeneration!==b.desiredGeneration)throw fail(code);
  fresh(r.reviewedAt,now,MAX_REVIEW_AGE,'MANAGED_RADIUS_PORT_REVIEW_STALE');
  put(found,r.bindingId,r,code);
 }
 if(found.size!==bindings.size)throw fail(code);
 return found;
}
function compileManagedRadiusNetworkInventory(input={}){
 if(!object(input))throw fail('MANAGED_RADIUS_NETWORK_MODE_INVALID');
 if(input.enabled===undefined||input.enabled===false)return disabled();
 exact(input,['enabled','platform','peerObservation','portReviews','now'],'MANAGED_RADIUS_NETWORK_MODE_INVALID');
 const {enabled,platform,peerObservation,portReviews,now}=input;
 if(enabled!==true||!int(now)||now===0)throw fail('MANAGED_RADIUS_NETWORK_MODE_INVALID');
 const {bindings,routesByRouter,routesByKey}=platformRows(platform,now);
 const code='MANAGED_RADIUS_PEER_OBSERVATION_INVALID';
 exact(peerObservation,['version','observedAt','hubPublicKey','interface','rawAllowedIps'],code);
 if(peerObservation.version!==1||peerObservation.hubPublicKey!==platform.hubPublicKey||peerObservation.interface!==INTERFACE)throw fail(code);
 fresh(peerObservation.observedAt,now,MAX_OBSERVATION_AGE,'MANAGED_RADIUS_PEER_OBSERVATION_STALE');
 if(Math.abs(peerObservation.observedAt-platform.observedAt)>MAX_SKEW)throw fail('MANAGED_RADIUS_OBSERVATION_SKEW');
 const observed=parseCompleteAllowedIps(peerObservation.rawAllowedIps,platform.hubPublicKey);
 if(observed.size!==routesByKey.size)throw fail('MANAGED_RADIUS_PEER_SCOPE_DRIFT');
 for(const [key,ip] of observed){
  if(routesByKey.get(key)?.tunnelHost!==ip)throw fail('MANAGED_RADIUS_PEER_SCOPE_DRIFT');
 }
 const reviews=reviewedPorts(portReviews,bindings,routesByRouter,now);
 const byIp=(a,b)=>Number(a.sourceIp.split('.')[3])-Number(b.sourceIp.split('.')[3]);
 const approved=[...bindings.values()].map(b=>({
  bindingId:b._id,tenantId:b.tenantId,routerId:b.routerId,sourceIp:b.sourceIp,
  peerPublicKey:routesByRouter.get(b.routerId).peerPublicKey,disconnectPort:reviews.get(b._id).disconnectPort,
  enabled:true,revoked:false,retiring:false
 })).sort(byIp);
 const peers=[...observed].map(([publicKey,sourceIp])=>({publicKey,sourceIp})).sort(byIp)
   .map(({publicKey,sourceIp})=>({publicKey,allowedIps:[sourceIp+'/32']}));
 return {version:1,enabled:true,peers,bindings:approved};
}
module.exports={compileManagedRadiusNetworkInventory,parseCompleteAllowedIps,PROJECTIONS};
