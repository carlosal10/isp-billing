'use strict';
const mongoose = require('mongoose');

// Only platform administrators may authorize these bindings. Tenant-owned router
// records and WireGuardHub/Peer settings are deliberately NOT trusted routes.
const schema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  routerId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  tunnelHost: { type: String, required: true, immutable: true },
  peerPublicKey: { type: String, required: true, immutable: true },
  origin: { type: String, enum: ['external','enrollment'], default: 'external', immutable: true },
  enabled: { type: Boolean, default: false, required: true },
  requestedBy: { type: mongoose.Schema.Types.ObjectId, default: null, immutable: true },
  tenantSlot: { type: Number, min: 1, max: 50, immutable: true },
  approvedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  revokedAt: { type: Date, default: null },
  revokedBy: { type: mongoose.Schema.Types.ObjectId, default: null }
}, { timestamps: true });
schema.index({ tenantId: 1, routerId: 1 }, { unique: true });
schema.index({ tenantId: 1, tenantSlot: 1 }, { unique: true, partialFilterExpression: { tenantSlot: { $type: 'number' } } });
schema.index({ tunnelHost: 1 }, { unique: true });
schema.index({ peerPublicKey: 1 }, { unique: true });
module.exports = mongoose.model('ManagedWireGuardRoute', schema);
