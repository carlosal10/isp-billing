const express = require("express");
const { z } = require("zod");
const Invite = require("../models/Invite");
const User = require("../models/User");
const Membership = require("../models/Membership");
const bcrypt = require("bcryptjs");
const { signTenantAccessToken } = require("../utils/jwt");
const { issueRefreshToken } = require('../services/refreshTokenService');
const { financialTransaction } = require('../services/financialTransaction');
const { registrationLimiter } = require('../middleware/riskRateLimits');
const requireAuth = require("../middleware/requireAuth");
const requireTenant = require("../middleware/requireTenant");
const requireRole = require("../middleware/requireRole");
const {
  createTeamInvite,
  listPendingInvites,
  revokeTeamInvite,
} = require("../services/teamAccessService");

const router = express.Router();

const CreateSchema = z.object({
  email: z.string().email(),
  role: z.enum(["owner", "admin", "operator"]).default("operator"),
  expiresInHours: z.number().int().min(1).max(168).optional(),
});

const AcceptSchema = z.object({
  code: z.string().min(16).max(256),
  displayName: z.string().trim().min(1).max(120),
  password: z.string().min(8).refine(p=>Buffer.byteLength(p,"utf8")<=72),
});

function protectedTenantAccess(req, res, next) {
  return requireAuth(req, res, (authErr) => {
    if (authErr) return next(authErr);
    return requireTenant(req, res, next);
  });
}

function requestActor(req) {
  return {
    id: String(req.user?.email || req.user?.sub || req.user?.id || req.user?._id || ""),
    userId: String(req.user?.sub || req.user?.id || req.user?._id || ""),
    email: req.user?.email || null,
    role: req.role || (req.user?.isPlatformAdmin ? "platform-admin" : null),
  };
}

router.get("/", protectedTenantAccess, requireRole("owner", "admin"), async (req, res) => {
  try {
    const invites = await listPendingInvites(req.tenantId);
    return res.json(invites);
  } catch (e) {
    console.error("invite list failed:", e);
    return res.status(500).json({ ok: false, error: "Failed to load invites" });
  }
});

router.post("/", protectedTenantAccess, requireRole("owner", "admin"), async (req, res) => {
  try {
    const parsed = CreateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ ok: false, error: "Invalid payload" });

    const invite = await createTeamInvite({
      tenantId: req.tenantId,
      payload: parsed.data,
      actor: requestActor(req),
    });

    return res.status(201).json({ ok: true, invite });
  } catch (e) {
    console.error("invite create failed:", e);
    return res.status(e?.statusCode || 500).json({ ok: false, error: e?.message || "Invite failed" });
  }
});

router.post("/accept", registrationLimiter, async (req, res) => {
  try {
    const parsed = AcceptSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ ok: false, error: "Invalid payload" });

    const { code, displayName, password } = parsed.data;
    const rejected=(statusCode,message)=>Object.assign(new Error(message),{statusCode});
    const {user,inv,role,accessToken,refreshToken}=await financialTransaction(async()=>{
      const inv=await Invite.findOneAndUpdate({code,expiresAt:{$gt:new Date()},acceptedAt:null},
        {$set:{acceptedAt:new Date()}},{returnDocument:"before"});
      if(!inv)throw rejected(400,"Invalid or expired invite");
      let user=await User.findOne({email:inv.email});
      if(!user){
        const passwordHash=await bcrypt.hash(password,12);
        user=await User.create({email:inv.email,displayName,passwordHash,isActive:true,primaryTenant:inv.tenant});
      }else{
        if(!user.isActive)throw rejected(403,"Invited user is disabled");
        if(!await bcrypt.compare(password,user.passwordHash||""))throw rejected(400,"Existing user password is incorrect");
      }
      await Membership.updateOne({user:user._id,tenant:inv.tenant},{$setOnInsert:{role:inv.role}},{upsert:true});
      const membership=await Membership.findOne({user:user._id,tenant:inv.tenant}).lean();
      if(!membership)throw Error("Invite membership creation failed");
      return {user,inv,role:membership.role,accessToken:signTenantAccessToken({user,tenantId:inv.tenant}),
        refreshToken:await issueRefreshToken({userId:user._id,tenantId:inv.tenant,sessionVersion:Number(user.sessionVersion||0)})};
    });

    return res.json({
      ok: true,
      user: { id: String(user._id), email: user.email, displayName: user.displayName, role },
      ispId: String(inv.tenant),
      role,
      accessToken,
      refreshToken,
    });
  } catch (e) {
    if(e.statusCode)return res.status(e.statusCode).json({ok:false,error:e.message});
    if(e.code===11000)return res.status(409).json({ok:false,error:"Invite or account changed; retry"});
    console.error("invite accept failed");
    return res.status(500).json({ ok: false, error: "Accept failed" });
  }
});

router.delete("/:id", protectedTenantAccess, requireRole("owner", "admin"), async (req, res) => {
  try {
    const invite = await revokeTeamInvite({
      tenantId: req.tenantId,
      inviteId: req.params.id,
      actor: requestActor(req),
    });
    return res.json({ ok: true, invite });
  } catch (e) {
    console.error("invite revoke failed:", e);
    return res.status(e?.statusCode || 500).json({ ok: false, error: e?.message || "Failed to revoke invite" });
  }
});

module.exports = router;
