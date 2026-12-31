'use strict';

const mongoose = require('mongoose');

const HotspotVoucherBatchSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true,
    },
    requestFingerprint:{type:String,immutable:true,default:null},
    name: { type: String, required: true, trim: true },
    planId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'HotspotPlan',
      required: true,
    },
    resellerId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
      index: true,
    },
    prefix: { type: String, default: 'SB', uppercase: true, trim: true },
    quantity: { type: Number, required: true, min: 1, max: 1000 },
    unitPrice: { type: Number, required: true, min: 0 },
    deviceLimit: { type: Number, default: 1, min: 1, max: 20 },
    expiresAt: { type: Date, default: null },
    status: {
      type: String,
      enum: ['active', 'revoked'],
      default: 'active',
      index: true,
    },
    createdBy: { type: String, default: null },
  },
  { timestamps: true }
);

HotspotVoucherBatchSchema.index({ tenantId: 1, createdAt: -1 });

module.exports = mongoose.model('HotspotVoucherBatch', HotspotVoucherBatchSchema);
