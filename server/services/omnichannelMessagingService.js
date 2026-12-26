'use strict';

const Customer = require('../models/customers');
const Invoice = require('../models/Invoice');
const Tenant = require('../models/Tenant');
const SmsSettings = require('../models/SmsSettings');
const { decryptSmsSettings } = require('../security/fieldEncryption');
const {smsEndpoint}=require('../security/providerDestinations');

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function normalizeKenyanPhone(phone) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (/^0?[17]\d{8}$/.test(digits)) digits = `254${digits.slice(-9)}`;
  return digits;
}

async function defaultHttpPost(url, { headers = {}, body }) {
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // plain text response
  }
  if (!response.ok) {
    throw httpError(502, 'Messaging provider rejected the request (' + response.status + ')');
  }
  return parsed;
}

function normalizeSmsAcceptance(provider,to,response){
  const r=Array.isArray(response?.responses)?response.responses[0]:response;
  const code=Number(r?.["response-code"]??r?.["respose-code"]??r?.statusCode);
  const status=String(r?.status||r?.["response-description"]||'').toLowerCase();
  if(code!==200&&!['success','sent','accepted','queued','ok'].includes(status))throw httpError(502,'SMS provider did not confirm acceptance');
  return {provider,to,status:'accepted',id:r?.messageid||r?.messageId||r?.id||null};
}
async function sendAdvantaSms({ apiKey, partnerId, shortcode, baseUrl, to, body, httpPost = defaultHttpPost }) {
  if (!apiKey || !partnerId || !shortcode) {
    throw httpError(400, 'Advanta SMS credentials (apiKey, partnerId, shortcode) are required.');
  }
  const endpoint = smsEndpoint('advanta',baseUrl);
  const mobile = normalizeKenyanPhone(to);
  const res = await httpPost(endpoint, {
    body: {
      apikey: apiKey,
      partnerID: partnerId,
      message: String(body || ''),
      shortcode,
      mobile,
    },
  });
  return normalizeSmsAcceptance('advanta',mobile,res);
}

async function sendCelcomSms({ apiKey, partnerId, shortcode, baseUrl, to, body, httpPost = defaultHttpPost }) {
  if (!apiKey || !partnerId || !shortcode) {
    throw httpError(400, 'Celcom Africa SMS credentials (apiKey, partnerId, shortcode) are required.');
  }
  const endpoint = smsEndpoint('celcom',baseUrl);
  const mobile = normalizeKenyanPhone(to);
  const res = await httpPost(endpoint, {
    body: {
      apikey: apiKey,
      partnerID: partnerId,
      message: String(body || ''),
      shortcode,
      mobile,
    },
  });
  return normalizeSmsAcceptance('celcom',mobile,res);
}

async function sendHostPinnacleSms({ apiKey, userId, password, senderId, baseUrl, to, body, httpPost = defaultHttpPost }) {
  if (!senderId || (!apiKey && (!userId || !password))) {
    throw httpError(400, 'HostPinnacle SMS requires senderId and apiKey (or userId + password).');
  }
  const endpoint = smsEndpoint('hostpinnacle',baseUrl);
  const mobile = normalizeKenyanPhone(to);
  const params = new URLSearchParams({
    userid: userId || '',
    password: password || '',
    mobile,
    msg: String(body || ''),
    senderid: senderId,
    msgType: 'text',
    duplicatecheck: 'true',
    output: 'json',
    sendMethod: 'quick',
  });
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (apiKey) headers.apikey = apiKey;
  const res = await httpPost(endpoint, { headers, body: params.toString() });
  return normalizeSmsAcceptance('hostpinnacle',mobile,res);
}

