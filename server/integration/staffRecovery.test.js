'use strict';
const {before,after,test}=require('node:test');
const assert=require('node:assert/strict');
const {configureTestEnvironment,createTestDatabase}=require('../testing/environment');
configureTestEnvironment();
const mongoose=require('mongoose');
let replica,app,base;
before(async()=>{
 replica=await createTestDatabase();
 app=require('../App');
 const server=await app.start({port:0,host:'127.0.0.1',jobs:false,signals:false});
 base='http://127.0.0.1:'+server.address().port;
 for(const m of Object.values(mongoose.models))await m.init();
},{timeout:180000});
after(async()=>{if(app)await app.stop();if(replica)await replica.stop();});
const post=(path,body)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
const register={tenantName:'Recovery Fixture ISP',displayName:'Fixture staff',email:'staff-recovery@example.test',password:'fixture-old-password'};

test('failed registration rolls back tenant and owner instead of leaving orphan records',async t=>{
 const Tenant=require('../models/Tenant'),User=require('../models/User'),Membership=require('../models/Membership');
 const t0=await Tenant.countDocuments(),u0=await User.countDocuments();
 const injected=t.mock.method(Membership,'create',async()=>{throw new Error('fixture membership failure');});
 try{assert.equal((await post('/api/auth/register',{...register,email:'rollback@example.test'})).status,500);}
 finally{injected.mock.restore();}
 assert.equal(await Tenant.countDocuments(),t0);assert.equal(await User.countDocuments(),u0);
});

test('password reset is single use and revokes existing access and refresh sessions',async()=>{
 const created=await post('/api/auth/register',register);assert.equal(created.status,200);
 const session=await created.json();
 const recovery=require('../services/staffPasswordRecovery');
 const cfg={origin:'https://billing.example.test',apiKey:'fixture',from:'auth@example.test'};
 let token;
 await recovery.requestReset(register.email,cfg,{send:async args=>{token=args.token;},wait:async()=>{}});
 assert(token);
 const results=await Promise.all([recovery.completeReset(token,'fixture-new-password'),recovery.completeReset(token,'fixture-new-password')]);
 assert.deepEqual(results.sort(),[false,true]);
 const get=token=>fetch(base+'/api/auth/me',{headers:{Authorization:'Bearer '+token}});
 assert.equal((await get(session.accessToken)).status,401);
 assert.equal((await post('/api/auth/refresh',{refreshToken:session.refreshToken})).status,401);
 const login=await post('/api/auth/login',{email:register.email,password:'fixture-new-password'});
 assert.equal(login.status,200);
 assert.equal((await get((await login.json()).accessToken)).status,200);
});

test('single-use invite acceptance cannot mint two sessions',async()=>{
 const Tenant=require('../models/Tenant'),Invite=require('../models/Invite'),User=require('../models/User'),Membership=require('../models/Membership');
 const tenant=await Tenant.create({name:'Invite Fixture ISP'});
 const code=require('node:crypto').randomBytes(24).toString('hex');
 const email='invite-recovery@example.test';
 const inv=await Invite.create({tenant:tenant._id,email,code,role:'operator',expiresAt:new Date(Date.now()+60000)});
 const accept=()=>post('/api/invites/accept',{code,displayName:'Invited fixture',password:'fixture-invite-password'});
 const responses=await Promise.all([accept(),accept()]);
 assert.equal(responses.filter(r=>r.status===200).length,1);
 assert((await Invite.findById(inv._id)).acceptedAt);
 const user=await User.findOne({email});assert(user);
 assert.equal(await Membership.countDocuments({user:user._id,tenant:tenant._id}),1);
});
