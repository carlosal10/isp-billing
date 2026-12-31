'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createHash, randomBytes } = require('node:crypto');
const { utils } = require('ssh2');
const { configuredRelay, createConnectionManager } = require('../utils/mikrotikConnectionManager');
const { createRelay, parseRoutes } = require('../utils/wireguardSshRelay');
const { managedModeEnabled, managedSshEnv, validateHybridSeparation, selectManagedRelay } = require('../services/managedWireGuardRelay');
const control = require('../services/linkedPppControlPolicy');

const legacyTenant = '1'.repeat(24), legacyRouter = '2'.repeat(24);
const managedTenant = '3'.repeat(24), managedRouter = '4'.repeat(24);
const legacy = { tenantId:legacyTenant, routerId:legacyRouter, tunnelHost:'10.8.0.2', relayHost:'10.42.42.42', relayPort:18728 };
const binding = { tenantId:managedTenant, routerId:managedRouter, enabled:true, revokedAt:null, approvedBy:'5'.repeat(24), tunnelHost:'10.90.0.2', peerPublicKey:randomBytes(32).toString('base64') };
const oldConfig = { id:legacyRouter,host:legacy.tunnelHost,port:8728,tls:false,connectionMode:'wireguard',user:'api',password:'fixture' };
const newConfig = { ...oldConfig,id:managedRouter,host:binding.tunnelHost };
const pin = data => 'SHA256:'+createHash('sha256').update(data).digest('base64').replace(/=+$/,'');
const { generateTestEd25519PrivateKey: generateKey } = require('../testing/sshFixtureKey');
const oldKey = generateKey(), newKey = generateKey(), hostKey = generateKey();
const hostPin = pin(utils.parseKey(hostKey).getPublicSSH());
const env = {
  WG_RELAY_ENABLED:'true', WG_RELAY_MODE:'hybrid', JOBS_ENABLED:'false',
  WG_RELAY_ROUTES_JSON:JSON.stringify([legacy]),
  WG_LINKED_PPP_CONTROL_ROUTES_JSON:JSON.stringify([{tenantId:legacyTenant,routerId:legacyRouter,newLinkUsernames:['lab']}]),
  WG_RELAY_SSH_HOST:'legacy.example.test',WG_RELAY_SSH_USER:'static-relay',WG_RELAY_SSH_KEY_FILE:'/static-key',
  WG_RELAY_HOST_KEY_SHA256:hostPin,WG_RELAY_CLIENT_KEY_SHA256:pin(utils.parseKey(oldKey).getPublicSSH()),
  WG_MANAGED_SSH_HOST:'managed.example.test',WG_MANAGED_SSH_PORT:'2222',WG_MANAGED_SSH_USER:'managed-relay',
  WG_MANAGED_SSH_KEY_FILE:'/managed-key',WG_MANAGED_HOST_KEY_SHA256:hostPin,WG_MANAGED_CLIENT_KEY_SHA256:pin(utils.parseKey(newKey).getPublicSSH()),
  WG_MANAGED_RELAY_HOST:'10.42.43.42',WG_MANAGED_RELAY_PORT:'18730',WG_MANAGED_TUNNEL_CIDR:'10.90.0.0/24',WG_MANAGED_TUNNEL_HUB_IP:'10.90.0.1',
};