async function sendWhatsAppMessage({
  phoneNumberId,
  accessToken,
  apiVersion = 'v21.0',
  to,
  body,
  templateName = null,
  languageCode = 'en',
  parameters = [],
  httpPost = defaultHttpPost,
}) {
  if (!phoneNumberId || !accessToken) {
    throw httpError(400, 'WhatsApp Cloud API phoneNumberId and accessToken are required.');
  }
  const recipient = normalizeKenyanPhone(to);
  if (!recipient) throw httpError(400, 'Valid recipient phone number is required.');
  if(!/^v\d{1,3}\.\d{1,2}$/.test(apiVersion)||!/^\d{1,30}$/.test(String(phoneNumberId)))throw httpError(400,'Invalid WhatsApp API configuration');

  const url = `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`;
  const payload = templateName
    ? {
        messaging_product: 'whatsapp',
        to: recipient,
        type: 'template',
        template: {
          name: templateName,
          language: { code: languageCode },
          ...(parameters.length
            ? {
                components: [
                  {
                    type: 'body',
                    parameters: parameters.map((text) => ({ type: 'text', text: String(text) })),
                  },
                ],
              }
            : {}),
        },
      }
    : {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipient,
        type: 'text',
        text: { preview_url: true, body: String(body || '') },
      };

  const res = await httpPost(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    body: payload,
  });

  if(!res?.messages?.[0]?.id)throw httpError(502,'WhatsApp provider did not confirm acceptance');
  return {
    provider: 'whatsapp_cloud',
    to: recipient,
    messageId: res?.messages?.[0]?.id || null,
    response: res,
  };
}

