'use strict';
const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const { z } = require('zod');
const PlatformAdmin = require('../models/PlatformAdmin');
const { registrationLimiter } = require('../middleware/riskRateLimits');
const requirePlatformSuperAdmin = require('../middleware/requirePlatformSuperAdmin');
const Tenant = require('../models/Tenant');
const Customer = require('../models/customers');
const Router = require('../models/MikrotikConnection');
const Membership = require('../models/Membership');
const AccessOutbox = require('../models/AccessOutbox');
const ManagedRoute = require('../models/ManagedWireGuardRoute');
const { jobsEnabledByDefault } = require('../utils/scheduler');
const router = express.Router();
router.use(requirePlatformSuperAdmin);
const unarchived = { status: { $ne: 'archived' } };
const active = now => ({ status: 'active', expiryDate: { $gt: now } });
const toMap = rows => new Map(rows.map(row => [String(row._id), row]));
const escapeRegex = value => value.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&');
function pageNumber(value, fallback, max) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? Math.min(number, max) : fallback;
}
router.get('/overview', async (_req, res) => {
  try {
    const now = new Date();
    const [tenants, customers, activeEntitlements, routers, verifiedRouters, pendingEnrollments, pendingAccessUpdates, failedAccessUpdates] = await Promise.all([
      Tenant.countDocuments({}),
      Customer.countDocuments(unarchived),
      Customer.countDocuments(active(now)),
      Router.countDocuments({}),
      Router.countDocuments({ lastVerifiedAt: { $type: 'date' } }),
      ManagedRoute.countDocuments({ origin:'enrollment', enabled:false, revokedAt:null }),
      AccessOutbox.countDocuments({ status: { $in: ['pending','processing'] } }),
      AccessOutbox.countDocuments({ status:'failed' }),
    ]);
    res.json({ ok:true, generatedAt:now,
      counts:{tenants,customers,activeEntitlements,routers,verifiedRouters,pendingEnrollments,pendingAccessUpdates,failedAccessUpdates},
      infrastructure:{ jobsEnabled:jobsEnabledByDefault(), managedRelayEnabled:process.env.WG_RELAY_ENABLED==='true' && process.env.WG_RELAY_MODE==='managed' }
    });
  } catch (err) {
    console.error('[platform-control-center] overview unavailable', err?.name || 'Error');
    res.status(500).json({ok:false,error:'Could not load platform overview'});
  }
});
router.get('/tenants', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().slice(0,100);
    const page = pageNumber(req.query.page,1,1000), pageSize = pageNumber(req.query.pageSize,25,100);
    const filter = q ? { $or: [{ name:{ $regex:escapeRegex(q), $options:'i' } }, { subdomain:{ $regex:escapeRegex(q), $options:'i' } }] } : {};
    // Return only business identity and totals, never credential, tax, customer, or contact details.
    const [total, rows] = await Promise.all([
      Tenant.countDocuments(filter),
      Tenant.find(filter).select('_id name subdomain createdAt').sort({ name:1, _id:1 }).skip((page-1)*pageSize).limit(pageSize).lean()
    ]);
    const ids = rows.map(row => row._id), now = new Date();
    const [customers, routers, staff] = await Promise.all([
      Customer.aggregate([{ $match:{ tenantId:{ $in:ids }, ...unarchived } },{ $group:{ _id:'$tenantId', total:{ $sum:1 },
        active:{ $sum:{ $cond:[{ $and:[{ $eq:['$status','active'] },{ $gt:['$expiryDate',now] }] },1,0] } } } }]),
      Router.aggregate([{ $match:{ tenant:{ $in:ids } } },{ $group:{ _id:'$tenant', total:{ $sum:1 },
        verified:{ $sum:{ $cond:[{ $eq:[{ $type:'$lastVerifiedAt' },'date'] },1,0] } } } }]),
      Membership.aggregate([{ $match:{ tenant:{ $in:ids } } },{ $group:{ _id:'$tenant', total:{ $sum:1 } } }])
    ]);
    const c = toMap(customers), r = toMap(routers), m = toMap(staff);
    res.json({ok:true,total,page,pageSize,items:rows.map(row=>{
      const id=String(row._id);
      return {id,name:row.name,subdomain:row.subdomain||null,createdAt:row.createdAt||null,
        customers:c.get(id)?.total||0,activeEntitlements:c.get(id)?.active||0,
        routers:r.get(id)?.total||0,verifiedRouters:r.get(id)?.verified||0,staff:m.get(id)?.total||0};
    })});
  } catch(err) {
    console.error('[platform-control-center] tenant directory unavailable', err?.name || 'Error');
    res.status(500).json({ok:false,error:'Could not load tenant directory'});
  }
});
// The platform team is a distinct identity realm. Never accept a tenant ID or return a credential.
const staffFields = '_id username email isSuper isActive createdAt createdBy accessChangedBy accessChangedAt';
function staffSummary(row) {
  return { id:String(row._id), username:row.username, email:row.email, isSuper:row.isSuper===true,
    isActive:row.isActive!==false, createdAt:row.createdAt||null, createdBy:row.createdBy?String(row.createdBy):null,
    accessChangedBy:row.accessChangedBy?String(row.accessChangedBy):null, accessChangedAt:row.accessChangedAt||null };
}
router.get('/staff', async (req,res) => {
  try {
    const page=pageNumber(req.query.page,1,1000),pageSize=pageNumber(req.query.pageSize,25,100);
    const [total,rows]=await Promise.all([PlatformAdmin.countDocuments({}),PlatformAdmin.find({}).select(staffFields).sort({isSuper:-1,createdAt:1,_id:1}).skip((page-1)*pageSize).limit(pageSize).lean()]);
    res.json({ok:true,total,page,pageSize,items:rows.map(staffSummary)});
  } catch { res.status(500).json({ok:false,error:'Could not load platform staff'}); }
});
const StaffInput=z.object({
  username:z.string().trim().min(2).max(100),
  email:z.string().trim().email().max(254).transform(value=>value.toLowerCase()),
  password:z.string().min(16).refine(value=>Buffer.byteLength(value,'utf8')<=72)
}).strict();
router.post('/staff', registrationLimiter, async (req,res) => {
  const parsed=StaffInput.safeParse(req.body);
  if(!parsed.success)return res.status(400).json({ok:false,error:'Enter a name, email and a unique password of at least 16 characters (maximum 72 UTF-8 bytes).'});
  try {
    const {username,email,password}=parsed.data;
    if(await PlatformAdmin.exists({email:{$regex:'^'+escapeRegex(email)+'$',$options:'i'}}))return res.status(409).json({ok:false,error:'Platform email already exists'});
    const row=await PlatformAdmin.create({username,email,passwordHash:await bcrypt.hash(password,12),isSuper:false,isActive:true,createdBy:req.user.sub});
    // Do not return a login token or password to the creating administrator.
    res.status(201).json({ok:true,item:staffSummary(row)});
  } catch(error) {
    if(error?.code===11000)return res.status(409).json({ok:false,error:'Platform email already exists'});
    res.status(500).json({ok:false,error:'Could not create platform support account'});
  }
});
router.patch('/staff/:id/access', async (req,res) => {
  const parsed=z.object({isActive:z.boolean()}).strict().safeParse(req.body);
  if(!mongoose.isValidObjectId(req.params.id)||!parsed.success)return res.status(400).json({ok:false,error:'Invalid staff access update'});
  try {
    const now=new Date();
    // No self-lockout, no editing super administrators, no deletion.
    // On re-activation, old tokens are still invalid until a fresh password login.
    const row=await PlatformAdmin.findOneAndUpdate({_id:req.params.id,isSuper:{$ne:true}},{
      $set:{isActive:parsed.data.isActive,revokedAt:now,accessChangedBy:req.user.sub,accessChangedAt:now},
      $inc:{sessionVersion:1}
    },{returnDocument:'after'}).select(staffFields).lean();
    if(!row)return res.status(404).json({ok:false,error:'Editable support account not found'});
    res.json({ok:true,item:staffSummary(row)});
  } catch {res.status(500).json({ok:false,error:'Could not update platform staff access'});}
});
module.exports = router;
