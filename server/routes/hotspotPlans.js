const express = require('express');
const router = express.Router();
const HotspotPlan = require('../models/HotspotPlan');
const Voucher=require('../models/HotspotVoucher');
const Access=require('../models/HotspotAccess');
const Router=require('../models/MikrotikConnection');
const requireRole=require('../middleware/requireRole');

// Map request payload (UI shape) -> model fields
function toModelFields(body={}, tenantId) {
  const payload={tenantId};
  const aliases={planName:'name',planPrice:'price',planDuration:'duration',planSpeed:'speed',mikrotikServer:'server',mikrotikProfile:'profile'};
  for(const [field,alias] of Object.entries(aliases)){
    const value=body[field]??body[alias];
    if(value!==undefined)payload[field]=field==='planPrice'?Number(value):String(value).trim();
  }
  const secret=body.sharedSecret??body.secret;
  if(typeof secret==='string'&&secret.trim())payload.sharedSecret=secret.trim();
  for(const field of ['routerId','description','deviceLimit','macBinding','dataCapMb','isActive'])if(body[field]!==undefined)payload[field]=body[field];
  if(payload.planPrice!==undefined&&(!Number.isFinite(payload.planPrice)||payload.planPrice<0))throw Error('Invalid price');
  if(payload.planDuration!==undefined&&!/^[1-9]\d{0,3}\s*(m|min|mins|h|hr|hrs|d|day|days|w|wk|wks)$/i.test(payload.planDuration))throw Error('Invalid duration');
  return payload;
}
async function checkRouter(payload,tenantId){
  if(payload.routerId!==undefined&&(!/^[a-f0-9]{24}$/i.test(String(payload.routerId))||!await Router.exists({_id:payload.routerId,tenant:tenantId})))throw Error('Choose a router belonging to this workspace');
}
async function referenced(planId,tenantId){
 return !!(await Voucher.exists({planId,tenantId})||await Access.exists({planId,tenantId}));
}

// Map model document -> response payload (UI shape)
function toUiShape(doc) {
  if (!doc) return doc;
  const d = doc.toObject ? doc.toObject() : doc;
  return {
    _id: d._id,
    name: d.planName,
    price: d.planPrice,
    duration: d.planDuration,
    speed: d.planSpeed,
    server: d.mikrotikServer,
    profile: d.mikrotikProfile,
    routerId:d.routerId||null,
    description: d.description || '',
    deviceLimit: d.deviceLimit ?? 1,
    macBinding: d.macBinding !== false,
    dataCapMb: d.dataCapMb ?? 0,
    isActive: d.isActive !== false,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

// CREATE a new plan
router.post('/', requireRole('owner','admin'), async (req, res) => {
  try {
    const payload = toModelFields(req.body, req.tenantId);
    if(!payload.routerId)return res.status(400).json({error:"A router is required"});
    await checkRouter(payload,req.tenantId);
    const plan = await HotspotPlan.create(payload);
    res.status(201).json({ message: 'Plan created', plan: toUiShape(plan) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// READ all plans
router.get('/', async (req, res) => {
  try {
    const plans = await HotspotPlan.find({ tenantId: req.tenantId }).sort({ createdAt: -1 });
    res.json(plans.map(toUiShape));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// READ a single plan
router.get('/:id', async (req, res) => {
  try {
    const plan = await HotspotPlan.findOne({ _id: req.params.id, tenantId: req.tenantId });
    if (!plan) return res.status(404).json({ error: 'Plan not found' });
    res.json(toUiShape(plan));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// UPDATE a plan
router.put('/:id', requireRole('owner','admin'), async (req, res) => {
  try {
    const payload = toModelFields(req.body, req.tenantId);
    await checkRouter(payload,req.tenantId);
    if(await referenced(req.params.id,req.tenantId)){
      const existing=await HotspotPlan.findOne({_id:req.params.id,tenantId:req.tenantId}).lean();
      if(!existing)return res.status(404).json({error:"Plan not found"});
      const protectedFields=["planPrice","planDuration","planSpeed","mikrotikServer","mikrotikProfile","routerId","deviceLimit","macBinding","dataCapMb"];
      if(protectedFields.some(f=>payload[f]!==undefined&&String(payload[f])!==String(existing[f]??"")))return res.status(409).json({error:"Issued vouchers use this plan. Create a replacement plan rather than changing purchased terms."});
    }
    const updated = await HotspotPlan.findOneAndUpdate(
      { _id: req.params.id, tenantId: req.tenantId },
      { $set: payload },
      { new: true, runValidators: true }
    );
    if (!updated) return res.status(404).json({ error: 'Plan not found' });
    res.json({ message: 'Plan updated', plan: toUiShape(updated) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// DELETE a plan
router.delete('/:id', requireRole('owner','admin'), async (req, res) => {
  try {
    if(await referenced(req.params.id,req.tenantId))return res.status(409).json({error:"Plan has issued vouchers or access records; deactivate it instead."});
    const deleted = await HotspotPlan.findOneAndDelete({ _id: req.params.id, tenantId: req.tenantId });
    if (!deleted) return res.status(404).json({ error: 'Plan not found' });
    res.json({ message: 'Plan deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


module.exports = router;
