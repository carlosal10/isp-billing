'use strict';
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  tenantId: {type: mongoose.Schema.Types.ObjectId, required: true, immutable: true},
  routerId: {type: mongoose.Schema.Types.ObjectId, required: true, immutable: true},
  assignmentId: {type: mongoose.Schema.Types.ObjectId, required: true, immutable: true},
  customerId: {type: mongoose.Schema.Types.ObjectId, required: true, immutable: true},
  actorId: {type: mongoose.Schema.Types.ObjectId, required: true, immutable: true},
  grantGeneration: {type: String, required: true, select: false},
  snapshotDigest: {type: String, required: true, select: false},
  status: {type: String, enum: ['reviewed','executing','confirmed','unconfirmed','refused'], default: 'reviewed'},
  expiresAt: {type: Date, required: true},
  completedAt: Date,
  networkWorkCompleted: {type:Boolean,default:false},
  accessWorkCompleted: {type:Boolean,default:false},
}, {timestamps: true});
schema.index({tenantId:1, assignmentId:1, createdAt:-1});
schema.index({expiresAt:1},{expireAfterSeconds:604800});
module.exports = mongoose.model('LocalPppReconciliation', schema);
