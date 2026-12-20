// models/MikroTikConnection.js
const mongoose = require("mongoose");
const { encryptField } = require('../security/fieldEncryption');
const { validRouterHost } = require('../services/routerConnectionDiagnostics');

function isMacAddress(value) {
  return /^[0-9a-f]{2}([:-][0-9a-f]{2}){5}$/i.test(String(value || "").trim());
}

const MikroTikConnectionSchema = new mongoose.Schema(
  {
    tenant: { type: mongoose.Schema.Types.ObjectId, ref: "Tenant", required: true, index: true },
    name: { type: String, required: true, trim: true, default: 'default' }, // human label (e.g., "HQ-Router")
    host: { type: String, required: true, trim: true },
    port: { type: Number, default: 8728, min: 1, max: 65535 },
    username: { type: String, required: true, trim: true },
    password: { type: String, required: true, set: encryptField },
    tls: { type: Boolean, default: false },
    timeout: { type: Number, default: 15000, min: 1000, max: 60000 },
    primary: { type: Boolean, default: false }, // mark one as default per tenant
    site: { type: String, trim: true },
    tags: { type: [String], default: [] },
    connectionMode: { type: String, enum: ['direct', 'wireguard'], default: 'direct' },
    wireguardPeerId: { type: mongoose.Schema.Types.ObjectId, ref: 'WireGuardPeer', default: null },
    location: {
      lat: { type: Number, default: null },
      lng: { type: Number, default: null },
      towerName: { type: String, trim: true, default: '' },
    },
    // optional metadata
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    lastVerifiedAt: { type: Date },
  },
  { timestamps: true }
);

// Basic host+port sanity
MikroTikConnectionSchema.path("host").validate(function (v) {
  return validRouterHost(v) && !isMacAddress(v);
}, "Invalid host");

// Unique name per tenant (ignore docs missing name during migration)
MikroTikConnectionSchema.index(
  { tenant: 1, name: 1 },
  { unique: true, partialFilterExpression: { name: { $type: 'string', $gt: '' } } }
);
// Prevent duplicate host:port per tenant (ignore docs missing host)
MikroTikConnectionSchema.index(
  { tenant: 1, host: 1, port: 1 },
  { unique: true, partialFilterExpression: { host: { $type: 'string', $gt: '' }, port: { $type: 'number' } } }
);

module.exports = mongoose.model("MikroTikConnection", MikroTikConnectionSchema);
