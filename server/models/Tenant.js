// server/models/Tenant.js

const mongoose = require("mongoose");
const { encryptField } = require("../security/fieldEncryption");
const TenantSchema = new mongoose.Schema(
  {
    name: { type: String, unique: true, required: true, index: true },
    // Optional subdomain (e.g., acme => acme.<ROOT_DOMAIN>)
    subdomain: { type: String, unique: true, sparse: true, index: true },
  // Optional account number prefix, e.g., 'FML-' or 'FUNNET-'
  accountPrefix: { type: String, trim: true },
  // Optional pool of static IP addresses that can be automatically assigned to
  // customers with static connections. Each tenant can define a list of
  // available IP addresses here. When creating a new static customer without
  // specifying an IP, the system will allocate the next free IP from this
  // pool. IP addresses should be strings (e.g. "192.168.10.10").
    staticIpPool: {
      type: [String],
      default: [],
      validate: {
        validator: function (arr) {
          return Array.isArray(arr) && arr.every((item) => typeof item === 'string');
        },
        message: 'staticIpPool must be an array of strings',
      },
    },
    branding: {
      logoUrl: { type: String, trim: true, default: '' },
      primaryColor: { type: String, trim: true, default: '#0f766e' },
      accentColor: { type: String, trim: true, default: '#0284c7' },
      supportPhone: { type: String, trim: true, default: '' },
      supportWhatsapp: { type: String, trim: true, default: '' },
      supportEmail: { type: String, trim: true, default: '' },
      customDomain: { type: String, trim: true, lowercase: true, default: '' },
      portalWelcome: { type: String, trim: true, default: '' },
      receiptFooter: { type: String, trim: true, default: '' },
    },
    taxProfile: {
      kraPin: { type: String, trim: true, uppercase: true, default: '' },
      vatEnabled: { type: Boolean, default: false },
      vatRatePercent: { type: Number, default: 16, min: 0, max: 100 },
      pricingMode: { type: String, enum: ['inclusive', 'exclusive'], default: 'inclusive' },
      etimsEnabled: { type: Boolean, default: false },
      etimsMode: { type: String, enum: ['sandbox', 'oscu', 'vscu'], default: 'sandbox' },
      etimsEndpoint: { type: String, trim: true, default: '' },
      etimsBranchId: { type: String, trim: true, default: '00' },
      etimsDeviceSerial: { type: String, trim: true, default: '' },
      etimsApiKey: { type: String, set: encryptField, select: false },
    },
  },
  { timestamps: true }
);
module.exports = mongoose.model("Tenant", TenantSchema);
