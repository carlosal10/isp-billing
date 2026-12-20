'use strict';

const mongoose = require('mongoose');

const PromoCodeSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true,
    },
    code: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
    },
    description: { type: String, default: '', trim: true },
    discountType: {
      type: String,
      enum: ['percent', 'fixed'],
      required: true,
    },
    discountValue: { type: Number, required: true, min: 0 },
    maxUses: { type: Number, default: 0, min: 0 },
    usedCount: { type: Number, default: 0, min: 0 },
    minAmount: { type: Number, default: 0, min: 0 },
    planIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'HotspotPlan' }],
      default: [],
    },
    validFrom: { type: Date, default: null },
    validUntil: { type: Date, default: null },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

PromoCodeSchema.index({ tenantId: 1, code: 1 }, { unique: true });

module.exports = mongoose.model('PromoCode', PromoCodeSchema);
