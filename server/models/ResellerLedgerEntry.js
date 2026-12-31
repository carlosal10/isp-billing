'use strict';

const mongoose = require('mongoose');

const ResellerLedgerEntrySchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true,
    },
    resellerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Reseller',
      required: true,
      index: true,
    },
    requestFingerprint:{type:String,immutable:true,default:null},
    type: {
      type: String,
      enum: ['topup', 'voucher_purchase', 'commission', 'adjustment'],
      required: true,
    },
    amount: { type: Number, required: true },
    balanceAfter: { type: Number, required: true },
    reference: { type: String, trim: true, default: '' },
    note: { type: String, trim: true, default: '' },
    pricing:{type:new mongoose.Schema({grossAmount:Number,commissionAmount:Number,netDebit:Number},{_id:false}),default:null,immutable:true},
    actor: { type: String, default: null },
  },
  { timestamps: true }
);

ResellerLedgerEntrySchema.index({ tenantId: 1, resellerId: 1, createdAt: -1 });

module.exports = mongoose.model('ResellerLedgerEntry', ResellerLedgerEntrySchema);