async function sendTenantEmail({settings,to,subject,text,html,httpPost=defaultHttpPost}){
  if(!settings?.enabled||settings.transport!=='resend'||!settings.apiKey)throw httpError(503,'Configure a verified HTTPS email sender for this workspace');
  const email=/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/;
  if(typeof to!=='string'||!email.test(to)||to.length>254||!email.test(String(settings.fromEmail||''))||typeof subject!=='string'||!subject.trim()||subject.length>200||/[\r\n]/.test(subject))throw httpError(400,'Valid recipient, verified sender and subject required');
  const name=String(settings.fromName||'').trim();
  if(name.length>128||/[\r\n<>"]/g.test(name))throw httpError(400,'Invalid sender name');
  if(typeof text!=='string'&&typeof html!=='string')throw httpError(400,'Message required');
  if(String(text||'').length+String(html||'').length>50000)throw httpError(400,'Message too long');
  const data=await httpPost('https://api.resend.com/emails',{headers:{Authorization:'Bearer '+settings.apiKey},body:{from:name?name+' <'+settings.fromEmail+'>':settings.fromEmail,to:[to],subject,...(typeof text==='string'?{text}:{}),...(typeof html==='string'?{html}:{})}});
  if(typeof data?.id!=='string'||!data.id)throw httpError(502,'Email provider did not confirm acceptance');
  return {provider:'resend',messageId:data.id,status:'accepted'};
}

async function sendEmailMessage({
  host,
  port = 587,
  secure = false,
  user,
  password,
  fromName,
  fromEmail,
  to,
  subject,
  text,
  html,
  transportFactory = null,
}) {
  if (!host || !fromEmail || !to || !subject) {
    throw httpError(400, 'SMTP host, fromEmail, recipient (to), and subject are required.');
  }

  let transporter;
  if (typeof transportFactory === 'function') {
    transporter = transportFactory({ host, port, secure, auth: user ? { user, pass: password } : undefined });
  } else {
    let nodemailer;
    try {
      nodemailer = require('nodemailer');
    } catch {
      throw httpError(501, 'SMTP delivery requires nodemailer package installed on the server.');
    }
    transporter = nodemailer.createTransport({
      host,
      port: Number(port) || 587,
      secure: Boolean(secure),
      auth: user ? { user, pass: password } : undefined,
    });
  }

  const from = fromName ? `"${fromName}" <${fromEmail}>` : fromEmail;
  const info = await transporter.sendMail({
    from,
    to,
    subject,
    text: text || '',
    html: html || undefined,
  });

  return {
    provider: 'smtp',
    to,
    messageId: info?.messageId || null,
  };
}

async function handleInboundWhatsAppCommand({ tenantId, fromPhone, text }) {
  const normalized = normalizeKenyanPhone(fromPhone);
  const localForm = normalized.startsWith('254') ? `0${normalized.slice(3)}` : normalized;
  const keyword = String(text || '').trim().split(/\s+/)[0]?.toUpperCase() || '';

  const [tenant, customer] = await Promise.all([
    Tenant.findById(tenantId).lean(),
    Customer.findOne({
      tenantId,
      phone: { $in: [normalized, `+${normalized}`, localForm, String(fromPhone || '').trim()] },
    })
      .populate('plan', 'name price duration')
      .lean(),
  ]);

  const ispName = tenant?.name || 'SwiftBridge ISP';
  const supportPhone = tenant?.branding?.supportPhone || '';

  if (!customer) {
    return {
      command: keyword || 'UNKNOWN',
      matchedCustomer: false,
      replyText: `Welcome to ${ispName}! We could not find an account linked to ${fromPhone}. Reply SUPPORT or call ${supportPhone || 'our helpdesk'} for assistance.`,
    };
  }

  const openInvoices = await Invoice.find({
    tenantId,
    customer: customer._id,
    status: { $in: ['issued', 'partially_paid', 'overdue'] },
  })
    .select('invoiceNumber total amountPaid balanceDue dueDate status')
    .lean();

  const balanceDue = openInvoices.reduce(
    (sum, inv) =>
      sum +
      (Number.isFinite(Number(inv.balanceDue)) && Number(inv.balanceDue) > 0
        ? Number(inv.balanceDue)
        : Math.max(0, Number(inv.total || 0) - Number(inv.amountPaid || 0))),
    0
  );

  if (keyword === 'BALANCE' || keyword === 'STATUS') {
    const expiry = customer.expiryDate ? new Date(customer.expiryDate).toLocaleDateString() : 'N/A';
    return {
      command: 'BALANCE',
      matchedCustomer: true,
      customerId: String(customer._id),
      replyText: `${ispName} Account ${customer.accountNumber}\nPlan: ${customer.plan?.name || 'N/A'}\nStatus: ${customer.status}\nExpiry: ${expiry}\nBalance Due: KES ${balanceDue}\nReply PAY to settle or RECONNECT once paid.`,
    };
  }

  if (keyword === 'PAY') {
    const amount = balanceDue > 0 ? balanceDue : Number(customer.plan?.price || 0);
    return {
      command: 'PAY',
      matchedCustomer: true,
      customerId: String(customer._id),
      replyText: `${ispName} Payment\nAccount: ${customer.accountNumber}\nAmount Due: KES ${amount}\nPay via M-Pesa using account number ${customer.accountNumber} or open your Customer Portal to trigger an instant STK Push.`,
    };
  }

  if (keyword === 'RECONNECT') {
    const isPaid = balanceDue <= 0 && customer.status !== 'suspended';
    return {
      command: 'RECONNECT',
      matchedCustomer: true,
      customerId: String(customer._id),
      replyText: isPaid
        ? `${ispName}: Your account ${customer.accountNumber} is paid and active. If your router is still offline, please reboot your CPE/router and wait 60 seconds.`
        : `${ispName}: Account ${customer.accountNumber} has KES ${balanceDue} due. Reply PAY to clear your balance and restore internet automatically.`,
    };
  }

  if (keyword === 'SUPPORT' || keyword === 'HELP') {
    return {
      command: 'SUPPORT',
      matchedCustomer: true,
      customerId: String(customer._id),
      replyText: `${ispName} Support for ${customer.accountNumber}:\nDescribe your issue here or call ${supportPhone || 'our NOC desk'}. Our team will assist you shortly.`,
    };
  }

  return {
    command: 'MENU',
    matchedCustomer: true,
    customerId: String(customer._id),
    replyText: `Hi ${customer.name || customer.accountNumber}! Welcome to ${ispName} Self-Service.\nReply with:\n- BALANCE (check status & balance)\n- PAY (payment details)\n- RECONNECT (check/restore service)\n- SUPPORT (reach our team)`,
  };
}

async function loadDecryptedChannelSettings(tenantId) {
  const doc = await SmsSettings.findOne({ tenantId }).lean();
  return decryptSmsSettings(doc || {});
}

module.exports = {
  normalizeKenyanPhone,
  sendAdvantaSms,
  sendCelcomSms,
  sendHostPinnacleSms,
  sendWhatsAppMessage,
  sendEmailMessage,
  sendTenantEmail,
  handleInboundWhatsAppCommand,
  loadDecryptedChannelSettings,
};
