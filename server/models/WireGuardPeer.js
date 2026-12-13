'use strict';

const mongoose = require('mongoose');
const { encryptField } = require('../security/fieldEncryption');
const { isValidAllowedCidr, isValidWireGuardKey } = require('../services/wireguardCryptoService');

const WireGuardPeerSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    peerType: { type: String, enum: ['mikrotik', 'radius', 'server'], default: 'mikrotik', index: true },
    routerId: { type: mongoose.Schema.Types.ObjectId, ref: 'MikroTikConnection', default: null, index: true },
    radiusServerId: { type: mongoose.Schema.Types.ObjectId, ref: 'RadiusServer', default: null, index: true },
    tunnelIp: { type: String, required: true, trim: true },
    extraAllowedCidrs: {
      type: [String],
      default: [],
      validate: {
        validator: (list) => Array.isArray(list) && list.every((item) => isValidAllowedCidr(item)),
        message: 'Extra allowed CIDRs must be valid IPv4 CIDR blocks',
      },
    },
    publicKey: {
      type: String,
      required: true,
      trim: true,
      validate: {
        validator: (value) => isValidWireGuardKey(value),
        message: 'Invalid WireGuard public key',
      },
    },
    privateKey: { type: String, default: null, set: encryptField, select: false },
    presharedKey: { type: String, default: null, set: encryptField, select: false },
    hasManagedPrivateKey: { type: Boolean, default: false },
    hasPresharedKey: { type: Boolean, default: false },
    persistentKeepalive: { type: Number, default: 25, min: 0, max: 300 },
    routerApiPort: { type: Number, default: 8729, min: 1, max: 65535 },
    routerApiTls: { type: Boolean, default: true },
    enabled: { type: Boolean, default: true, index: true },
    notes: { type: String, trim: true, maxlength: 500, default: '' },
    lastHandshakeAt: { type: Date, default: null },
    lastEndpoint: { type: String, trim: true, default: null },
    rxBytes: { type: Number, default: 0, min: 0 },
    txBytes: { type: Number, default: 0, min: 0 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, versionKey: false }
);

WireGuardPeerSchema.index({ tenantId: 1, name: 1 }, { unique: true });
WireGuardPeerSchema.index({ tenantId: 1, tunnelIp: 1 }, { unique: true });
WireGuardPeerSchema.index({ tenantId: 1, publicKey: 1 }, { unique: true });

module.exports = mongoose.model('WireGuardPeer', WireGuardPeerSchema);
