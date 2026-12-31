'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const { randomBytes,createHmac }=require('node:crypto');
const { Duplex }=require('node:stream');
const { EventEmitter }=require('node:events');
const { settings,selectManagedRelay,grant,authorizeChannel }=require('../services/managedWireGuardRelay');
const { createConnectionManager }=require('../utils/mikrotikConnectionManager');
const env={WG_MANAGED_RELAY_HOST:'10.42.42.42',WG_MANAGED_RELAY_PORT:'18730',WG_MANAGED_TUNNEL_CIDR:'10.8.0.0/24',WG_MANAGED_TUNNEL_HUB_IP:'10.8.0.1',WG_MANAGED_RELAY_SECRET_FILE:'/fixture'};
const tenantA='111111111111111111111111',tenantB='222222222222222222222222';
const routerA='aaaaaaaaaaaaaaaaaaaaaaaa',routerB='bbbbbbbbbbbbbbbbbbbbbbbb';
const publicKey=()=>randomBytes(32).toString('base64');
const binding=(tenantId,routerId,tunnelHost)=>({tenantId,routerId,tunnelHost,peerPublicKey:publicKey(),enabled:true,approvedBy:'3'.repeat(24),revokedAt:null});
const a=binding(tenantA,routerA,'10.8.0.2'),b=binding(tenantB,routerB,'10.8.0.3');
const config=x=>({id:x.routerId,host:x.tunnelHost,port:8728,tls:false,connectionMode:'wireguard',user:'read',password:'fixture'});
const lookup=async(t,r)=>[a,b].find(x=>x.tenantId===t&&x.routerId===r);

test('multiple tenants use one gateway and each selects only its own database-approved route',async()=>{
 const ra=await selectManagedRelay(tenantA,config(a),env,lookup),rb=await selectManagedRelay(tenantB,config(b),env,lookup);
 assert.equal(ra.relayHost,rb.relayHost);assert.equal(ra.relayPort,rb.relayPort);
 assert.equal(ra.tunnelHost,a.tunnelHost);assert.equal(rb.tunnelHost,b.tunnelHost);
 for(const [tenant,cfg] of [[tenantA,config(b)],[tenantA,{...config(a),host:b.tunnelHost}],[tenantB,{...config(b),host:'10.8.0.1'}],[tenantA,{...config(a),connectionMode:'direct'}],[tenantA,{...config(a),port:8729}]])
  await assert.rejects(selectManagedRelay(tenant,cfg,env,lookup),/WG_RELAY_NOT_ALLOWED/);
 await assert.rejects(selectManagedRelay(tenantA,config(a),env,async()=>({...a,enabled:false})),/WG_RELAY_NOT_ALLOWED/);
 await assert.rejects(selectManagedRelay(tenantA,config(a),env,async()=>b),/WG_RELAY_NOT_ALLOWED/);
 assert.throws(()=>settings({...env,WG_MANAGED_RELAY_HOST:'8.8.8.8'}),/WG_RELAY_CONFIGURATION/);
 assert.throws(()=>settings({...env,WG_MANAGED_TUNNEL_CIDR:'10.42.42.0/24',WG_MANAGED_TUNNEL_HUB_IP:'10.42.42.1'}),/WG_RELAY_CONFIGURATION/);
});

test('routing grant is short-lived, signed, and does not disclose credentials',async()=>{
 const route=await selectManagedRelay(tenantA,config(a),env,lookup),secret=randomBytes(32),now=1700000000000;
 const ticket=grant(route,env,()=>secret.toString('base64'),now).toString().trim();
 const [body,sig]=ticket.split('.'),data=JSON.parse(Buffer.from(body,'base64url'));
 assert.equal(sig,createHmac('sha256',secret).update(body,'ascii').digest('base64url'));
 assert.equal(data.exp,now/1000+20);
 assert.equal(data.tenantId,tenantA);assert.equal(data.routerId,routerA);assert.equal(data.ip,a.tunnelHost);assert.equal(data.peer,a.peerPublicKey);
 assert.equal(data.password,undefined);
 assert.throws(()=>grant(route,env,()=> 'invalid',now),/WG_RELAY_CONFIGURATION/);
 assert.notEqual(ticket,grant(route,env,()=>secret.toString('base64'),now).toString().trim());
});

