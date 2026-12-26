'use strict';
const crypto=require('node:crypto');
const bcrypt=require('bcryptjs');
const User=require('../models/User');
const RefreshToken=require('../models/RefreshToken');
const { z }=require('zod');
const emailSchema=z.string().trim().email().max(254);
const passwordSchema=z.string().min(8).refine(p=>Buffer.byteLength(p,'utf8')<=72);
const tokenSchema=z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const digest=token=>crypto.createHash('sha256').update(token,'ascii').digest('hex');
const MIN_DELAY=6000;
function recoveryConfig(env=process.env){
  const apiKey=String(env.PASSWORD_RESET_RESEND_API_KEY||'').trim();
  const from=String(env.PASSWORD_RESET_FROM_EMAIL||'').trim();
  if (!apiKey||!emailSchema.safeParse(from).success||Buffer.byteLength(env.JWT_SECRET||'','utf8')<32)return null;
  try{
    const url=new URL(env.PASSWORD_RESET_PUBLIC_BASE_URL);
    if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/')return null;
    return {apiKey,from,origin:url.origin};
  }catch{return null;}
}
function resetLink(origin,token){
  // URL fragments never reach the static host, HTTP request logs or Referer.
  const url=new URL('/reset-password',origin);
  url.hash='token='+encodeURIComponent(token);
  return url.toString();
}
async function deliver({config,email,token},fetchFn=fetch){
  const response=await fetchFn('https://api.resend.com/emails',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
    headers:{Authorization:'Bearer '+config.apiKey,'Content-Type':'application/json'},
    body:JSON.stringify({from:config.from,to:[email],subject:'Reset your SwiftBridge password',
      text:'A password reset was requested for your SwiftBridge staff account. If you requested it, open this link within 20 minutes:\n'+resetLink(config.origin,token)+'\nIf you did not request it, ignore this email.'})
  });
  if(!response.ok)throw new Error('Password recovery delivery failed');
}
async function requestReset(email,config,{model=User,now=new Date(),tokenFactory=()=>crypto.randomBytes(32).toString('base64url'),send=deliver,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
  const start=Date.now();
  try{
    if(!emailSchema.safeParse(email).success)return;
    const token=tokenFactory();
    if(!tokenSchema.safeParse(token).success)throw new Error('Invalid generated token');
    const hash=digest(token);
    // One live digest per user, with a distributed per-account cooldown.
    const account=await model.findOneAndUpdate({email:email.trim().toLowerCase(),isActive:true,
      $or:[{passwordResetRequestedAt:{$exists:false}},{passwordResetRequestedAt:{$lte:new Date(now.getTime()-120000)}}]},
      {$set:{passwordResetDigest:hash,passwordResetExpiresAt:new Date(now.getTime()+20*60000),passwordResetRequestedAt:now}},
      {returnDocument:'after'}).select('_id email').lean();
    if(!account)return;
    try{await send({config,email:account.email,token});}
    catch{
      // Never log the mail recipient, raw token, request body or provider error.
      console.warn('[staff-recovery] Delivery unavailable');
      await model.updateOne({_id:account._id,passwordResetDigest:hash},{$unset:{passwordResetDigest:1,passwordResetExpiresAt:1}}).catch(()=>{});
    }
  }finally{
    // Keep known/unknown account and mail failure responses alike. The provider
    // deadline is shorter than this response floor; network timing is bounded
    // but not treated as a complete side-channel defence.
    await wait(Math.max(0,MIN_DELAY-(Date.now()-start)));
  }
}
async function revokeOldRefresh(userId,sessionVersion,{model=RefreshToken,now=new Date()}={}){
  // Version checks are authoritative; mark older refresh rows revoked for cleanup.
  await model.updateMany({user:userId,isRevoked:{$ne:true},$or:[{sessionVersion:{$exists:false}},{sessionVersion:{$lt:sessionVersion}}]},
    {$set:{isRevoked:true,revokedAt:now}});
}
async function completeReset(token,password,{model=User,now=new Date(),hashPassword=p=>bcrypt.hash(p,12),revoke=revokeOldRefresh}={}){
  if(!tokenSchema.safeParse(token).success||!passwordSchema.safeParse(password).success)return false;
  const predicate={passwordResetDigest:digest(token),passwordResetExpiresAt:{$gt:now},isActive:true};
  const candidate=await model.findOne(predicate).select('_id').lean();
  if(!candidate)return false;
  const passwordHash=await hashPassword(password);
  const account=await model.findOneAndUpdate({_id:candidate._id,...predicate},
    {$set:{passwordHash},$inc:{sessionVersion:1},$unset:{passwordResetDigest:1,passwordResetExpiresAt:1}},
    {returnDocument:'after'}).select('_id sessionVersion').lean();
  if(!account)return false;
  // Any existing access/refresh token is already stale as of the atomic update.
  await revoke(account._id,account.sessionVersion).catch(()=>console.warn('[staff-recovery] Refresh cleanup deferred'));
  return true;
}
module.exports={recoveryConfig,resetLink,deliver,requestReset,completeReset,revokeOldRefresh,passwordSchema,emailSchema,tokenSchema,digest};
