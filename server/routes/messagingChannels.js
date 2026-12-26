'use strict';

const express = require('express');
const router = express.Router();
const { requireRole } = require('../middleware/requireRole');
const SmsSettings = require('../models/SmsSettings');
const {
  sanitizeSmsSettingsInput,
  serializeSmsSettings,
} = require('../services/configurationSanitizer');
const {
  sendAdvantaSms,
  sendCelcomSms,
  sendHostPinnacleSms,
  sendWhatsAppMessage,
  sendEmailMessage,
  loadDecryptedChannelSettings,
} = require('../services/omnichannelMessagingService');

router.use(requireRole('owner', 'admin'));

function sendErr(res, err, fallback = 'Channel request failed') {
  return res.status(err?.statusCode || 500).json({ error: err?.message || fallback });
}

router.get('/settings', async (req, res) => {
  try {
    const doc = await SmsSettings.findOne({ tenantId: req.tenantId }).lean();
    return res.json({ settings: serializeSmsSettings(doc) });
  } catch (err) {
    return sendErr(res, err, 'Failed to load channel settings');
  }
});

router.put('/settings', async (req, res) => {
  try {
    const update = sanitizeSmsSettingsInput(req.body || {});
    const saved = await SmsSettings.findOneAndUpdate(
      { tenantId: req.tenantId },
      { $set: update },
      { upsert: true, new: true, runValidators: true }
    ).lean();
    return res.json({ ok: true, settings: serializeSmsSettings(saved) });
  } catch (err) {
    return sendErr(res, err, 'Failed to save channel settings');
  }
});

router.post('/whatsapp/send', async (req, res) => {
  try {
    const settings = await loadDecryptedChannelSettings(req.tenantId);
    if (!settings?.whatsapp?.enabled) {
      return res.status(400).json({ error: 'WhatsApp Cloud API channel is disabled.' });
    }
    const result = await sendWhatsAppMessage({
      phoneNumberId: settings.whatsapp.phoneNumberId,
      accessToken: settings.whatsapp.accessToken,
      apiVersion: settings.whatsapp.apiVersion || 'v21.0',
      to: req.body?.to,
      body: req.body?.body,
      templateName: req.body?.templateName,
      languageCode: req.body?.languageCode,
      parameters: Array.isArray(req.body?.parameters) ? req.body.parameters : [],
    });
    return res.json({ ok: true, result });
  } catch (err) {
    return sendErr(res, err, 'Failed to send WhatsApp message');
  }
});

router.post('/email/send', async (req, res) => {
  try {
    const settings = await loadDecryptedChannelSettings(req.tenantId);
    if (!settings?.email?.enabled) {
      return res.status(400).json({ error: 'SMTP Email channel is disabled.' });
    }
    const result = await sendEmailMessage({
      host: settings.email.host,
      port: settings.email.port,
      secure: settings.email.secure,
      user: settings.email.user,
      password: settings.email.password,
      fromName: settings.email.fromName,
      fromEmail: settings.email.fromEmail,
      to: req.body?.to,
      subject: req.body?.subject,
      text: req.body?.text,
      html: req.body?.html,
    });
    return res.json({ ok: true, result });
  } catch (err) {
    return sendErr(res, err, 'Failed to send email');
  }
});

router.post('/sms/send', async (req, res) => {
  try {
    const settings = await loadDecryptedChannelSettings(req.tenantId);
    if (!settings?.enabled) return res.status(400).json({error:'SMS channel is disabled'});
    const provider = req.body?.provider || settings?.primaryProvider;
    const { to, body } = req.body || {};
    if (!to || !body) return res.status(400).json({ error: 'Recipient phone and message body are required.' });

    let result;
    if (provider === 'advanta') {
      result = await sendAdvantaSms({ ...settings.advanta, to, body });
    } else if (provider === 'celcom') {
      result = await sendCelcomSms({ ...settings.celcom, to, body });
    } else if (provider === 'hostpinnacle') {
      result = await sendHostPinnacleSms({ ...settings.hostpinnacle, to, body });
    } else {
      return res.status(400).json({ error: `Use /api/sms for legacy provider "${provider}".` });
    }
    return res.json({ ok: true, result });
  } catch (err) {
    return sendErr(res, err, 'Failed to send SMS');
  }
});

module.exports = router;
