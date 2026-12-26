const express = require('express');
const bcrypt = require('bcryptjs');
const {z}=require('zod');
const User = require('../models/User');
const {emailSchema,passwordSchema,revokeOldRefresh}=require('../services/staffPasswordRecovery');
const router = express.Router();
const profileSchema=z.object({email:emailSchema.optional(),displayName:z.string().trim().min(1).max(120).optional(),currentPassword:z.string().min(1).max(1024).optional()}).strict();
const changeSchema=z.object({currentPassword:z.string().min(1).max(1024),newPassword:passwordSchema}).strict();

async function cleanup(user) {
  try{await revokeOldRefresh(user._id,user.sessionVersion);}
  catch{console.warn('[staff-account] Refresh cleanup deferred');}
}

router.get('/me', async (req, res) => {
  try {
    const u = await User.findById(req.user?.sub, { email: 1, displayName: 1, createdAt: 1 }).lean();
    if (!u) return res.status(404).json({ ok: false, error: 'User not found' });
    return res.json({ ok: true, user: { id: String(u._id), email: u.email, displayName: u.displayName, createdAt: u.createdAt } });
  } catch {
    return res.status(500).json({ ok: false, error: 'Failed to load account' });
  }
});

// Re-authenticate before transferring the identity used for account recovery.
router.put('/email', async (req,res)=>{
  const parsed=profileSchema.safeParse(req.body);
  if(!parsed.success)return res.status(400).json({ok:false,error:'Invalid profile fields'});
  const {email,displayName,currentPassword}=parsed.data;
  try{
    const user=await User.findById(req.user?.sub);
    if(!user||user.isActive===false)return res.status(404).json({ok:false,error:'User not found'});
    const normalized=email?.toLowerCase();
    const identityChanged=!!normalized&&normalized!==String(user.email||'').toLowerCase();
    const update={};
    if(displayName!==undefined)update.displayName=displayName;
    if(normalized&&normalized!==user.email){
      if(identityChanged&&(!currentPassword||!await bcrypt.compare(currentPassword,user.passwordHash)))return res.status(400).json({ok:false,error:'Current password is required to change email'});
      if(await User.exists({email:normalized,_id:{$ne:user._id}}))return res.status(409).json({ok:false,error:'Email already in use'});
      update.email=normalized;
    }
    if(!Object.keys(update).length)return res.status(200).json({ok:true,message:'No changes',reauthenticate:false});
    const mutation={$set:update};
    if(identityChanged){
      mutation.$inc={sessionVersion:1};
      mutation.$unset={passwordResetDigest:1,passwordResetExpiresAt:1,passwordResetRequestedAt:1};
    }
    const saved=await User.findOneAndUpdate({_id:user._id,email:user.email,passwordHash:user.passwordHash},mutation,{returnDocument:'after'}).select('_id sessionVersion').lean();
    if(!saved)return res.status(409).json({ok:false,error:'Account changed; sign in again'});
    if(identityChanged)await cleanup(saved);
    return res.json({ok:true,message:'Profile updated',reauthenticate:identityChanged});
  }catch(err){
    if(err.code===11000)return res.status(409).json({ok:false,error:'Email already in use'});
    return res.status(500).json({ok:false,error:'Update failed'});
  }
});

router.put('/password', async (req,res)=>{
  const parsed=changeSchema.safeParse(req.body);
  if(!parsed.success)return res.status(400).json({ok:false,error:'Use a new password of at least 8 characters and no more than 72 UTF-8 bytes'});
  const {currentPassword,newPassword}=parsed.data;
  try{
    const user=await User.findById(req.user?.sub);
    if(!user||user.isActive===false)return res.status(404).json({ok:false,error:'User not found'});
    if(!await bcrypt.compare(currentPassword,user.passwordHash))return res.status(400).json({ok:false,error:'Current password incorrect'});
    const passwordHash=await bcrypt.hash(newPassword,12);
    const saved=await User.findOneAndUpdate({_id:user._id,passwordHash:user.passwordHash},{$set:{passwordHash},$inc:{sessionVersion:1},
      $unset:{passwordResetDigest:1,passwordResetExpiresAt:1,passwordResetRequestedAt:1}},{returnDocument:'after'}).select('_id sessionVersion').lean();
    if(!saved)return res.status(409).json({ok:false,error:'Password changed; sign in again'});
    await cleanup(saved);
    return res.json({ok:true,message:'Password updated',reauthenticate:true});
  }catch{return res.status(500).json({ok:false,error:'Password change failed'});}
});
module.exports=router;
