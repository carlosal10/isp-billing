'use strict';

const Reseller = require('../models/Reseller');
const ResellerLedgerEntry = require('../models/ResellerLedgerEntry');
const HotspotPlan = require('../models/HotspotPlan');
const {financialTransaction}=require('./financialTransaction');
const {requestIdentity,checkReplay}=require('./hotspotRequestIdentity');
const HotspotVoucherBatch=require('../models/HotspotVoucherBatch');
const HotspotVoucher=require('../models/HotspotVoucher');
const { createVoucherBatch } = require('./hotspotVoucherService');

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function normalizeCode(code, name) {
  const raw = String(code || name || '')
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 16);
  return raw || `AG-${Date.now().toString(36).toUpperCase()}`;
}

async function createReseller({
  tenantId,
  name,
  code,
  phone = '',
  email = '',
  commissionPercent = 10,
  notes = '',
}) {
  const cleanName = String(name || '').trim();
  if (!cleanName) throw httpError(400, 'Reseller name is required.');
  const comm = Number(commissionPercent);
  if (!Number.isFinite(comm) || comm < 0 || comm > 80) {
    throw httpError(400, 'Commission must be between 0% and 80%.');
  }
  const reseller = await Reseller.create({
    tenantId,
    name: cleanName,
    code: normalizeCode(code, cleanName),
    phone: String(phone || '').trim(),
    email: String(email || '').trim().toLowerCase(),
    commissionPercent: comm,
    notes: String(notes || '').trim(),
  });
  return reseller.toObject();
}

async function listResellers({ tenantId }) {
  return Reseller.find({ tenantId }).sort({ createdAt: -1 }).lean();
}

async function updateReseller({ tenantId, resellerId, patch = {} }) {
  const update = {};
  if (patch.name !== undefined) update.name = String(patch.name).trim();
  if (patch.phone !== undefined) update.phone = String(patch.phone).trim();
  if (patch.email !== undefined) update.email = String(patch.email).trim().toLowerCase();
  if (patch.notes !== undefined) update.notes = String(patch.notes).trim();
  if (patch.status !== undefined && ['active', 'suspended'].includes(patch.status)) {
    update.status = patch.status;
  }
  if (patch.commissionPercent !== undefined) {
    const comm = Number(patch.commissionPercent);
    if (!Number.isFinite(comm) || comm < 0 || comm > 80) {
      throw httpError(400, 'Commission must be between 0% and 80%.');
    }
    update.commissionPercent = comm;
  }
  const updated = await Reseller.findOneAndUpdate(
    { _id: resellerId, tenantId },
    { $set: update },
    { new: true, runValidators: true }
  ).lean();
  if (!updated) throw httpError(404, 'Reseller not found.');
  return updated;
}

async function topUpResellerFloat({
  tenantId,
  resellerId,
  amount,
  reference = '',
  note = '',
  actor = null, requestId,
}) {
  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0) {
    throw httpError(400, 'Top-up amount must be greater than zero.');
  }

  const identity=requestIdentity(tenantId,'reseller-topup',requestId,[String(resellerId),value,String(reference||'').trim(),String(note||'').trim()]);
  return financialTransaction(async()=>{
  const prior=await ResellerLedgerEntry.findOne({_id:identity.id,tenantId}).lean();
  if(prior){
    checkReplay(prior,identity);
    const reseller=await Reseller.findOne({_id:resellerId,tenantId}).lean();
    if(!reseller)throw httpError(409,'Top-up requires reconciliation.');
    return {reseller,ledgerEntry:prior,replayed:true};
  }
  const updated = await Reseller.findOneAndUpdate(
    { _id: resellerId, tenantId },
    { $inc: { floatBalance: value } },
    { new: true }
  ).lean();
  if (!updated) throw httpError(404, 'Reseller not found.');

  const entry = await ResellerLedgerEntry.create({
    _id:identity.id,requestFingerprint:identity.fingerprint,
    tenantId,
    resellerId: updated._id,
    type: 'topup',
    amount: value,
    balanceAfter: updated.floatBalance,
    reference: String(reference || '').trim(),
    note: String(note || 'Float wallet top-up').trim(),
    actor: actor ? String(actor) : null,
  });

  return { reseller: updated, ledgerEntry: entry.toObject() };
  });
}

