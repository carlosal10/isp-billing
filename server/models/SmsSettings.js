const mongoose = require('mongoose');
const { encryptField } = require('../security/fieldEncryption');

const SmsSettingsSchema = new mongoose.Schema(
  {
    // Tenant scope
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true },

    enabled: { type: Boolean, default: false },
    defaultLanguage: { type: String, default: 'en' },
    senderId: { type: String, default: '' },

    primaryProvider: {
      type: String,
      enum: ['twilio', 'africastalking', 'textsms', 'advanta', 'celcom', 'hostpinnacle'],
      default: 'twilio',
    },
    fallbackEnabled: { type: Boolean, default: false },

    // Provider credentials (optional, per-tenant)
    twilio: {
      accountSid: { type: String, set: encryptField },
      authToken: { type: String, set: encryptField },
      from: String,
    },
    africastalking: {
      apiKey: { type: String, set: encryptField },
      username: { type: String, set: encryptField },
      from: String,
      useSandbox: { type: Boolean, default: false },
    },
    textsms: {
      apiKey: { type: String, set: encryptField },
      partnerId: { type: String, set: encryptField },
      sender: String,
      baseUrl: String,
    },
    advanta: {
      apiKey: { type: String, set: encryptField },
      partnerId: { type: String, set: encryptField },
      shortcode: String,
      baseUrl: String,
    },
    celcom: {
      apiKey: { type: String, set: encryptField },
      partnerId: { type: String, set: encryptField },
      shortcode: String,
      baseUrl: String,
    },
    hostpinnacle: {
      apiKey: { type: String, set: encryptField },
      userId: { type: String, set: encryptField },
      password: { type: String, set: encryptField },
      senderId: String,
      baseUrl: String,
    },
    whatsapp: {
      enabled: { type: Boolean, default: false },
      phoneNumberId: String,
      businessAccountId: String,
      accessToken: { type: String, set: encryptField },
      verifyToken: { type: String, set: encryptField },
      appSecret: { type: String, set: encryptField },
      apiVersion: { type: String, default: 'v21.0' },
    },
    email: {
      enabled: { type: Boolean, default: false },
      transport: { type: String, enum: ['resend','smtp'], default: 'smtp' },
      apiKey: { type: String, set: encryptField },
      host: String,
      port: { type: Number, default: 587 },
      secure: { type: Boolean, default: false },
      user: String,
      password: { type: String, set: encryptField },
      fromName: String,
      fromEmail: String,
    },

    // Simple schedule config (days/hours before expiry)
    schedule: {
      reminder5Days: { type: Boolean, default: true },
      reminder3Days: { type: Boolean, default: true },
      dueWarnHours: { type: Number, default: 4 },
    },

    // Automation toggles
    autoSendOnCreate: { type: Boolean, default: false },
    autoSendOnPlanChange: { type: Boolean, default: false },
    autoTemplateType: { type: String, default: 'payment-link' },
  },
  { timestamps: true }
);

SmsSettingsSchema.index({ tenantId: 1 }, { unique: true });

module.exports = mongoose.model('SmsSettings', SmsSettingsSchema);
