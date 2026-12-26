'use strict';

const { PAYMENT_SECRET_FIELDS } = require('../security/fieldEncryption');

const PAYMENT_PROVIDER_FIELDS = Object.freeze({
  mpesa: [
    'businessName',
    'buyGoodsPasskey',
    'buyGoodsTill',
    'consumerKey',
    'consumerSecret',
    'environment',
    'payMethod',
    'paybillPasskey',
    'paybillShortcode',
    'initiatorName',
    'securityCredential',
    'callbackUrl',
  ],
  paypal: ['clientId', 'clientSecret'],
  stripe: ['publishableKey', 'secretKey'],
  airtel_money: ['clientId', 'clientSecret', 'environment', 'country', 'currency', 'callbackUrl'],
  kopokopo: ['clientId', 'clientSecret', 'apiKey', 'webhookSecret', 'tillNumber', 'environment', 'callbackUrl'],
  paystack: ['publishableKey', 'secretKey', 'webhookSecret', 'currency', 'callbackUrl'],
  pesapal: ['consumerKey', 'consumerSecret', 'apiKey', 'environment', 'callbackUrl'],
  flutterwave: ['publishableKey', 'secretKey', 'webhookSecret', 'currency', 'callbackUrl'],
});

const PAYMENT_SAFE_FIELDS = Object.freeze({
  mpesa: ['businessName', 'buyGoodsTill', 'environment', 'payMethod', 'paybillShortcode', 'initiatorName', 'callbackUrl'],
  paypal: [],
  stripe: ['publishableKey'],
  airtel_money: ['environment', 'country', 'currency', 'callbackUrl'],
  kopokopo: ['tillNumber', 'environment', 'callbackUrl'],
  paystack: ['publishableKey', 'currency', 'callbackUrl'],
  pesapal: ['environment', 'callbackUrl'],
  flutterwave: ['publishableKey', 'currency', 'callbackUrl'],
});

