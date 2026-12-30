'use strict';
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  tenantId: {type: mongoose.Schema.Types.ObjectId, required: true, immutable: true},
  routerId: {type: mongoose.Schema.Types.ObjectId, required: true, immutable: true},
  transport: {type: String, enum: ['legacy','managed'], required: true},
  tunnelHost: {type: String, required: true},
  fingerprint: {type: String, required: true, select: false},
  generation: {type: String, required: true},
  approvedBy: {type: mongoose.Schema.Types.ObjectId, required: true},
  approvedAt: {type: Date, required: true},
  lastConfirmedAt: Date,
  revokedAt: {type: Date, default: null},
  revokedBy: {type: mongoose.Schema.Types.ObjectId, default: null},
}, {timestamps: true});
schema.index({tenantId: 1, routerId: 1}, {unique: true});
module.exports = mongoose.model('LocalPppControlGrant', schema);
