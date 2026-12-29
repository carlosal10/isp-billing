'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {register}=require('../services/managedRadiusRegistrationService');
const [tenantId,routerId,adminId,recordId]=['a','b','c','d'].map(x=>x.repeat(24));
const sharedSecret='e'.repeat(64);
const input={tenantId,routerId,confirmRouterId:routerId,sharedSecret,adminId};
function fixture(){
 const writes=[],audits=[];
 const deps={
  env:{MANAGED_RADIUS_SYNC_ENABLED:'true',MANAGED_RADIUS_MIGRATION_ENABLED:'true',WG_MANAGED_TUNNEL_HUB_IP:'10.77.0.1'},
  Router:{findOne:q=>{assert.deepEqual(q,{_id:routerId,tenant:tenantId,connectionMode:'wireguard'});return {select:()=>({lean:async()=>({host:'10.77.0.2'})})}}},
  RadiusServer:{exists:async q=>{assert.equal(q.tenantId,tenantId);return false},create:async row=>{writes.push(row);return {_id:recordId,...row}}},
  sourceCheck:async b=>{assert.deepEqual(b,{tenantId,routerId,sourceIp:'10.77.0.2'});return true},transaction:async work=>work(),audit:async row=>audits.push(row)
 };
 return {deps,writes,audits};
}
test('registers only exact approved private server and returns no NAS secret or binding',async()=>{
 const f=fixture();
 const r=await register(input,f.deps);
 assert.equal(f.writes.length,1);assert.equal(f.writes[0].host,'10.77.0.1');assert.equal(f.writes[0].authenticationPort,1812);assert.equal(f.writes[0].accountingPort,1813);
 assert.equal(f.writes[0].managedRouterId,routerId);assert.equal(f.writes[0].sharedSecret,sharedSecret);
 assert.equal(r.authorizationEnabled,false);assert.equal(r.item.sharedSecret,undefined);assert.ok(!JSON.stringify(f.audits).includes(sharedSecret));
});
test('rejects disabled, wrong confirmation, unapproved, public, duplicate, and missing router without writes',async()=>{
 for(const [alter,change] of [
  [d=>d.env.MANAGED_RADIUS_MIGRATION_ENABLED='false',{}],[()=>{}, {confirmRouterId:'f'.repeat(24)}],
  [d=>d.sourceCheck=async()=>false,{}],[d=>d.env.WG_MANAGED_TUNNEL_HUB_IP='8.8.8.8',{}],
  [d=>d.RadiusServer.exists=async()=>true,{}],[d=>d.Router.findOne=()=>({select:()=>({lean:async()=>null})}),{}],
  [()=>{}, {sharedSecret:'short'}]
 ]){
  const f=fixture();alter(f.deps);await assert.rejects(register({...input,...change},f.deps));assert.equal(f.writes.length,0);assert.equal(f.audits.length,0);
 }
});
test('hybrid legacy registration derives exact legacy hub, not managed hub or client body',async()=>{
 const f=fixture();
 Object.assign(f.deps.env,{WG_RELAY_ENABLED:'true',WG_RELAY_MODE:'hybrid',MANAGED_RADIUS_LEGACY_HUB_IP:'10.8.0.1',
  WG_RELAY_ROUTES_JSON:JSON.stringify([{tenantId,routerId,tunnelHost:'10.8.0.2',relayHost:'10.42.42.42',relayPort:18728}])});
 f.deps.Router.findOne=()=>({select:()=>({lean:async()=>({host:'10.8.0.2'})})});
 f.deps.sourceCheck=async()=>true;
 const result=await register({...input,host:'8.8.8.8',authenticationPort:99},f.deps);
 assert.equal(result.item.host,'10.8.0.1');assert.equal(f.writes[0].authenticationPort,1812);
});
test('platform route enforces super administrator; tenant cannot edit or delete a managed registration before binding',async t=>{
 const express=require('express');
 const {once}=require('node:events');
 const registration=require('../services/managedRadiusRegistrationService');
 const RadiusServer=require('../models/RadiusServer');
 const prev=process.env.MANAGED_RADIUS_SYNC_ENABLED;
 process.env.MANAGED_RADIUS_SYNC_ENABLED='true';
 t.after(()=>{if(prev===undefined)delete process.env.MANAGED_RADIUS_SYNC_ENABLED;else process.env.MANAGED_RADIUS_SYNC_ENABLED=prev;});
 let calls=0;
 t.mock.method(registration,'register',async args=>{calls++;assert.deepEqual(args,input);return {item:{_id:recordId},authorizationEnabled:false}});
 t.mock.method(RadiusServer,'exists',async q=>{assert.equal(q.tenantId,tenantId);return true});
 t.mock.method(RadiusServer,'findOneAndUpdate',async()=>assert.fail('managed registration mutated'));
 t.mock.method(RadiusServer,'deleteOne',async()=>assert.fail('managed registration deleted'));
 const app=express();
 app.use(express.json(),(req,res,next)=>{req.authRealm=req.get('X-Test-Realm');req.user={isSuper:req.get('X-Test-Super')==='yes',sub:adminId};req.tenantId=tenantId;req.membership={role:'owner'};next()});
 app.use('/platform',require('../routes/platformManagedRadius'));app.use('/tenant',require('../routes/radiusServers'));
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
 const u='http://127.0.0.1:'+server.address().port;
 const request=(path,method,realm='tenant-staff',superFlag='yes')=>fetch(u+path,{method,headers:{'Content-Type':'application/json','X-Test-Realm':realm,'X-Test-Super':superFlag},body:JSON.stringify(input)});
 assert.equal((await request('/platform/register-server','POST')).status,403);
 assert.equal((await request('/platform/register-server','POST','platform-admin','no')).status,403);
 assert.equal((await request('/platform/register-server','POST','platform-admin')).status,201);
 assert.equal(calls,1);
 assert.equal((await request('/tenant/'+recordId,'PATCH')).status,409);
 assert.equal((await request('/tenant/'+recordId,'DELETE')).status,409);
});
