'use strict';

const mongoose = require('mongoose');
const { encryptField } = require('../security/fieldEncryption');
const { validRouterHost } = require('../services/routerConnectionDiagnostics');
const { parseIpv4Cidr, isIpv4InSubnet, isValidWireGuardKey } = require('../services/wireguardCryptoService');

const WireGuardHubSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true, unique: true, index: true },
    interfaceName: {
      type: String,
      trim: true,
      default: 'wg0',
      match: /^[a-zA-Z0-9_-]{1,15}$/,
    },
    endpointHost: {
      type: String,
      required: true,
      trim: true,
      validate: {
        validator: (value) => validRouterHost(value),
        message: 'Endpoint host must be a valid IP address or hostname',
      },
    },
    listenPort: { type: Number, default: 51820, min: 1, max: 65535 },
    subnetCidr: {
      type: String,
      required: true,
      trim: true,
      default: '10.77.0.0/24',
      validate: {
        validator: (value) => Boolean(parseIpv4Cidr(value)),
        message: 'Subnet CIDR must be a valid IPv4 network between /16 and /30',
      },
    },
    hubAddress: {
      type: String,
      required: true,
      trim: true,
      default: '10.77.0.1',
    },
    privateKey: { type: String, required: true, set: encryptField, select: false },
    publicKey: {
      type: String,
      required: true,
      trim: true,
      validate: {
        validator: (value) => isValidWireGuardKey(value),
        message: 'Invalid WireGuard public key',
      },
    },
    mtu: { type: Number, default: 1420, min: 1280, max: 1500 },
    defaultKeepaliveSeconds: { type: Number, default: 25, min: 0, max: 300 },
    dns: { type: String, trim: true, default: '' },
    enabled: { type: Boolean, default: true },
    lastSyncedAt: { type: Date, default: null },
    lastSyncAgent: { type: String, trim: true, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, versionKey: false }
);

WireGuardHubSchema.pre('validate', function validateHubAddress() {
  if (this.subnetCidr && this.hubAddress && !isIpv4InSubnet(this.hubAddress, this.subnetCidr)) {
    this.invalidate('hubAddress', 'Hub address must belong to the configured WireGuard subnet CIDR');
  }
});

module.exports = mongoose.model('WireGuardHub', WireGuardHubSchema);
