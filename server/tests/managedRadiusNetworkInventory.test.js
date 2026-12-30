'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {compileManagedRadiusNetworkInventory:compile,parseCompleteAllowedIps:parsePeers,PROJECTIONS}=require('../services/managedRadiusNetworkInventory');

const oid=n=>n.toString(16).padStart(24,'0');
const key=n=>Buffer.alloc(32,n).toString('base64');
const NOW=1780000000;
const ip=n=>'10.77.0.'+n;
function fixture(){
 const routes=[2,3,4].map((n,i)=>({
  _id:oid(100+n),tenantId:oid(i===1?2:1),routerId:oid(200+n),
  tunnelHost:ip(n),peerPublicKey:key(n),origin:'enrollment',enabled:true,approvedBy:oid(99),revokedAt:null
 }));
 // Two separate ISP tenants, plus an API-only enrolled peer of tenant 1.
 const routers=routes.map(r=>({_id:r.routerId,tenant:r.tenantId,host:r.tunnelHost,port:8728,tls:false,connectionMode:'wireguard'}));
 const bindings=routes.slice(0,2).map((r,i)=>({
  _id:oid(300+i),tenantId:r.tenantId,routerId:r.routerId,radiusServerId:oid(400+i),
  sourceIp:r.tunnelHost,approvedBy:oid(99),enabled:true,revokedAt:null,retiring:false,revision:7+i,desiredGeneration:4+i
 }));
 const radiusServers=bindings.map(b=>({_id:b.radiusServerId,tenantId:b.tenantId,managedRouterId:b.routerId,
  host:'10.77.0.1',protocol:'udp',connectionMode:'wireguard',authenticationPort:1812,accountingPort:1813,enabled:true}));
 const portReviews=bindings.map((b,i)=>({bindingId:b._id,tenantId:b.tenantId,routerId:b.routerId,radiusServerId:b.radiusServerId,
  sourceIp:b.sourceIp,peerPublicKey:routes[i].peerPublicKey,disconnectPort:i?1700:3799,
  approvedBy:oid(98),revision:b.revision,desiredGeneration:b.desiredGeneration,reviewedAt:NOW-60}));
 // A legacy/static route deliberately declared rather than silently folded in.
 const staticRoutes=[{tenantId:oid(3),routerId:oid(500),tunnelHost:'10.8.0.2'}];
 return {enabled:true,now:NOW,platform:{version:1,observedAt:NOW-4,hubPublicKey:key(99),subnet:'10.77.0.0/24',
  hubAddress:'10.77.0.1',routes,routers,radiusServers,bindings,staticRoutes},
  peerObservation:{version:1,observedAt:NOW-2,hubPublicKey:key(99),interface:'sbwg-managed',
    rawAllowedIps:routes.map(r=>r.peerPublicKey+'\t'+r.tunnelHost+'/32').join('\n')+'\n'},portReviews};
}
const rejected=mutate=>{const f=fixture();mutate(f);assert.throws(()=>compile(f),e=>typeof e.code==='string'&&e.code.startsWith('MANAGED_RADIUS_')&&e.message===e.code);};
test('future nonsecret projections correspond exactly to the current Mongoose model paths',()=>{
 const schemas={routes:require('../models/ManagedWireGuardRoute').schema,routers:require('../models/MikrotikConnection').schema,
   bindings:require('../models/ManagedRadiusBinding').schema,radiusServers:require('../models/RadiusServer').schema};
 for(const [kind,schema] of Object.entries(schemas)){
  assert.ok(Object.isFrozen(PROJECTIONS[kind]));
  for(const field of PROJECTIONS[kind])assert.ok(schema.path(field),kind+'.'+field);
  assert.ok(!PROJECTIONS[kind].some(field=>/password|secret|token|policyKey|assignment/i.test(field)));
 }
 assert.ok(!schemas.bindings.path('disconnectPort'),'port approval is not an existing platform field');
});
test('inventory is disabled unless explicit boolean opt-in; no clock/network or input inspection in disabled mode',()=>{
 const expected={version:1,enabled:false,peers:[],bindings:[]};
 assert.deepEqual(compile(),expected);assert.deepEqual(compile({enabled:false,platform:{unsafe:'discard'}}),expected);
 assert.throws(()=>compile({...fixture(),enabled:'true'}),{code:'MANAGED_RADIUS_NETWORK_MODE_INVALID'});
 assert.throws(()=>compile({...fixture(),now:NaN}),{code:'MANAGED_RADIUS_NETWORK_MODE_INVALID'});
 assert.throws(()=>compile({...fixture(),credentials:'do-not-accept'}),{code:'MANAGED_RADIUS_NETWORK_MODE_INVALID'});
});
test('verified same-hub full peer set produces exact individual NAS ports and no credentials, legacy, review or tenant cross-over',()=>{
 const input=fixture(),before=structuredClone(input),actual=compile(input);
 assert.deepEqual(input,before);
 assert.deepEqual(actual,{version:1,enabled:true,peers:[2,3,4].map(n=>({publicKey:key(n),allowedIps:[ip(n)+'/32']})),
  bindings:[{bindingId:oid(300),tenantId:oid(1),routerId:oid(202),sourceIp:ip(2),peerPublicKey:key(2),disconnectPort:3799,enabled:true,revoked:false,retiring:false},
   {bindingId:oid(301),tenantId:oid(2),routerId:oid(203),sourceIp:ip(3),peerPublicKey:key(3),disconnectPort:1700,enabled:true,revoked:false,retiring:false}]});
 assert.deepEqual(compile({...input,platform:{...input.platform,routes:input.platform.routes.slice().reverse(),bindings:input.platform.bindings.slice().reverse()}}),actual);
 assert.ok(!JSON.stringify(actual).includes('10.8.0.2'));
 assert.ok(!JSON.stringify(actual).includes('reviewedAt'));
 assert.ok(!JSON.stringify(actual).includes('desiredGeneration'));
});
test('complete independent peer parser rejects broad, empty/multiple, IPv6, duplicate or ambiguous sources',()=>{
 const ok=fixture();assert.equal(parsePeers(ok.peerObservation.rawAllowedIps,key(99)).size,3);
 for(const raw of [
  key(2)+'\t10.77.0.0/24',key(2)+'\t10.77.0.2/32,10.77.0.4/32',
  key(2)+'\t10.77.0.2/32, 10.77.0.4/32',key(2)+'\t::/0',key(2)+'\t(none)',
  key(2)+'\t10.77.0.2/32\n'+key(3)+'\t10.77.0.2/32',
  key(2)+'\t10.77.0.2/32\n'+key(2)+'\t10.77.0.3/32',
  key(99)+'\t10.77.0.2/32',key(0)+'\t10.77.0.2/32',
  key(2)+'\t10.77.0.1/32',key(2)+'\t10.77.0.255/32',
  key(2)+'\t10.77.0.02/32',key(2)+'\t10.8.0.2/32',
  'bad\t10.77.0.2/32','x'.repeat(65537)
 ])assert.throws(()=>parsePeers(raw,key(99)),{code:'MANAGED_RADIUS_PEER_OBSERVATION_INVALID'});
});
test('all peer rows including API-only must match: missing, unknown, swapped, duplicate, lossy map and wrong hub/interface denied',()=>{
 for(const mutate of [
  f=>f.peerObservation.rawAllowedIps=f.peerObservation.rawAllowedIps.split('\n').slice(0,2).join('\n'),
  f=>f.peerObservation.rawAllowedIps+=key(5)+'\t10.77.0.5/32\n',
  f=>f.peerObservation.rawAllowedIps=f.peerObservation.rawAllowedIps.replace(ip(4),ip(5)),
  f=>f.peerObservation.rawAllowedIps=f.peerObservation.rawAllowedIps.replace(key(4),key(5)),
  f=>f.peerObservation.rawAllowedIps=f.peerObservation.rawAllowedIps.replace(ip(4),ip(2)),
  f=>f.peerObservation.rawAllowedIps='',
  f=>{delete f.peerObservation.rawAllowedIps;f.peerObservation.peers={[ip(2)]:key(2)}},
  f=>f.peerObservation.interface='wg0',f=>f.peerObservation.hubPublicKey=key(98),
  f=>f.platform.hubAddress='10.8.0.1',f=>f.platform.subnet='10.8.0.0/24',
  f=>f.platform.routes.pop(),f=>f.platform.routers.pop()
 ])rejected(mutate);
});
test('stale, future or skewed observations and stale port review fail closed',()=>{
 for(const mutate of [
  f=>f.platform.observedAt=NOW-31,f=>f.peerObservation.observedAt=NOW-16,
  f=>f.platform.observedAt=NOW+1,f=>f.peerObservation.observedAt=NOW+1,
  f=>{f.platform.observedAt=NOW-30;f.peerObservation.observedAt=NOW},
  f=>f.portReviews[0].reviewedAt=NOW-301,f=>f.portReviews[0].reviewedAt=NOW+1,
  f=>f.portReviews[0].reviewedAt=0
 ])rejected(mutate);
});
test('tenant/router, route, RADIUS server, binding and static conflicts deny the entire inventory',()=>{
 for(const mutate of [
  f=>f.platform.routes[0].tenantId=oid(2),
  f=>f.platform.routes[0].routerId=oid(203),
  f=>f.platform.routes[0].origin='external',
  f=>f.platform.routes[0].enabled=false,
  f=>f.platform.routes[0].revokedAt=NOW-1,
  f=>f.platform.routes[0].approvedBy=null,
  f=>f.platform.routes[0].peerPublicKey=key(3),
  f=>f.platform.routers[0].tenant=oid(2),
  f=>f.platform.routers[0].host=ip(3),
  f=>f.platform.routers[0].connectionMode='direct',
  f=>f.platform.routers[0].tls=true,
  f=>f.platform.routers[0].port=8729,
  f=>f.platform.bindings[0].tenantId=oid(2),
  f=>f.platform.bindings[0].routerId=oid(203),
  f=>f.platform.bindings[0].sourceIp=ip(3),
  f=>f.platform.bindings[0].sourceIp='10.8.0.2',
  f=>f.platform.bindings[0].enabled=false,
  f=>f.platform.bindings[0].revokedAt=NOW,
  f=>f.platform.bindings[0].retiring=true,
  f=>f.platform.bindings[0].approvedBy=null,
  f=>f.platform.bindings[0].desiredGeneration=0,
  f=>f.platform.bindings[0].revision=-1,
  f=>f.platform.bindings[0]._id+='\n',
  f=>f.platform.bindings.push({...f.platform.bindings[0]}),
  f=>f.platform.bindings=[],
  f=>f.platform.radiusServers[0].tenantId=oid(2),
  f=>f.platform.radiusServers[0].managedRouterId=oid(203),
  f=>f.platform.radiusServers[0].host='10.8.0.1',
  f=>f.platform.radiusServers[0].protocol='radsec',
  f=>f.platform.radiusServers[0].connectionMode='direct',
  f=>f.platform.radiusServers[0].authenticationPort=1813,
  f=>f.platform.radiusServers[0].accountingPort=1812,
  f=>f.platform.radiusServers[0].enabled=false,
  f=>f.platform.radiusServers.pop(),
  f=>f.platform.staticRoutes[0].routerId=oid(202),
  f=>f.platform.staticRoutes[0].tunnelHost=ip(2),
  f=>delete f.platform.staticRoutes
 ])rejected(mutate);
});
test('explicit exact per-NAS disconnect review cannot be absent, defaulted, duplicated, stale or reused across tenant/generation',()=>{
 for(const mutate of [
  f=>f.portReviews=[],f=>f.portReviews.pop(),f=>f.portReviews.push({...f.portReviews[0]}),
  f=>delete f.portReviews[0].disconnectPort,f=>f.portReviews[0].disconnectPort=1812,
  f=>f.portReviews[0].disconnectPort='3799',f=>f.portReviews[0].tenantId=oid(2),
  f=>f.portReviews[0].bindingId=oid(301),f=>f.portReviews[0].routerId=oid(203),
  f=>f.portReviews[0].radiusServerId=oid(401),f=>f.portReviews[0].sourceIp=ip(3),
  f=>f.portReviews[0].peerPublicKey=key(3),f=>f.portReviews[0].approvedBy=null,
  f=>f.portReviews[0].revision++,f=>f.portReviews[0].desiredGeneration++,
  f=>f.platform.bindings[0].revision++,f=>f.platform.bindings[0].desiredGeneration++,
  f=>f.portReviews.push({...f.portReviews[0],bindingId:oid(999)})
 ])rejected(mutate);
});
test('extra fields including credential-bearing projections are refused, not reflected in errors',()=>{
 for(const mutate of [
  f=>f.platform.bindings[0].gatewayTokenDigest='DO_NOT_ECHO',
  f=>f.platform.bindings[0].policyKey='DO_NOT_ECHO',
  f=>f.platform.radiusServers[0].sharedSecret='DO_NOT_ECHO',
  f=>f.platform.routers[0].password='DO_NOT_ECHO',
  f=>f.peerObservation.privateKey='DO_NOT_ECHO',
  f=>f.portReviews[0].gatewayToken='DO_NOT_ECHO'
 ]){const f=fixture();mutate(f);assert.throws(()=>compile(f),e=>e.code.startsWith('MANAGED_RADIUS_')&&!e.message.includes('DO_NOT_ECHO'));}
});
test('emitted nonsecret manifest passes the actual Python renderer; no API-only or legacy RADIUS UDP exception',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sb-managed-radius-inventory-'));
 try{
  const inventory=path.join(dir,'inventory.json');
  fs.writeFileSync(inventory,JSON.stringify(compile(fixture())));
  const script=path.resolve(__dirname,'../../scripts/wg-relay/render_managed_radius_isolation.py');
  const result=spawnSync('python3',[script,'--inventory',inventory],{encoding:'utf8',env:{PATH:process.env.PATH,PYTHONDONTWRITEBYTECODE:'1'}});
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/ip saddr 10\.77\.0\.2 ip daddr 10\.77\.0\.1 udp dport \{ 1812, 1813 \}/);
  assert.match(result.stdout,/ip daddr 10\.77\.0\.2 udp dport 3799 ct direction original/);
  assert.match(result.stdout,/ip daddr 10\.77\.0\.3 udp dport 1700 ct direction original/);
  assert.doesNotMatch(result.stdout,/10\.77\.0\.4|10\.8\./);
  assert.doesNotMatch(result.stdout,/ip daddr 10\.77\.0\.2 udp dport 1700|ip daddr 10\.77\.0\.3 udp dport 3799/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
