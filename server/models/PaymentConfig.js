const mongoose = require('mongoose');
const { encryptField } = require('../security/fieldEncryption');

const PaymentConfigSchema = new mongoose.Schema(
  {
    ispId: { type: String, required: true },
    provider: {
      type: String,
      required: true,
      enum: ['mpesa', 'stripe', 'paypal', 'airtel_money', 'kopokopo', 'paystack', 'pesapal', 'flutterwave'],
    },
    // Settings will vary by provider
    // --- M-Pesa (per-tenant) ---
    consumerKey: { type: String, set: encryptField },
    consumerSecret: { type: String, set: encryptField },
    payMethod: { type: String, enum: ['paybill', 'buygoods'], default: 'paybill' },
    environment: { type: String, enum: ['sandbox', 'production'], default: 'sandbox' },
    businessName: String,      // M-Pesa
    paybillShortcode: String,  // M-Pesa
    paybillPasskey: { type: String, set: encryptField },    // M-Pesa
    buyGoodsTill: String,      // M-Pesa
    buyGoodsPasskey: { type: String, set: encryptField },   // M-Pesa
    initiatorName: String,     // M-Pesa B2C / Reversal
    securityCredential: { type: String, set: encryptField }, // M-Pesa B2C / Reversal
    publishableKey: String,    // Stripe / Paystack / Flutterwave public key
    secretKey: { type: String, set: encryptField },         // Stripe / Paystack / Flutterwave secret key
    clientId: { type: String, set: encryptField },          // PayPal / Airtel / KopoKopo
    clientSecret: { type: String, set: encryptField },      // PayPal / Airtel / KopoKopo
    apiKey: { type: String, set: encryptField },            // KopoKopo / Pesapal
    webhookSecret: { type: String, set: encryptField },     // Webhook signature verification
    tillNumber: String,        // KopoKopo till number
    callbackUrl: String,       // Optional provider callback URL
    country: { type: String, default: 'KE' },
    currency: { type: String, default: 'KES' },
  },
  { timestamps: true }
);

PaymentConfigSchema.index({ ispId: 1, provider: 1 }, { unique: true });

module.exports = mongoose.model('PaymentConfig', PaymentConfigSchema);
