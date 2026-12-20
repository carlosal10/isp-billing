'use strict';

const mongoose = require('mongoose');

const ResellerSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true,
    },
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, uppercase: true, trim: true },
    phone: { type: String, trim: true, default: '' },
    email: { type: String, trim: true, lowercase: true, default: '' },
    commissionPercent: { type: Number, default: 10, min: 0, max: 80 },
    floatBalance: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ['active', 'suspended'],
      default: 'active',
      index: true,
    },
    notes: { type: String, trim: true, default: '' },
  },
  { timestamps: true }
);

ResellerSchema.index({ tenantId: 1, code: 1 }, { unique: true });

module.exports = mongoose.model('Reseller', ResellerSchema);
