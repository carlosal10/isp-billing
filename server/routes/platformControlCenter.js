'use strict';
const express = require('express');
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
module.exports = router;
