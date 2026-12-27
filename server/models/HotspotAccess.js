// models/HotspotAccess.js
const mongoose = require('mongoose');
const { encryptField } = require('../security/fieldEncryption');

const hotspotAccessSchema = new mongoose.Schema(
  {
    // Tenant scope
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', index: true, required: true },

    phone: String,
    macAddress: String,
    planId: { type: mongoose.Schema.Types.ObjectId, ref: 'HotspotPlan' },
    username: String,
    // Credentials are returned once at activation time, but never stored in plaintext.
    passwordEncrypted: { type: String, set: encryptField, select: false },
    routerId:{type:mongoose.Schema.Types.ObjectId,ref:'MikroTikConnection',default:null},
    voucherId: { type: mongoose.Schema.Types.ObjectId, ref: 'HotspotVoucher', default: null },
    promoCode: { type: String, default: null },
    paymentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', default: null },
    checkoutRequestId: { type: String, default: null, index: true },
    amountPaid: { type: Number, default: 0 },
    deviceLimit: { type: Number, default: 1 },
    status: {
      type: String,
      enum: ['pending', 'active', 'expired', 'failed'],
      default: 'active',
      index: true,
    },
    expiresAt: Date,
  },
  { timestamps: true }
);

module.exports = mongoose.model('HotspotAccess', hotspotAccessSchema);
