'use strict';

const crypto = require('crypto');
const mongoose = require('mongoose');
const HotspotPlan = require('../models/HotspotPlan');
const HotspotAccess = require('../models/HotspotAccess');
const HotspotVoucher = require('../models/HotspotVoucher');
const HotspotVoucherBatch = require('../models/HotspotVoucherBatch');
const PromoCode = require('../models/PromoCode');
const Tenant = require('../models/Tenant');
const { ensureHotspotUser } = require('../utils/mikrotik');
const Reseller=require('../models/Reseller');
const {requestIdentity,checkReplay}=require('./hotspotRequestIdentity');
const Router=require('../models/MikrotikConnection');
const {financialTransaction}=require('./financialTransaction');

const VOUCHER_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function parseDurationMs(durationStr) {
  const raw = String(durationStr || '').trim().toLowerCase();
  const match = raw.match(/^(\d+)\s*(m|min|mins|h|hr|hrs|d|day|days|w|wk|wks)$/);
  if (!match) return 3600 * 1000;
  const value = parseInt(match[1], 10);
  const unit = match[2][0];
  const multipliers = {
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
    w: 7 * 24 * 60 * 60 * 1000,
  };
  return Math.max(60 * 1000, value * (multipliers[unit] || 3600 * 1000));
}

function formatDurationForRouterOs(durationStr) {
  const ms = parseDurationMs(durationStr);
  const totalSeconds = Math.max(60, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const hh = String(hours).padStart(2, '0');
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return days > 0 ? `${days}d ${hh}:${mm}:${ss}` : `${hh}:${mm}:${ss}`;
}

function randomAlphabetString(length = 8) {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += VOUCHER_ALPHABET[bytes[i] % VOUCHER_ALPHABET.length];
  }
  return out;
}

function sanitizePrefix(prefix = 'SB') {
  const cleaned = String(prefix || 'SB')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
  return cleaned || 'SB';
}

function generateVoucherCode(prefix = 'SB', length = 8) {
  const cleanPrefix = sanitizePrefix(prefix);
  const token = randomAlphabetString(length);
  const formatted = token.length >= 8 ? `${token.slice(0, 4)}-${token.slice(4)}` : token;
  return `${cleanPrefix}-${formatted}`;
}

