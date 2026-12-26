'use strict';
const mongoose = require('mongoose');

// Only platform administrators may authorize these bindings. Tenant-owned router
// records and WireGuardHub/Peer settings are deliberately NOT trusted routes.
const schema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  routerId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  tunnelHost: { type: String, required: true, immutable: true },
  peerPublicKey: { type: String, required: true, immutable: true },
  enabled: { type: Boolean, default: true, required: true },
  approvedBy: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  revokedAt: { type: Date, default: null },
  revokedBy: { type: mongoose.Schema.Types.ObjectId, default: null }
}, { timestamps: true });
schema.index({ tenantId: 1, routerId: 1 }, { unique: true });
schema.index({ tunnelHost: 1 }, { unique: true });
schema.index({ peerPublicKey: 1 }, { unique: true });
module.exports = mongoose.model('ManagedWireGuardRoute', schema);