async function purchaseVoucherBatchForReseller({
  tenantId,
  resellerId,
  planId,
  quantity,
  batchName,
  prefix,
  actor = null, requestId,
}) {
  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > 1000) {
    throw httpError(400, 'Quantity must be an integer between 1 and 1000.');
  }

  const identity=requestIdentity(tenantId,'reseller-purchase',requestId,[String(resellerId),String(planId),qty,String(batchName||''),String(prefix||'')]);
  return financialTransaction(async()=>{
  const prior=await ResellerLedgerEntry.findOne({_id:identity.id,tenantId}).lean();
  if(prior){
    checkReplay(prior,identity);
    const reseller=await Reseller.findOne({_id:resellerId,tenantId}).lean();
    const batch=await HotspotVoucherBatch.findOne({_id:prior.reference,tenantId,resellerId}).lean();
    if(!reseller||!batch||!prior.pricing||await HotspotVoucher.countDocuments({tenantId,batchId:batch._id})!==batch.quantity)throw httpError(409,'Voucher purchase requires reconciliation.');
    return {reseller,pricing:prior.pricing,ledgerEntry:prior,batch,vouchersCount:batch.quantity,replayed:true};
  }
  const reseller=await Reseller.findOne({ _id: resellerId, tenantId }).lean();
  const plan=await HotspotPlan.findOne({ _id: planId, tenantId }).lean();
  if (!reseller) throw httpError(404, 'Reseller not found.');
  if (reseller.status !== 'active') throw httpError(409, 'Reseller account is suspended.');
  if (!plan||plan.isActive===false) throw httpError(404, 'Hotspot plan not found or inactive.');

  const grossAmount = Number(plan.planPrice || 0) * qty;
  const commissionAmount = Math.round((grossAmount * Number(reseller.commissionPercent || 0)) / 100);
  const netDebit = Math.max(0, grossAmount - commissionAmount);

  // Atomic balance check + debit to prevent negative float race conditions
  const debited = await Reseller.findOneAndUpdate(
    {
      _id: reseller._id,
      tenantId,
      status: 'active',
      floatBalance: { $gte: netDebit },
    },
    { $inc: { floatBalance: -netDebit } },
    { new: true }
  ).lean();

  if (!debited) {
    throw httpError(
      402,
      `Insufficient reseller float balance. Required KES ${netDebit} (gross KES ${grossAmount} minus KES ${commissionAmount} commission).`
    );
  }

  const batchResult = await createVoucherBatch({
    tenantId,
    name: batchName || `${reseller.name} — ${plan.planName} (${qty})`,
    planId: plan._id,
    quantity: qty,
    prefix: prefix || reseller.code.slice(0, 4),
    resellerId: reseller._id,
    createdBy: actor,
    requestId:'purchase_'+identity.id,
  });

  const ledgerEntry = await ResellerLedgerEntry.create({
    _id:identity.id,requestFingerprint:identity.fingerprint,pricing:{grossAmount,commissionAmount,netDebit},
    tenantId,
    resellerId: reseller._id,
    type: 'voucher_purchase',
    amount: -netDebit,
    balanceAfter: debited.floatBalance,
    reference: String(batchResult.batch._id),
    note: `Purchased ${qty}x ${plan.planName} (Gross KES ${grossAmount}, Commission KES ${commissionAmount})`,
    actor: actor ? String(actor) : null,
  });

  return {
    reseller: debited,
    pricing: { grossAmount, commissionAmount, netDebit },
    ledgerEntry: ledgerEntry.toObject(),
    batch: batchResult.batch,
    vouchersCount: batchResult.vouchers.length,
  };
  });
}

async function listResellerLedger({ tenantId, resellerId, limit = 100 }) {
  return ResellerLedgerEntry.find({ tenantId, resellerId })
    .sort({ createdAt: -1 })
    .limit(Math.min(500, Math.max(1, Number(limit) || 100)))
    .lean();
}

module.exports = {
  createReseller,
  listResellers,
  updateReseller,
  topUpResellerFloat,
  purchaseVoucherBatchForReseller,
  listResellerLedger,
};