function plainObject(value) {
  if (!value) return {};
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function normalizePaymentProvider(value) {
  const provider = String(value || '').trim().toLowerCase();
  return Object.hasOwn(PAYMENT_PROVIDER_FIELDS, provider) ? provider : null;
}

function sanitizePaymentConfigInput(providerValue, input = {}) {
  const provider = normalizePaymentProvider(providerValue);
  if (!provider) {
    const error = new Error('Unsupported payment provider');
    error.statusCode = 400;
    throw error;
  }

  const secretFields = new Set(PAYMENT_SECRET_FIELDS[provider]);
  const output = {};
  for (const field of PAYMENT_PROVIDER_FIELDS[provider]) {
    if (!Object.prototype.hasOwnProperty.call(input, field)) continue;
    const value = input[field];
    if (value == null) continue;
    const normalized = typeof value === 'string' ? value.trim() : value;
    if (secretFields.has(field) && normalized === '') continue;
    if (field === 'environment' && !['sandbox', 'production'].includes(normalized)) continue;
    if (field === 'payMethod' && !['paybill', 'buygoods'].includes(normalized)) continue;
    output[field] = normalized;
  }
  return output;
}

function serializePaymentConfig(value, providerValue) {
  const source = plainObject(value);
  const provider = normalizePaymentProvider(providerValue || source.provider);
  if (!provider) return { configured: false, credentials: {}, provider: null };

  const response = {
    configured: Boolean(value),
    credentials: {},
    provider,
  };
  for (const field of PAYMENT_SAFE_FIELDS[provider]) {
    if (source[field] !== undefined) response[field] = source[field];
  }
  for (const field of PAYMENT_SECRET_FIELDS[provider]) {
    response.credentials[field] = Boolean(source[field]);
  }
  if (source.updatedAt) response.updatedAt = source.updatedAt;
  return response;
}

function sanitizeSmsSettingsInput(input = {}) {
  const output = {};
  const copyBoolean = (path, value) => {
    if (typeof value === 'boolean') output[path] = value;
  };
  const copyString = (path, value, { allowBlank = true, max = 512 } = {}) => {
    if (typeof value !== 'string') return;
    const normalized = value.trim().slice(0, max);
    if (allowBlank || normalized) output[path] = normalized;
  };

  copyBoolean('enabled', input.enabled);
  copyBoolean('fallbackEnabled', input.fallbackEnabled);
  copyBoolean('autoSendOnCreate', input.autoSendOnCreate);
  copyBoolean('autoSendOnPlanChange', input.autoSendOnPlanChange);
  copyString('defaultLanguage', input.defaultLanguage, { max: 16 });
  copyString('senderId', input.senderId, { max: 64 });
  copyString('autoTemplateType', input.autoTemplateType, { max: 64 });
  if (['twilio', 'africastalking', 'textsms', 'advanta', 'celcom', 'hostpinnacle'].includes(input.primaryProvider)) {
    output.primaryProvider = input.primaryProvider;
  }

  copyString('twilio.accountSid', input.twilio?.accountSid, { allowBlank: false });
  copyString('twilio.authToken', input.twilio?.authToken, { allowBlank: false });
  copyString('twilio.from', input.twilio?.from, { max: 64 });
  copyString('africastalking.apiKey', input.africastalking?.apiKey, { allowBlank: false });
  copyString('africastalking.username', input.africastalking?.username, { allowBlank: false, max: 128 });
  copyString('africastalking.from', input.africastalking?.from, { max: 64 });
  copyBoolean('africastalking.useSandbox', input.africastalking?.useSandbox);
  copyString('textsms.apiKey', input.textsms?.apiKey, { allowBlank: false });
  copyString('textsms.partnerId', input.textsms?.partnerId, { allowBlank: false, max: 128 });
  copyString('textsms.sender', input.textsms?.sender, { max: 64 });
  copyString('textsms.baseUrl', input.textsms?.baseUrl, { max: 512 });

  copyString('advanta.apiKey', input.advanta?.apiKey, { allowBlank: false });
  copyString('advanta.partnerId', input.advanta?.partnerId, { allowBlank: false, max: 128 });
  copyString('advanta.shortcode', input.advanta?.shortcode, { max: 64 });
  copyString('advanta.baseUrl', input.advanta?.baseUrl, { max: 512 });

  copyString('celcom.apiKey', input.celcom?.apiKey, { allowBlank: false });
  copyString('celcom.partnerId', input.celcom?.partnerId, { allowBlank: false, max: 128 });
  copyString('celcom.shortcode', input.celcom?.shortcode, { max: 64 });
  copyString('celcom.baseUrl', input.celcom?.baseUrl, { max: 512 });

  copyString('hostpinnacle.apiKey', input.hostpinnacle?.apiKey, { allowBlank: false });
  copyString('hostpinnacle.userId', input.hostpinnacle?.userId, { allowBlank: false, max: 128 });
  copyString('hostpinnacle.password', input.hostpinnacle?.password, { allowBlank: false });
  copyString('hostpinnacle.senderId', input.hostpinnacle?.senderId, { max: 64 });
  copyString('hostpinnacle.baseUrl', input.hostpinnacle?.baseUrl, { max: 512 });

  copyBoolean('whatsapp.enabled', input.whatsapp?.enabled);
  copyString('whatsapp.phoneNumberId', input.whatsapp?.phoneNumberId, { max: 128 });
  copyString('whatsapp.businessAccountId', input.whatsapp?.businessAccountId, { max: 128 });
  copyString('whatsapp.accessToken', input.whatsapp?.accessToken, { allowBlank: false, max: 1024 });
  copyString('whatsapp.appSecret', input.whatsapp?.appSecret, { allowBlank: false, max: 256 });
  copyString('whatsapp.verifyToken', input.whatsapp?.verifyToken, { allowBlank: false, max: 256 });
  copyString('whatsapp.apiVersion', input.whatsapp?.apiVersion, { max: 32 });

  copyBoolean('email.enabled', input.email?.enabled);
  if (['smtp','resend'].includes(input.email?.transport)) output['email.transport']=input.email.transport;
  copyString('email.apiKey', input.email?.apiKey, { allowBlank: false, max: 512 });
  copyString('email.host', input.email?.host, { max: 256 });
  const emailPort = Number(input.email?.port);
  if (Number.isFinite(emailPort) && emailPort >= 1 && emailPort <= 65535) {
    output['email.port'] = emailPort;
  }
  copyBoolean('email.secure', input.email?.secure);
  copyString('email.user', input.email?.user, { max: 256 });
  copyString('email.password', input.email?.password, { allowBlank: false, max: 512 });
  copyString('email.fromName', input.email?.fromName, { max: 128 });
  copyString('email.fromEmail', input.email?.fromEmail, { max: 256 });

  copyBoolean('schedule.reminder5Days', input.schedule?.reminder5Days);
  copyBoolean('schedule.reminder3Days', input.schedule?.reminder3Days);
  const dueWarnHours = Number(input.schedule?.dueWarnHours);
  if (Number.isFinite(dueWarnHours) && dueWarnHours >= 0 && dueWarnHours <= 168) {
    output['schedule.dueWarnHours'] = dueWarnHours;
  }

  return output;
}

function serializeSmsSettings(value) {
  const source = plainObject(value);
  return {
    configured: Boolean(value),
    enabled: source.enabled === true,
    defaultLanguage: source.defaultLanguage || 'en',
    senderId: source.senderId || '',
    primaryProvider: source.primaryProvider || 'twilio',
    fallbackEnabled: source.fallbackEnabled === true,
    twilio: {
      from: source.twilio?.from || '',
      accountSidConfigured: Boolean(source.twilio?.accountSid),
      authTokenConfigured: Boolean(source.twilio?.authToken),
    },
    africastalking: {
      from: source.africastalking?.from || '',
      useSandbox: source.africastalking?.useSandbox === true,
      apiKeyConfigured: Boolean(source.africastalking?.apiKey),
      usernameConfigured: Boolean(source.africastalking?.username),
    },
    textsms: {
      sender: source.textsms?.sender || '',
      baseUrl: source.textsms?.baseUrl || '',
      apiKeyConfigured: Boolean(source.textsms?.apiKey),
      partnerIdConfigured: Boolean(source.textsms?.partnerId),
    },
    advanta: {
      shortcode: source.advanta?.shortcode || '',
      baseUrl: source.advanta?.baseUrl || '',
      apiKeyConfigured: Boolean(source.advanta?.apiKey),
      partnerIdConfigured: Boolean(source.advanta?.partnerId),
    },
    celcom: {
      shortcode: source.celcom?.shortcode || '',
      baseUrl: source.celcom?.baseUrl || '',
      apiKeyConfigured: Boolean(source.celcom?.apiKey),
      partnerIdConfigured: Boolean(source.celcom?.partnerId),
    },
    hostpinnacle: {
      senderId: source.hostpinnacle?.senderId || '',
      baseUrl: source.hostpinnacle?.baseUrl || '',
      apiKeyConfigured: Boolean(source.hostpinnacle?.apiKey),
      userIdConfigured: Boolean(source.hostpinnacle?.userId),
      passwordConfigured: Boolean(source.hostpinnacle?.password),
    },
    whatsapp: {
      enabled: source.whatsapp?.enabled === true,
      phoneNumberId: source.whatsapp?.phoneNumberId || '',
      businessAccountId: source.whatsapp?.businessAccountId || '',
      apiVersion: source.whatsapp?.apiVersion || 'v21.0',
      accessTokenConfigured: Boolean(source.whatsapp?.accessToken),
      verifyTokenConfigured: Boolean(source.whatsapp?.verifyToken),
      appSecretConfigured: Boolean(source.whatsapp?.appSecret),
    },
    email: {
      enabled: source.email?.enabled === true,
      transport: source.email?.transport || 'smtp',
      apiKeyConfigured: Boolean(source.email?.apiKey),
      host: source.email?.host || '',
      port: Number(source.email?.port ?? 587),
      secure: source.email?.secure === true,
      user: source.email?.user || '',
      fromName: source.email?.fromName || '',
      fromEmail: source.email?.fromEmail || '',
      passwordConfigured: Boolean(source.email?.password),
    },
    schedule: {
      reminder5Days: source.schedule?.reminder5Days !== false,
      reminder3Days: source.schedule?.reminder3Days !== false,
      dueWarnHours: Number(source.schedule?.dueWarnHours ?? 4),
    },
    autoSendOnCreate: source.autoSendOnCreate === true,
    autoSendOnPlanChange: source.autoSendOnPlanChange === true,
    autoTemplateType: source.autoTemplateType || 'payment-link',
    updatedAt: source.updatedAt || null,
  };
}

module.exports = {
  PAYMENT_PROVIDER_FIELDS,
  PAYMENT_SECRET_FIELDS,
  normalizePaymentProvider,
  sanitizePaymentConfigInput,
  sanitizeSmsSettingsInput,
  serializePaymentConfig,
  serializeSmsSettings,
};
