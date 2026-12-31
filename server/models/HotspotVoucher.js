'use strict';

const mongoose = require('mongoose');

const HotspotVoucherSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true,
    },
    batchId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'HotspotVoucherBatch',
      required: true,
      index: true,
    },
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
    planSnapshot:{type:new mongoose.Schema({
      planName:String,planDuration:String,planSpeed:String,routerId:mongoose.Schema.Types.ObjectId,mikrotikServer:String,mikrotikProfile:String,macBinding:Boolean,deviceLimit:Number,dataCapMb:Number
    },{_id:false}),default:null,immutable:true},
    code: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
    },
    status: {
      type: String,
      enum: ['unused', 'provisioning', 'active', 'expired', 'revoked'],
      default: 'unused',
      index: true,
    },
    price: { type: Number, required: true, min: 0 },
    deviceLimit: { type: Number, default: 1, min: 1, max: 20 },
    usedByMac: { type: String, default: null },
    usedByPhone: { type: String, default: null },
    hotspotUsername: { type: String, default: null },
    activatedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

HotspotVoucherSchema.index({ tenantId: 1, code: 1 }, { unique: true });
HotspotVoucherSchema.index({ tenantId: 1, batchId: 1, status: 1 });

module.exports = mongoose.model('HotspotVoucher', HotspotVoucherSchema);