function normalizeMac(mac) {
  if (!mac) return '';
  const cleaned = String(mac).trim().toUpperCase().replace(/-/g, ':');
  return /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/.test(cleaned) &&
    cleaned !== '00:00:00:00:00:00' && !(parseInt(cleaned.slice(0,2),16)&1) ? cleaned : '';
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function csvCell(value) {
  const raw = String(value ?? '');
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

function normalizeTenantSlug(tenant) {
  if (tenant?.subdomain) return String(tenant.subdomain).trim().toLowerCase();
  if (tenant?.name) {
    return String(tenant.name)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }
  return String(tenant?._id || 'wifi');
}

async function resolvePublicTenant(tenantSlug) {
  const raw = String(tenantSlug || '').trim();
  if (!raw) throw httpError(400, 'Hotspot portal identifier is required.');

  if (mongoose.Types.ObjectId.isValid(raw)) {
    const byId = await Tenant.findById(raw).lean();
    if (byId) return byId;
  }

  const lower = raw.toLowerCase();
  const bySubdomain = await Tenant.findOne({ subdomain: lower }).lean();
  if (bySubdomain) return bySubdomain;

  const tenants = await Tenant.find({}).lean();
  const matches = tenants.filter((t) => normalizeTenantSlug(t) === lower);
  if (matches.length === 1) return matches[0];

  throw httpError(404, 'Hotspot portal not found.');
}

async function createVoucherBatch({
  tenantId,
  name,
  planId,
  quantity,
  prefix = 'SB',
  codeLength = 8,
  expiresAt = null,
  resellerId = null,
  createdBy = null,
  requestId,
}) {
  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > 1000) {
    throw httpError(400, 'Quantity must be an integer between 1 and 1000.');
  }
  const batchName = String(name || '').trim();
  if (!batchName) {
    throw httpError(400, 'Batch name is required.');
  }
  const identity=requestIdentity(tenantId,'voucher-batch',requestId,[String(planId),batchName,qty,sanitizePrefix(prefix),Number(codeLength)||8,expiresAt||null,String(resellerId||'')]);
  return financialTransaction(async()=>{
  const prior=await HotspotVoucherBatch.findOne({_id:identity.id,tenantId}).lean();
  if(prior){
    checkReplay(prior,identity);
    const vouchers=await HotspotVoucher.find({tenantId,batchId:prior._id}).sort({_id:1}).lean();
    if(vouchers.length!==prior.quantity)throw httpError(409,'Voucher batch requires reconciliation.');
    return {batch:prior,vouchers,plan:{_id:prior.planId,price:prior.unitPrice,deviceLimit:prior.deviceLimit},replayed:true};
  }
  if(resellerId&&!await Reseller.exists({_id:resellerId,tenantId,status:'active'}))throw httpError(404,'Reseller not found or inactive.');
  const plan = await HotspotPlan.findOne({ _id: planId, tenantId }).lean();
  if (!plan||plan.isActive===false) {
    throw httpError(404, 'Hotspot plan not found or inactive.');
  }

  if(!plan.routerId||!plan.mikrotikServer||!plan.mikrotikProfile||!await Router.exists({_id:plan.routerId,tenant:tenantId}))throw httpError(409,'Choose a valid router before issuing vouchers.');
  const parsedExpiry = expiresAt ? new Date(expiresAt) : null;
  if (parsedExpiry && Number.isNaN(parsedExpiry.getTime())) {
    throw httpError(400, 'Invalid batch expiry date.');
  }

  const cleanPrefix = sanitizePrefix(prefix);
  const length = Math.min(12, Math.max(6, Number(codeLength) || 8));

  const batch = await HotspotVoucherBatch.create({
    _id:identity.id,requestFingerprint:identity.fingerprint,
    tenantId,
    name: batchName,
    planId: plan._id,
    resellerId: resellerId || null,
    prefix: cleanPrefix,
    quantity: qty,
    unitPrice: Number(plan.planPrice || 0),
    deviceLimit: Number(plan.deviceLimit || 1),
    expiresAt: parsedExpiry,
    createdBy: createdBy ? String(createdBy) : null,
  });

  const codeSet = new Set();
  while (codeSet.size < qty) {
    codeSet.add(generateVoucherCode(cleanPrefix, length));
  }

  const voucherDocs = Array.from(codeSet).map((code) => ({
    tenantId,
    batchId: batch._id,
    planId: plan._id,
    planSnapshot:{planName:plan.planName,planDuration:plan.planDuration,planSpeed:plan.planSpeed,routerId:plan.routerId,mikrotikServer:plan.mikrotikServer,mikrotikProfile:plan.mikrotikProfile,macBinding:plan.macBinding,deviceLimit:plan.deviceLimit,dataCapMb:plan.dataCapMb},
    resellerId: resellerId || null,
    code,
    status: 'unused',
    price: Number(plan.planPrice || 0),
    deviceLimit: Number(plan.deviceLimit || 1),
    expiresAt: parsedExpiry,
  }));

  const vouchers = await HotspotVoucher.insertMany(voucherDocs);

  return {
    batch: batch.toObject(),
    plan: {
      _id: plan._id,
      name: plan.planName,
      price: plan.planPrice,
      duration: plan.planDuration,
      speed: plan.planSpeed,
      deviceLimit: plan.deviceLimit ?? 1,
    },
    vouchers: vouchers.map((v) => v.toObject()),
  };
  });
}

async function listVoucherBatches({ tenantId }) {
  const batches = await HotspotVoucherBatch.find({ tenantId })
    .populate('planId', 'planName planPrice planDuration planSpeed deviceLimit')
    .sort({ createdAt: -1 })
    .lean();

  if (!batches.length) return [];

  const batchIds = batches.map((b) => b._id);
  const counts = await HotspotVoucher.aggregate([
    { $match: { tenantId: new mongoose.Types.ObjectId(String(tenantId)), batchId: { $in: batchIds } } },
    { $group: { _id: { batchId: '$batchId', status: '$status' }, count: { $sum: 1 } } },
  ]);

  const countMap = new Map();
  for (const row of counts) {
    const key = String(row._id.batchId);
    if (!countMap.has(key)) {
      countMap.set(key, { unused: 0, provisioning:0,active: 0, expired: 0, revoked: 0 });
    }
    countMap.get(key)[row._id.status] = row.count;
  }

  return batches.map((batch) => {
    const stats = countMap.get(String(batch._id)) || {
      unused: 0,
      provisioning:0,
      active: 0,
      expired: 0,
      revoked: 0,
    };
    const plan = batch.planId || {};
    return {
      _id: batch._id,
      name: batch.name,
      prefix: batch.prefix,
      quantity: batch.quantity,
      unitPrice: batch.unitPrice,
      deviceLimit: batch.deviceLimit ?? 1,
      status: batch.status,
      resellerId: batch.resellerId || null,
      expiresAt: batch.expiresAt,
      createdAt: batch.createdAt,
      plan: {
        _id: plan._id || batch.planId,
        name: plan.planName || 'Plan',
        price: plan.planPrice ?? batch.unitPrice,
        duration: plan.planDuration || '',
        speed: plan.planSpeed || '',
      },
      stats,
    };
  });
}

async function getVoucherBatchDetail({ tenantId, batchId }) {
  const batch = await HotspotVoucherBatch.findOne({ _id: batchId, tenantId })
    .populate('planId')
    .lean();
  if (!batch) throw httpError(404, 'Voucher batch not found.');

  const vouchers = await HotspotVoucher.find({ tenantId, batchId: batch._id })
    .sort({ createdAt: 1 })
    .lean();

  return { batch, vouchers };
}

async function revokeVoucherBatch({ tenantId, batchId }) {
  const batch = await HotspotVoucherBatch.findOne({ _id: batchId, tenantId });
  if (!batch) throw httpError(404, 'Voucher batch not found.');

  const now = new Date();
  const result = await HotspotVoucher.updateMany(
    { tenantId, batchId: batch._id, status: 'unused' },
    { $set: { status: 'revoked', revokedAt: now } }
  );

  batch.status = 'revoked';
  await batch.save();

  return {
    batchId: batch._id,
    revokedCount: result.modifiedCount || 0,
  };
}

async function revokeVoucher({ tenantId, voucherId }) {
  const updated = await HotspotVoucher.findOneAndUpdate(
    { _id: voucherId, tenantId, status: 'unused' },
    { $set: { status: 'revoked', revokedAt: new Date() } },
    { new: true }
  ).lean();
  if (!updated) throw httpError(404, 'Unused voucher not found.');
  return updated;
}

async function exportBatchCsv({ tenantId, batchId }) {
  const { batch, vouchers } = await getVoucherBatchDetail({ tenantId, batchId });
  const plan = batch.planId || {};
  const header = ['Code', 'Batch', 'Plan', 'Price', 'Duration', 'Speed', 'DeviceLimit', 'Status', 'ExpiresAt'];
  const lines = [header.join(',')];
  for (const v of vouchers) {
    lines.push(
      [
        csvCell(v.code),
        csvCell(batch.name),
        csvCell(plan.planName || ''),
        csvCell(v.price),
        csvCell(plan.planDuration || ''),
        csvCell(plan.planSpeed || ''),
        csvCell(v.deviceLimit ?? 1),
        csvCell(v.status),
        csvCell(v.expiresAt ? new Date(v.expiresAt).toISOString() : ''),
      ].join(',')
    );
  }
  return {
    filename: `vouchers-${sanitizePrefix(batch.prefix)}-${String(batch._id).slice(-6)}.csv`,
    csv: lines.join('\n'),
  };
}

function renderPrintableCardsHtml({ tenant, batch, vouchers }) {
  const plan = batch.planId || {};
  const brandName = escapeHtml(tenant?.name || 'SwiftBridge Wi-Fi');
  const supportPhone = escapeHtml(tenant?.branding?.supportPhone || '');
  const primaryColor = /^#[0-9a-fA-F]{3,8}$/.test(String(tenant?.branding?.primaryColor || ''))
    ? tenant.branding.primaryColor
    : '#0f766e';

  const cards = vouchers
    .filter((v) => v.status === 'unused' || v.status === 'active')
    .map(
      (v) => `
      <div class="card">
        <div class="card-head">
          <span class="brand">${brandName}</span>
          <span class="price">KES ${escapeHtml(v.price)}</span>
        </div>
        <div class="plan">${escapeHtml(plan.planName || 'Wi-Fi Pass')}</div>
        <div class="meta">${escapeHtml(plan.planDuration || '')} &bull; ${escapeHtml(plan.planSpeed || '')} &bull; ${escapeHtml(v.deviceLimit ?? 1)} device(s)</div>
        <div class="code">${escapeHtml(v.code)}</div>
        <div class="foot">Connect to Wi-Fi and enter this code${supportPhone ? ` &bull; Help: ${supportPhone}` : ''}</div>
      </div>`
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(batch.name)} — Voucher Cards</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 16px; color: #0f172a; }
    .toolbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
    .print-btn { background: ${primaryColor}; color: #fff; border: 0; border-radius: 6px; padding: 8px 16px; cursor: pointer; font-weight: 600; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
    .card { border: 1px dashed #64748b; border-radius: 8px; padding: 10px 12px; page-break-inside: avoid; }
    .card-head { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid ${primaryColor}; padding-bottom: 4px; margin-bottom: 6px; }
    .brand { font-weight: 700; font-size: 13px; color: ${primaryColor}; }
    .price { font-weight: 700; font-size: 13px; }
    .plan { font-weight: 600; font-size: 12px; }
    .meta { font-size: 11px; color: #475569; margin-bottom: 8px; }
    .code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 16px; font-weight: 700; letter-spacing: 1px; text-align: center; background: #f1f5f9; padding: 6px; border-radius: 4px; }
    .foot { font-size: 10px; color: #64748b; margin-top: 6px; text-align: center; }
    @media print {
      .toolbar { display: none; }
      body { margin: 8mm; }
      .grid { grid-template-columns: repeat(3, 1fr); gap: 6mm; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div><strong>${escapeHtml(batch.name)}</strong> (${vouchers.length} vouchers)</div>
    <button class="print-btn" onclick="window.print()">Print / Save PDF</button>
  </div>
  <div class="grid">${cards}</div>
</body>
</html>`;
}

async function validateAndApplyPromo({ tenantId, code, planId, amount }) {
  const normalizedCode = String(code || '').trim().toUpperCase();
  const baseAmount = Number(amount || 0);
  if (!normalizedCode) {
    throw httpError(400, 'Promo code is required.');
  }

  const promo = await PromoCode.findOne({ tenantId, code: normalizedCode }).lean();
  if (!promo || !promo.isActive) {
    throw httpError(404, 'Promo code is invalid or inactive.');
  }

  const now = new Date();
  if (promo.validFrom && now < new Date(promo.validFrom)) {
    throw httpError(400, 'Promo code is not active yet.');
  }
  if (promo.validUntil && now > new Date(promo.validUntil)) {
    throw httpError(400, 'Promo code has expired.');
  }
  if (promo.maxUses > 0 && promo.usedCount >= promo.maxUses) {
    throw httpError(400, 'Promo code usage limit has been reached.');
  }
  if (promo.minAmount > 0 && baseAmount < promo.minAmount) {
    throw httpError(400, `Promo code requires a minimum amount of KES ${promo.minAmount}.`);
  }
  if (Array.isArray(promo.planIds) && promo.planIds.length > 0 && planId) {
    const allowed = promo.planIds.some((id) => String(id) === String(planId));
    if (!allowed) {
      throw httpError(400, 'Promo code does not apply to the selected plan.');
    }
  }

  let discountAmount = 0;
  if (promo.discountType === 'percent') {
    discountAmount = Math.round((baseAmount * Math.min(100, promo.discountValue)) / 100);
  } else {
    discountAmount = Math.round(promo.discountValue);
  }
  discountAmount = Math.min(baseAmount, Math.max(0, discountAmount));
  const finalAmount = Math.max(0, baseAmount - discountAmount);

  return {
    promo,
    baseAmount,
    discountAmount,
    finalAmount,
  };
}

// Preserve the old controlled batch-issuance switch. It is not a device authorization.
function voucherProvisioningEnabled(env=process.env){return env.WG_RELAY_ENABLED!=='true'&&env.HOTSPOT_VOUCHER_PROVISIONING_ENABLED==='true';}
// H01a has no authenticated NAS/session contract; no environment toggle may enable real activation.
function voucherActivationEnabled(){return false;}

async function redeemVoucher({
  tenantId,
  code,
  macAddress = '',
  phone = '',
  routerId, hotspotServer,
  provisionUser = ensureHotspotUser,
}) {
  const normalizedCode = String(code || '').trim().toUpperCase();
  if (!normalizedCode||normalizedCode.length>40) throw httpError(400, 'Voucher code is required.');
  // Production device writes require separate acceptance and an explicit router.
  if(process.env.WG_RELAY_ENABLED==='true'||(provisionUser===ensureHotspotUser&&!voucherActivationEnabled()))throw httpError(503,'Hotspot voucher provisioning is unavailable. Your voucher has not been used.');
  const now=new Date(),cleanMac=normalizeMac(macAddress),cleanPhone=String(phone||'').trim();
  const reserved=await financialTransaction(async()=>{
    const voucher=await HotspotVoucher.findOne({tenantId,code:normalizedCode});
    if(!voucher)throw httpError(404,'Voucher code not found.');
    if(voucher.status==='active'||voucher.status==='provisioning')throw httpError(409,'Voucher has already been claimed. Contact your ISP if access is unavailable.');
    if(voucher.status!=='unused'||(voucher.expiresAt&&voucher.expiresAt<=now))throw httpError(410,'Voucher is revoked or expired.');
    const saved=await HotspotPlan.findOne({_id:voucher.planId,tenantId}).lean();
    const plan=voucher.planSnapshot?{...voucher.planSnapshot.toObject(),_id:voucher.planId}:saved;
    if(!plan||!plan.routerId||!plan.mikrotikServer||!plan.mikrotikProfile)throw httpError(409,'Voucher plan is missing an approved router. Your voucher has not been used.');
    if(String(routerId||'')!==String(plan.routerId)||hotspotServer!==plan.mikrotikServer)throw httpError(409,'Voucher is not valid at this hotspot site. Your voucher has not been used.');
    if(plan.macBinding!==false&&!cleanMac)throw httpError(400,'A valid device MAC is required. Your voucher has not been used.');
    if(!await Router.exists({_id:plan.routerId,tenant:tenantId}))throw httpError(409,'Voucher router is unavailable. Your voucher has not been used.');
    const username='VCH'+randomAlphabetString(12),password=randomAlphabetString(8);
    const claimed=await HotspotVoucher.updateOne({_id:voucher._id,tenantId,status:'unused'},{$set:{status:'provisioning',usedByMac:cleanMac||null,usedByPhone:cleanPhone||null,hotspotUsername:username}});
    if(!claimed.modifiedCount)throw httpError(409,'Voucher has already been claimed.');
    const access=await HotspotAccess.create({tenantId,phone:cleanPhone||null,macAddress:cleanMac||null,planId:plan._id,
      routerId:plan.routerId,voucherId:voucher._id,username,passwordEncrypted:password,amountPaid:voucher.price,deviceLimit:voucher.deviceLimit||plan.deviceLimit||1,status:'pending'});
    return {voucher,plan,access,username,password};
  });
  const {voucher,plan,access,username,password}=reserved;
  try{
    const result=await provisionUser(String(tenantId),{serverId:String(plan.routerId),server:plan.mikrotikServer,profile:plan.mikrotikProfile,username,password,
      macAddress:plan.macBinding!==false&&cleanMac?cleanMac:undefined,limitUptime:formatDurationForRouterOs(plan.planDuration),comment:'SwiftBridge voucher '+String(voucher._id),requireNew:true});
    if(result?.ok!==true)throw new Error('Provisioning not confirmed');
    const expiresAt=new Date(Date.now()+parseDurationMs(plan.planDuration));
    await financialTransaction(async()=>{
      const activated=await HotspotVoucher.updateOne({_id:voucher._id,tenantId,status:'provisioning'},{$set:{status:'active',activatedAt:new Date(),expiresAt}});
      if(!activated.modifiedCount)throw new Error('Voucher changed during provisioning');
      const confirmed=await HotspotAccess.updateOne({_id:access._id,tenantId,status:'pending'},{$set:{status:'active',expiresAt}});
      if(!confirmed.modifiedCount)throw new Error('Access changed during provisioning');
    });
    return {accessId:access._id,voucherCode:voucher.code,username,password,expiresAt,provisioned:true,plan:{_id:plan._id,name:plan.planName,duration:plan.planDuration,speed:plan.planSpeed,deviceLimit:plan.deviceLimit??1}};
  }catch{
    // Router write or DB finalization may have succeeded before the connection
    // failed. Keep the voucher reserved and the access pending; do not create
    // more credentials, return a password, or report a working connection.
    throw httpError(503,'Voucher provisioning could not be confirmed. Contact your ISP to reconcile this voucher; do not purchase another.');
  }

}

function generateMikrotikCaptiveBundle({ tenant, portalBaseUrl, extraWalledGardenHosts = [] }) {
  const slug = normalizeTenantSlug(tenant);
  const input=String(portalBaseUrl||'https://app.swiftbridge.local');
  let base;
  try{base=new URL(input);}catch{throw httpError(400,'Invalid HTTPS portal origin.');}
  const hostPattern=/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
  if(base.protocol!=='https:'||base.username||base.password||base.port||base.pathname!=='/'||base.search||base.hash||!hostPattern.test(base.hostname))throw httpError(400,'Invalid HTTPS portal origin.');
  if(extraWalledGardenHosts.some(host=>!hostPattern.test(host)))throw httpError(400,'Invalid exact walled-garden hostname.');
  const cleanBase=base.origin;
  const portalUrl = `${cleanBase}/hotspot/${encodeURIComponent(slug)}`;

  let portalHost = 'app.swiftbridge.local';
  try {
    portalHost = new URL(cleanBase).hostname;
  } catch {
    // keep default
  }

  const hosts = Array.from(
    new Set(
      [
        portalHost,
        'api.safaricom.co.ke',
        'sandbox.safaricom.co.ke',
        ...extraWalledGardenHosts.map((h) => String(h || '').trim()).filter(Boolean),
      ].filter(Boolean)
    )
  );

  const loginHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Redirecting to ${escapeHtml(tenant?.name || 'Wi-Fi')} Portal</title>
  <meta http-equiv="refresh" content="0; url=${portalUrl}?mac=$(mac-esc)&amp;ip=$(ip-esc)&amp;error=$(error-esc)" />
</head>
<body style="font-family:sans-serif;text-align:center;padding:40px;">
  <p>Redirecting to <strong>${escapeHtml(tenant?.name || 'Wi-Fi')}</strong> Hotspot Portal...</p>
  <form id="redirect" method="get" action="${portalUrl}">
    <input type="hidden" name="mac" value="$(mac)" />
    <input type="hidden" name="ip" value="$(ip)" />
    <input type="hidden" name="error" value="$(error)" />
    <button type="submit">Continue to Wi-Fi Portal</button>
  </form>
  <script>document.getElementById('redirect').submit();</script>
</body>
</html>`;

  const walledGardenScript = [
    `# SwiftBridge Hotspot Walled Garden`,
    `/ip hotspot walled-garden`,
    ...hosts.map((host) => `add dst-host="${host}" action=allow comment="swiftbridge-portal"`),
    `/ip hotspot walled-garden ip`,
    `# Optional: allow your billing server static IP if using IP-based API`,
    `# add dst-address=<BILLING_SERVER_IP> action=allow comment="swiftbridge-portal"`,
  ].join('\n');

  return {
    tenantSlug: slug,
    portalUrl,
    walledGardenHosts: hosts,
    loginHtml,
    walledGardenScript,
  };
}

module.exports = {
  parseDurationMs,
  formatDurationForRouterOs,
  generateVoucherCode,
  normalizeMac,
  normalizeTenantSlug,
  resolvePublicTenant,
  createVoucherBatch,
  listVoucherBatches,
  getVoucherBatchDetail,
  revokeVoucherBatch,
  revokeVoucher,
  exportBatchCsv,
  renderPrintableCardsHtml,
  validateAndApplyPromo,
  redeemVoucher,
  voucherProvisioningEnabled,
  voucherActivationEnabled,
  generateMikrotikCaptiveBundle,
};