test('hybrid exact legacy match stays static; approved managed tenant routes independently; no fallback on mismatches',async()=>{
  let lookups=0;
  const lookup=async(t,r)=>{ lookups++; return t===managedTenant&&r===managedRouter?binding:null; };
  assert.deepEqual(await configuredRelay(legacyTenant,oldConfig,env,lookup),legacy);
  assert.equal(lookups,0);
  assert.throws(()=>configuredRelay(legacyTenant,{...oldConfig,host:'10.90.0.2'},env,lookup),/WG_RELAY_CONFIGURATION/);
  assert.throws(()=>configuredRelay(legacyTenant,{...oldConfig,tls:true,port:8729},env,lookup),/WG_RELAY_CONFIGURATION/);
  assert.equal(lookups,0,'invalid static route must not attempt managed selection');
  const route=await configuredRelay(managedTenant,newConfig,env,lookup);
  assert.equal(route.managed,true);
  assert.equal(route.tunnelHost,binding.tunnelHost);
  assert.equal(route.relayHost,env.WG_MANAGED_RELAY_HOST);
  await assert.rejects(configuredRelay(legacyTenant,newConfig,env,lookup),/WG_RELAY_NOT_ALLOWED/);
  await assert.rejects(configuredRelay(managedTenant,newConfig,env,async()=>({...binding,enabled:false})),/WG_RELAY_NOT_ALLOWED/);
  await assert.rejects(selectManagedRelay(legacyTenant,oldConfig,env,async()=>binding),/WG_RELAY_NOT_ALLOWED/);
  assert.equal(configuredRelay(legacyTenant,oldConfig,{WG_RELAY_ENABLED:'false'}),null);
});
test('isolated hybrid SSH accounts, keys, pins and endpoint cannot be shared or overlap',()=>{
  assert.equal(managedModeEnabled(env),true);
  assert.equal(managedModeEnabled({...env,WG_RELAY_MODE:'static'}),false);
  assert.doesNotThrow(()=>validateHybridSeparation(env));
  const mapped=managedSshEnv(env);
  assert.equal(mapped.WG_RELAY_SSH_USER,'managed-relay');
  assert.equal(mapped.WG_RELAY_SSH_KEY_FILE,'/managed-key');
  assert.equal(mapped.WG_RELAY_CLIENT_KEY_SHA256,env.WG_MANAGED_CLIENT_KEY_SHA256);
  for(const bad of [
    {WG_MANAGED_SSH_USER:env.WG_RELAY_SSH_USER},
    {WG_MANAGED_SSH_KEY_FILE:env.WG_RELAY_SSH_KEY_FILE},
    {WG_MANAGED_CLIENT_KEY_SHA256:env.WG_RELAY_CLIENT_KEY_SHA256},
    {WG_MANAGED_SSH_KEY_FILE:''},
    {WG_MANAGED_RELAY_HOST:legacy.relayHost,WG_MANAGED_RELAY_PORT:String(legacy.relayPort)},
    {WG_MANAGED_TUNNEL_CIDR:'10.8.0.0/24',WG_MANAGED_TUNNEL_HUB_IP:'10.8.0.1'},
  ]) assert.throws(()=>validateHybridSeparation({...env,...bad}),/WG_RELAY_CONFIGURATION/);
  assert.throws(()=>parseRoutes(JSON.stringify([{...legacy,managed:true}])),/WG_RELAY_CONFIGURATION/);
});
test('hybrid relay selects unique SSH identity for each transport at connection time', async()=>{
  const seen=[],read=[];
  class Probe extends EventEmitter { connect(opts){ seen.push({host:opts.host,port:opts.port,user:opts.username,privateKey:opts.privateKey}); queueMicrotask(()=>this.emit('error',new Error('fixture stop'))); } end(){} }
  const readKey=file=>{read.push(file);return file==='/static-key'?oldKey:newKey;};
  const managed=await configuredRelay(managedTenant,newConfig,env,async()=>binding);
  for(const route of [legacy,managed]) {
    const relay=createRelay(route,1000,{env,clientFactory:()=>new Probe(),readKey});
    await assert.rejects(relay.ready,/WG_RELAY_SSH_HANDSHAKE_FAILED/);
  }
  assert.deepEqual(read,['/static-key','/managed-key']);
  assert.deepEqual(seen.map(({host,port,user})=>({host,port,user})),[
    {host:'legacy.example.test',port:22,user:'static-relay'},
    {host:'managed.example.test',port:2222,user:'managed-relay'},
  ]);
  assert.equal(seen[0].privateKey,oldKey); assert.equal(seen[1].privateKey,newKey);
});
test('only the existing exact static PPPoE capability can write; managed route remains read-only',async()=>{
  assert.equal(control.approvesNewLink(legacyTenant,legacyRouter,'lab',env),true);
  assert.equal(control.approvesNewLink(managedTenant,managedRouter,'lab',env),false);
  assert.equal(control.allowsWrite(legacy,'/ppp/secret/set',['=.id=*14','=disabled=yes'],control.CAPABILITY,env),true);
  const managed=await configuredRelay(managedTenant,newConfig,env,async()=>binding);
  assert.equal(control.allowsWrite(managed,'/ppp/secret/set',['=.id=*14','=disabled=yes'],control.CAPABILITY,env),false);
  assert.equal(control.allowsWrite({...legacy,managed:true},'/ppp/secret/set',['=.id=*14','=disabled=yes'],control.CAPABILITY,env),false);
  const prior=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]])); Object.assign(process.env,env);
  let opened=0;
  class Fake extends EventEmitter { async connect(){} async write(path){return [{path}]} async close(){} }
  const manager=createConnectionManager({clientFactory:()=>new Fake(),relaySelector:(t,c)=>configuredRelay(t,c,env,async()=>binding),relayFactory:(route)=>{opened++;return {ready:Promise.resolve({host:'127.0.0.1',port:12345}),close(){}}}});
  manager.setConfigLoader(async(t)=>t===legacyTenant?oldConfig:newConfig);
  try {
    await assert.rejects(manager.sendCommand('/ppp/secret/set',['=.id=*14','=disabled=yes'],{tenantId:managedTenant,linkedPppCapability:control.CAPABILITY}),/WG_RELAY_READ_ONLY/);
    assert.equal(opened,0);
    assert.deepEqual(await manager.sendCommand('/ppp/secret/set',['=.id=*14','=disabled=yes'],{tenantId:legacyTenant,linkedPppCapability:control.CAPABILITY}),[{path:'/ppp/secret/set'}]);
    assert.deepEqual(await manager.sendCommand('/system/identity/print',[],{tenantId:managedTenant}),[{path:'/system/identity/print'}]);
    assert.equal(opened,2);
  } finally { await manager.shutdown();for(const [k,v] of Object.entries(prior)) if(v===undefined) delete process.env[k];else process.env[k]=v; }
});
test('legacy router cannot reserve managed address, and the separate gateway inventory credential works in hybrid',async()=>{
  const {requestEnrollment}=require('../services/managedWireGuardEnrollment');
  await assert.rejects(requestEnrollment({tenantId:legacyTenant,routerId:legacyRouter,peerPublicKey:binding.peerPublicKey,actorId:'5'.repeat(24)},env),/separately approved migration/);
  const {createRequireManagedGateway}=require('../middleware/requireManagedGateway');
  const token=randomBytes(32).toString('base64');
  const active={...env,WG_MANAGED_ENROLLMENT_ENABLED:'true',WG_MANAGED_GATEWAY_TOKEN_FILE:'/fixture'};
  let next=false,status;
  createRequireManagedGateway({env:active,read:()=>token})({headers:{authorization:'Bearer '+token}},{setHeader(){},status(n){status=n;return this;},json(){}},()=>{next=true;});
  assert.equal(next,true); assert.equal(status,undefined);
});

