const mongoose = require('mongoose');
const {encryptField}=require('../security/fieldEncryption');

const HotspotPlanSchema = new mongoose.Schema(
  {
    // Tenant scope
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', index: true, required: true },

    planName: { type: String, required: true },
    planPrice: { type: Number, required: true,min:0 },
    planDuration: { type: String, required: true }, // e.g. '1h', '1d'
    planSpeed: { type: String, required: true },     // e.g. '2M/1M'
    mikrotikServer: { type: String, required: true },
    mikrotikProfile: { type: String, required: true },
    routerId:{type:mongoose.Schema.Types.ObjectId,ref:'MikroTikConnection',default:null},
    sharedSecret: { type: String, default: '',set:encryptField,select:false },
    description: { type: String, default: '', trim: true },
    deviceLimit: { type: Number, default: 1, min: 1, max: 20 },
    macBinding: { type: Boolean, default: true },
    dataCapMb: { type: Number, default: 0, min: 0 },
    isActive: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

module.exports = mongoose.model('HotspotPlan', HotspotPlanSchema);