test('revoked binding cannot be used by new requests; managed route never allows write',async()=>{
 let enabled=true,sends=0,closed=0;
 class Mock extends EventEmitter {async connect(){} async write(){sends++;return [{name:'fixture-router'}]} async close(){}}
 const m=createConnectionManager({relaySelector: (t,c)=>selectManagedRelay(t,c,env,async()=>enabled?a:null),relayFactory:()=>({ready:Promise.resolve({host:'127.0.0.1',port:12345}),close(){closed++}}),clientFactory:()=>new Mock()});
 m.setConfigLoader(async(t,s)=>t===tenantA&&s.id===routerA?config(a):null);
 const args={tenantId:tenantA,serverId:routerA};
 await assert.rejects(m.sendCommand('/system/identity/set',[],args),/WG_RELAY_READ_ONLY/);
 assert.deepEqual(await m.sendCommand('/system/identity/print',[],args),[{name:'fixture-router'}]);
 enabled=false;
 await assert.rejects(m.sendCommand('/system/identity/print',[],args),/WG_RELAY_NOT_ALLOWED/);
 assert.equal(sends,1);
 await m.shutdown();assert.equal(closed,1);
});

test('real SSH to Python managed gateway isolates two simulated RouterOS identities', {timeout:15000}, async t=>{
  const net=require('node:net'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
  const {spawn}=require('node:child_process'),{once}=require('node:events');
  const {Server,utils}=require('ssh2'),{createHash}=require('node:crypto');
  const {createRelay}=require('../utils/wireguardSshRelay');
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'swiftbridge-managed-test-'));
  const secret=randomBytes(32).toString('base64'),secretPath=path.join(temp,'grant');
  fs.writeFileSync(secretPath,secret,{mode:0o600});
  const snapshot=path.join(temp,'peers.json');
  fs.writeFileSync(snapshot,JSON.stringify({observedAt:Math.floor(Date.now()/1000),peers:{[a.tunnelHost]:a.peerPublicKey,[b.tunnelHost]:b.peerPublicKey}}));
  const {generateTestEd25519PrivateKey}=require('../testing/sshFixtureKey');
  const hostKey=generateTestEd25519PrivateKey(),clientKey=generateTestEd25519PrivateKey();
  const fp=k=>'SHA256:'+createHash('sha256').update(utils.parseKey(k).getPublicSSH()).digest('base64').replace(/=+$/,'');
  const allowed=utils.parseKey(clientKey);
  const sockets=new Set(),connections=new Set();
  function sentence(words){return Buffer.concat([...words.map(w=>{const b=Buffer.from(w);return Buffer.concat([Buffer.from([b.length]),b]);}),Buffer.from([0])]);}
  const fixtureRouter=identity=>net.createServer(sock=>{
    sockets.add(sock);sock.on('close',()=>sockets.delete(sock));sock.on('error',()=>{});
    let buf=Buffer.alloc(0),words=[];
    sock.on('data',chunk=>{
      buf=Buffer.concat([buf,chunk]);
      while(buf.length&&buf.length>=1+buf[0]){
        const n=buf[0],w=buf.subarray(1,n+1).toString();buf=buf.subarray(n+1);
        if(n){words.push(w);continue;}
        const tag=words.find(v=>v.startsWith('.tag='));
        const reply=out=>sock.write(sentence([...out,...(tag?[tag]:[])]));
        if(words[0]==='/login') {assert(words.includes('=name=read'));assert(words.includes('=password=fixture'));reply(['!done']);}
        else if(words[0]==='/system/identity/print'){reply(['!re','=name='+identity]);reply(['!done']);}
        else reply(['!trap','=message=unexpected']);
        words=[];
      }
    });
  });
  const router=fixtureRouter('tenant-a-router'),routerTwo=fixtureRouter('tenant-b-router');
  router.listen(0,'127.0.0.1');await once(router,'listening');
  routerTwo.listen(0,'127.0.0.1');await once(routerTwo,'listening');
  const code=`
import asyncio,base64,os
from managed_relay import Authorizer,ManagedRelay
async def main():
 auth=Authorizer(base64.b64decode(open(os.environ['TEST_SECRET']).read()),'10.8.0.0/24','10.8.0.1',os.environ['TEST_SNAPSHOT'])
 async def dial(host,port):
  assert host in ('10.8.0.2','10.8.0.3') and port==8728
  return await asyncio.open_connection('127.0.0.1',int(os.environ['TEST_ROUTER_PORT' if host=='10.8.0.2' else 'TEST_ROUTER_TWO_PORT']))
 relay=ManagedRelay('127.0.0.1',auth,dial=dial)
 server=await asyncio.start_server(relay.handle,'127.0.0.1',0,limit=1024)
 print(server.sockets[0].getsockname()[1],flush=True)
 async with server:await server.serve_forever()
asyncio.run(main())
`;
  const py=spawn('python3',['-u','-c',code],{cwd:path.join(__dirname,'../../scripts/wg-relay'),env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',TEST_SECRET:secretPath,TEST_SNAPSHOT:snapshot,TEST_ROUTER_PORT:String(router.address().port),TEST_ROUTER_TWO_PORT:String(routerTwo.address().port)},stdio:['ignore','pipe','pipe']});
  t.after(()=>{py.kill();for(const s of sockets)s.destroy();for(const c of connections)c.end();router.close();routerTwo.close();fs.rmSync(temp,{recursive:true,force:true});});
  const [portBytes]=await Promise.race([once(py.stdout,'data'),once(py,'exit').then(()=>{throw Error('Python gateway terminated')})]);
  const gatewayPort=Number(String(portBytes).trim());assert(gatewayPort>0);
  const ssh=new Server({hostKeys:[hostKey]},conn=>{
    connections.add(conn);conn.on('error',()=>{});conn.on('close',()=>connections.delete(conn));
    conn.on('authentication',ctx=>{
      if(ctx.username!=='relay'||ctx.method!=='publickey'||!ctx.key.data.equals(allowed.getPublicSSH()))return ctx.reject();
      if(!ctx.signature||allowed.verify(ctx.blob,ctx.signature,ctx.hashAlgo)===true)ctx.accept();else ctx.reject();
    });
    conn.on('tcpip',(accept,reject,info)=>{
      if(info.destIP!==env.WG_MANAGED_RELAY_HOST||info.destPort!==18730)return reject();
      const upstream=net.connect(gatewayPort,'127.0.0.1');
      upstream.on('error',()=>reject());
      upstream.once('connect',()=>{const c=accept();upstream.pipe(c).pipe(upstream);c.on('close',()=>upstream.destroy());});
    });
  });
  ssh.listen(0,'127.0.0.1');await once(ssh,'listening');t.after(()=>ssh.close());
  const actualEnv={...env,WG_MANAGED_RELAY_SECRET_FILE:secretPath,WG_RELAY_SSH_HOST:'127.0.0.1',WG_RELAY_SSH_PORT:String(ssh.address().port),WG_RELAY_SSH_USER:'relay',WG_RELAY_SSH_KEY_FILE:'/fixture-key',WG_RELAY_HOST_KEY_SHA256:fp(hostKey),WG_RELAY_CLIENT_KEY_SHA256:fp(clientKey)};
  const manager=createConnectionManager({relaySelector:(id,cfg)=>selectManagedRelay(id,cfg,actualEnv,lookup),relayFactory:(route,ms)=>createRelay(route,ms,{env:actualEnv,readKey:()=>clientKey})});
  manager.setConfigLoader(async(id,s)=>id===tenantA&&s.id===routerA?config(a):id===tenantB&&s.id===routerB?config(b):null);
  t.after(()=>manager.shutdown());
  assert.deepEqual(await manager.sendCommand('/system/identity/print',[],{tenantId:tenantA,serverId:routerA,timeoutMs:10000}),[{name:'tenant-a-router'}]);
  assert.deepEqual(await manager.sendCommand('/system/identity/print',[],{tenantId:tenantB,serverId:routerB,timeoutMs:10000}),[{name:'tenant-b-router'}]);
  await assert.rejects(manager.sendCommand('/system/identity/print',[],{tenantId:tenantA,serverId:routerB,timeoutMs:10000}),/ROUTER_NOT_FOUND/);
});

test('managed mode requires strong secret and both SSH pins before startup',()=>{
 const {validateManagedStartup}=require('../services/managedWireGuardRelay');
 const fingerprint='SHA256:'+Buffer.alloc(32,1).toString('base64').replace(/=+$/,'');
 const complete={...env,JWT_SECRET:randomBytes(32).toString('hex'),DATA_ENCRYPTION_KEY:randomBytes(32).toString('base64'),WG_RELAY_CLIENT_KEY_SHA256:fingerprint,WG_RELAY_HOST_KEY_SHA256:fingerprint};
 const read=()=>randomBytes(32).toString('base64');
 assert.doesNotThrow(()=>validateManagedStartup(complete,read));
 assert.throws(()=>validateManagedStartup({...complete,JWT_SECRET:'short'},read),/WG_RELAY_CONFIGURATION/);
 assert.throws(()=>validateManagedStartup({...complete,WG_RELAY_CLIENT_KEY_SHA256:''},read),/WG_RELAY_CONFIGURATION/);
 assert.throws(()=>validateManagedStartup({...complete,DATA_ENCRYPTION_KEY:''},read),/ENCRYPTION_KEY/);
});

test('platform super-admin route enforces role, tenant ownership and address/key uniqueness',async t=>{
 const express=require('express'),{once}=require('node:events');
 const Route=require('../models/ManagedWireGuardRoute'),Router=require('../models/MikrotikConnection');
 assert(Route.schema.indexes().some(([index,opts])=>index.tunnelHost===1&&opts.unique));
 assert(Route.schema.indexes().some(([index,opts])=>index.peerPublicKey===1&&opts.unique));
 assert(Route.schema.indexes().some(([index,opts])=>index.tenantId===1&&index.routerId===1&&opts.unique));
 const prev={};for(const [k,v] of Object.entries({...env,WG_RELAY_ENABLED:'true',WG_RELAY_MODE:'managed'})){prev[k]=process.env[k];process.env[k]=v;}
 t.after(()=>{for(const [k,v] of Object.entries(prev)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
 let creates=0,query;
 t.mock.method(Router,'findOne',q=>{query=q;return {select:()=>({lean:async()=>q.tenant===tenantA&&q._id===routerA?{host:a.tunnelHost,port:8728,tls:false,connectionMode:'wireguard'}:null})};});
 t.mock.method(Route,'create',async data=>{creates++;assert.equal(data.tenantId,tenantA);assert.equal(data.routerId,routerA);assert.equal(data.tunnelHost,a.tunnelHost);assert.equal(data.peerPublicKey,a.peerPublicKey);return data;});
 const app=express();app.use(express.json(),(req,res,next)=>{req.authRealm=req.get('X-Test-Realm');req.user={isSuper:req.get('X-Test-Super')==='yes',sub:'3'.repeat(24)};next();},require('../routes/platformManagedWireGuard'));
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
 const u='http://127.0.0.1:'+server.address().port;
 const post=(realm,superFlag,body)=>fetch(u+'/',{method:'POST',headers:{'Content-Type':'application/json','X-Test-Realm':realm,'X-Test-Super':superFlag},body:JSON.stringify(body)});
 const body={tenantId:tenantA,routerId:routerA,peerPublicKey:a.peerPublicKey};
 assert.equal((await post('tenant-staff','yes',body)).status,403);
 assert.equal((await post('platform-admin','no',body)).status,403);
 assert.equal((await post('platform-admin','yes',{...body,tenantId:tenantB})).status,409);
 assert.equal((await post('platform-admin','yes',{...body,tunnelHost:'10.8.0.3'})).status,400);
 assert.equal((await post('platform-admin','yes',body)).status,201);
 assert.deepEqual(query,{_id:routerA,tenant:tenantA});assert.equal(creates,1);
});

test('tenant enrollment allocates a unique global IP and cannot self-approve',async()=>{
 const {requestEnrollment}=require('../services/managedWireGuardEnrollment');
 const cfg={...env,WG_MANAGED_PUBLIC_HOST:'vpn.example.test',WG_MANAGED_HUB_PUBLIC_KEY:publicKey()};
 let rows=[];
 const result=(fn)=>({select:()=>result(fn),limit:()=>result(fn),lean:async()=>fn()});
 const Route={
  findOne:q=>result(()=>rows.find(r=>Object.entries(q).every(([k,v])=>r[k]===v))||null),
  find:()=>result(()=>rows.slice()),
  create:async row=>{
    if(rows.some(r=>r.tunnelHost===row.tunnelHost||r.peerPublicKey===row.peerPublicKey||r.tenantId===row.tenantId&&r.routerId===row.routerId||r.tenantId===row.tenantId&&r.tenantSlot===row.tenantSlot))throw Object.assign(new Error('duplicate'),{code:11000});
    const r={_id:String(rows.length+1).padStart(24,'0'),...row};rows.push(r);return r;
  }
 };
 const Router={findOne:q=>result(()=>((q.tenant===tenantA&&q._id===routerA)||(q.tenant===tenantB&&q._id===routerB))?{connectionMode:'wireguard',port:8728,tls:false}:null)};
 const request=(tenantId,routerId,peerPublicKey)=>requestEnrollment({tenantId,routerId,peerPublicKey,actorId:'3'.repeat(24)},cfg,{Route,Router});
 const [first,second]=await Promise.all([request(tenantA,routerA,a.peerPublicKey),request(tenantB,routerB,b.peerPublicKey)]);
 assert.notEqual(first.binding.tunnelHost,second.binding.tunnelHost);
 assert.equal(first.binding.status,'pending');assert.equal(second.binding.status,'pending');
 assert(rows.every(r=>r.enabled===false&&!r.approvedBy));
 assert.equal((await request(tenantA,routerA,a.peerPublicKey)).created,false);
 await assert.rejects(request(tenantA,routerB,publicKey()),/Save a WireGuard router/);
 await assert.rejects(request(tenantA,routerA,publicKey()),/already has a reserved binding/);
});

test('gateway inventory credential is isolated from tenant tokens and disabled modes',()=>{
 const {createRequireManagedGateway}=require('../middleware/requireManagedGateway');
 const token=randomBytes(32).toString('base64');
 const active={WG_RELAY_ENABLED:'true',WG_RELAY_MODE:'managed',WG_MANAGED_ENROLLMENT_ENABLED:'true',WG_MANAGED_GATEWAY_TOKEN_FILE:'/fixture'};
 const call=(authorization,settings=active)=>{
  let status,next=false;
  const req={headers:{authorization}},res={setHeader(){},status(n){status=n;return this;},json(){}};
  createRequireManagedGateway({env:settings,read:()=>token})(req,res,()=>{next=true;});
  return {status,next};
 };
 assert.deepEqual(call('Bearer '+token),{status:undefined,next:true});
 assert.equal(call('Bearer '+randomBytes(32).toString('base64')).status,401);
 assert.equal(call('Bearer eyJ.claim.signature').status,401);
 assert.equal(call('Bearer '+token,{...active,WG_MANAGED_ENROLLMENT_ENABLED:'false'}).status,404);
});