test('managed startup probe validates exact key and opens only configured private forwarding port without sending bytes',async()=>{
  const {probeManagedTransport}=require('../utils/wireguardSshRelay');
  const calls=[];
  class Probe extends EventEmitter {
    connect(opts){calls.push(['connect',opts.username,opts.host,opts.port]); assert.equal(opts.hostVerifier(utils.parseKey(hostKey).getPublicSSH()),true);queueMicrotask(()=>this.emit('ready'));}
    forwardOut(from,sourcePort,host,port,cb){calls.push(['forward',from,sourcePort,host,port]);const channel=new EventEmitter();channel.destroy=()=>calls.push(['destroy']);channel.write=()=>assert.fail('must never send probe bytes');cb(null,channel);}
    end(){calls.push(['end']);}
  }
  const readKey=file=>{assert.equal(file,'/managed-key');return Buffer.from('base64:'+Buffer.from(newKey).toString('base64'));};
  assert.deepEqual(await probeManagedTransport({env,readKey,clientFactory:()=>new Probe(),timeoutMs:1000}),{ok:true,code:'WG_MANAGED_SSH_FORWARD_OK'});
  assert.deepEqual(calls,[['connect','managed-relay','managed.example.test',2222],['forward','127.0.0.1',0,'10.42.43.42',18730],['destroy'],['end']]);
});
test('managed startup probe reports only fixed key and connection errors without opening a connection for bad credentials',async()=>{
  const {probeManagedTransport,safeManagedDiagnostic}=require('../utils/wireguardSshRelay');
  const unexpected=()=>{assert.fail('invalid key must not reach SSH factory');};
  for(const [readKey,code] of [
    [()=>{throw new Error('sensitive path');},'WG_RELAY_KEY_FILE_UNREADABLE'],
    [()=>Buffer.from('invalid-private-key'),'WG_RELAY_PRIVATE_KEY_INVALID'],
    [()=>Buffer.from(oldKey),'WG_RELAY_CLIENT_KEY_MISMATCH'],
  ])assert.deepEqual(await probeManagedTransport({env,readKey,clientFactory:unexpected}),{ok:false,code});
  assert.equal(safeManagedDiagnostic({code:'arbitrary-secret',message:'secret'}),'WG_RELAY_PROBE_UNKNOWN');
  assert.deepEqual(await probeManagedTransport({env:{...env,WG_RELAY_MODE:'static'},clientFactory:unexpected}),{ok:true,skipped:true,code:'WG_MANAGED_DISABLED'});
  class AuthDenied extends EventEmitter{connect(){queueMicrotask(()=>this.emit('error',{level:'client-authentication',message:'sensitive'}));}end(){}}
  assert.deepEqual(await probeManagedTransport({env,readKey:()=>newKey,clientFactory:()=>new AuthDenied()}),{ok:false,code:'WG_RELAY_SSH_AUTH_FAILED'});
});

