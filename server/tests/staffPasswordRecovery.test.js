'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
process.env.JWT_SECRET=process.env.JWT_SECRET||'fixture-secret-at-least-thirty-two-characters';
const {recoveryConfig,requestReset,completeReset,digest,deliver,passwordSchema}=require('../services/staffPasswordRecovery');
const {createRequireAuth}=require('../middleware/requireAuth');
const {authenticateTenantSocket}=require('../security/tenantSocketAuth');
const {signTenantAccessToken}=require('../utils/jwt');
const raw=crypto.randomBytes(32).toString('base64url');
const now=new Date('2026-12-27T00:00:00Z');
const env={JWT_SECRET:'fixture-secret-at-least-thirty-two-characters',PASSWORD_RESET_RESEND_API_KEY:'fixture-only',PASSWORD_RESET_FROM_EMAIL:'auth@example.test',PASSWORD_RESET_PUBLIC_BASE_URL:'https://billing.example.test'};

test('password recovery requires trusted HTTPS origin and delivery config',async()=>{
 const config=recoveryConfig(env);assert(config);
 for(const origin of ['http://billing.example.test','https://user:pass@billing.example.test','https://billing.example.test/?q=1','https://billing.example.test/path'])
  assert.equal(recoveryConfig({...env,PASSWORD_RESET_PUBLIC_BASE_URL:origin}),null);
 assert.equal(recoveryConfig({...env,JWT_SECRET:'short'}),null);
 let sent;
 await deliver({config,email:'staff@example.test',token:raw},async(url,options)=>{sent={url,options};return {ok:true};});
 assert.equal(sent.url,'https://api.resend.com/emails');assert.equal(sent.options.redirect,'error');
 const body=JSON.parse(sent.options.body);assert.deepEqual(body.to,['staff@example.test']);
 assert(body.text.includes('https://billing.example.test/reset-password#token='+raw));
 assert(!body.text.includes('?token='));
 assert(!passwordSchema.safeParse('a'.repeat(73)).success);
});

test('requests store a digest, cooldown is account-bound, and invalid recipient never gets email',async()=>{
 let stored,delivery=0,updates=0,query;
 const model={
  findOneAndUpdate(q,u){query=q;return {select:()=>({lean:async()=>{if(q.email!=='staff@example.test'||stored)return null;stored=u.$set;return {_id:'u',email:q.email};}})};},
  async updateOne(){updates++}
 };
 const send=async({token,email})=>{delivery++;assert.equal(token,raw);assert.equal(email,'staff@example.test');};
 const opts={model,now,send,tokenFactory:()=>raw,wait:async()=>{}};
 await requestReset(' Staff@example.test ',recoveryConfig(env),opts);
 assert.equal(stored.passwordResetDigest,digest(raw));assert.notEqual(stored.passwordResetDigest,raw);assert.equal(stored.passwordResetExpiresAt.getTime(),now.getTime()+20*60000);
 assert.equal(query.email,'staff@example.test');
 await requestReset('staff@example.test',recoveryConfig(env),opts);await requestReset('unknown@example.test',recoveryConfig(env),opts);
 assert.equal(delivery,1);assert.equal(updates,0);
});

test('only one concurrent reset changes password and increments the session version',async()=>{
 let consumed=false,writes=0,revocations=0;
 const model={
  findOne(q){return {select:()=>({lean:async()=>!consumed&&q.passwordResetDigest===digest(raw)&&q.passwordResetExpiresAt.$gt===now?{_id:'u'}:null})};},
  findOneAndUpdate(q,u){return {select:()=>({lean:async()=>{if(consumed)return null;consumed=true;writes++;assert.equal(q.passwordResetDigest,digest(raw));assert.deepEqual(u.$inc,{sessionVersion:1});assert.equal(u.$unset.passwordResetDigest,1);return {_id:'u',sessionVersion:1};}})};}
 };
 const args={model,now,hashPassword:async()=> 'fixture-hash',revoke:async(id,v)=>{revocations++;assert.equal(v,1);}};
 const result=await Promise.all([completeReset(raw,'new-password',args),completeReset(raw,'new-password',args)]);
 assert.deepEqual(result.sort(),[false,true]);assert.equal(writes,1);assert.equal(revocations,1);
 assert.equal(await completeReset('invalid','new-password',args),false);
});

test('changed staff generation revokes HTTP and websocket bearer tokens',async()=>{
 const user={_id:'user-a',email:'staff@example.test',sessionVersion:0};
 const old=signTenantAccessToken({user,tenantId:'tenant-a'});
 const next=signTenantAccessToken({user:{...user,sessionVersion:1},tenantId:'tenant-a'});
 const current=async()=>({isActive:true,sessionVersion:1});
 const middleware=createRequireAuth({userLookup:current});
 const response=()=>({statusCode:200,status(n){this.statusCode=n;return this;},json(){return this;}});
 const r=response();let called=false;
 await middleware({method:'GET',headers:{authorization:'Bearer '+old}},r,()=>{called=true;});
 assert.equal(r.statusCode,401);assert(!called);
 await middleware({method:'GET',headers:{authorization:'Bearer '+next}},response(),()=>{called=true;});assert(called);
 await assert.rejects(authenticateTenantSocket({token:old},{userLookup:current,membershipLookup:async()=>({role:'owner'})}),/Invalid staff session/);
 assert.equal((await authenticateTenantSocket({token:next},{userLookup:current,membershipLookup:async()=>({role:'owner'})})).role,'owner');
});