test('managed wake uses fixed SSH target, domain-separated HMAC and waits for queue acknowledgement',async()=>{
  const {probeManagedTransport}=require('../utils/wireguardSshRelay');
  const {createHmac}=require('node:crypto');
  const secret=Buffer.alloc(32,7);
  const active={...env,WG_MANAGED_RELAY_SECRET_FILE:'/grant'};
  const readKey=file=>file==='/grant'?secret.toString('base64'):newKey;
  let sent=0;
  class Probe extends EventEmitter{
    connect(opts){assert.equal(opts.username,'managed-relay');assert.equal(opts.hostVerifier(utils.parseKey(hostKey).getPublicSSH()),true);queueMicrotask(()=>this.emit('ready'));}
    forwardOut(_from,_port,host,port,cb){
      assert.equal(host,'10.42.43.42');assert.equal(port,18730);
      const channel=new EventEmitter();
      channel.destroy=()=>{};channel.pause=()=>{};
      channel.write=message=>{
        sent++;
        assert.match(String(message),/^WAKE1 [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\n$/);
        const [payload,sig]=String(message).trim().slice(6).split('.');
        assert.equal(sig,createHmac('sha256',secret).update('swiftbridge-managed-wake-v1:').update(payload).digest('base64url'));
        assert.deepEqual(Object.keys(JSON.parse(Buffer.from(payload,'base64url'))).sort(),['exp','nonce','v']);
        queueMicrotask(()=>channel.emit('data',Buffer.from('OK\n')));
      };
      cb(null,channel);
    }
    end(){}
  }
  assert.deepEqual(await probeManagedTransport({env:active,readKey,clientFactory:()=>new Probe(),timeoutMs:1000,wake:true}),{ok:true,code:'WG_MANAGED_WAKE_QUEUED'});
  assert.equal(sent,1);
  class NoAck extends Probe{
    forwardOut(_from,_port,_host,_target,cb){
      const channel=new EventEmitter();channel.destroy=()=>{};channel.pause=()=>{};
      channel.write=()=>queueMicrotask(()=>channel.emit('data',Buffer.from('NO\n')));cb(null,channel);
    }
  }
  assert.deepEqual(await probeManagedTransport({env:active,readKey,clientFactory:()=>new NoAck(),timeoutMs:1000,wake:true}),{ok:false,code:'WG_RELAY_FORWARD_FAILED'});
});

test('enrollment wake is explicitly opt-in, scoped and never claims a peer is applied',async()=>{
 const {signal,forRouter}=require('../services/managedEnrollmentWake');
 const active={...env,WG_MANAGED_ENROLLMENT_ENABLED:'true',WG_MANAGED_WAKE_ENABLED:'true'};
 const never=()=>assert.fail('disabled or unrelated route should not notify');
 const log={warn:()=>{}};
 assert.equal(await signal({env,transport:never,log}),'disabled');
 assert.equal(await signal({env:active,transport:async x=>{assert.equal(x.wake,true);return {ok:true,code:'WG_MANAGED_WAKE_QUEUED'};},log}),'queued');
 assert.equal(await signal({env:active,transport:async()=>({ok:true,code:'WG_MANAGED_SSH_FORWARD_OK'}),log}),'unconfirmed');
 assert.equal(await signal({env:active,transport:async()=>{throw Error('secret');},log}),'unconfirmed');
 assert.equal(await forRouter(legacyTenant,legacyRouter,{env:active,Route:{exists:async q=>{assert.deepEqual(q,{tenantId:legacyTenant,routerId:legacyRouter,origin:'enrollment',enabled:true,revokedAt:null});return null;}},notify:never}),'not_required');
 assert.equal(await forRouter(managedTenant,managedRouter,{env:active,Route:{exists:async()=>true},notify:async()=> 'queued'}),'queued');
});

test('manual reconciliation endpoint denies tenant and non-super platform actors and queues only for a super admin',async()=>{
 const express=require('express');
 const wake=require('../services/managedEnrollmentWake');
 const router=require('../routes/platformManagedWireGuard');
 const keep=Object.fromEntries(['WG_RELAY_MODE','WG_RELAY_ENABLED','WG_MANAGED_ENROLLMENT_ENABLED','WG_MANAGED_WAKE_ENABLED'].map(k=>[k,process.env[k]]));
 const original=wake.signal;let calls=0;
 Object.assign(process.env,{WG_RELAY_MODE:'managed',WG_RELAY_ENABLED:'true',WG_MANAGED_ENROLLMENT_ENABLED:'true',WG_MANAGED_WAKE_ENABLED:'true'});
 wake.signal=async()=>{calls++;return 'queued';};
 const app=express();
 app.use((req,_res,next)=>{req.authRealm=req.headers['x-fixture-realm'];req.user={isSuper:req.headers['x-fixture-super']==='yes'};next();});
 app.use(router);
 const server=app.listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 try{
  const url='http://127.0.0.1:'+server.address().port+'/reconcile';
  const send=(realm,superuser)=>fetch(url,{method:'POST',headers:{'x-fixture-realm':realm,'x-fixture-super':superuser}});
  assert.equal((await send('tenant-staff','yes')).status,403);
  assert.equal((await send('platform-admin','no')).status,403);
  assert.equal(calls,0);
  const result=await send('platform-admin','yes');
  assert.equal(result.status,202);
  assert.deepEqual(await result.json(),{ok:true,reconciliation:'queued'});
  assert.equal(calls,1);
  wake.signal=async()=> 'unconfirmed';
  assert.equal((await send('platform-admin','yes')).status,503);
 }finally{
  wake.signal=original;
  for(const [k,v] of Object.entries(keep))if(v===undefined)delete process.env[k];else process.env[k]=v;
  await new Promise(resolve=>server.close(resolve));
 }
});
