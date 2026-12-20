'use strict';

const express = require('express');
const router = express.Router();
const { paymentInitiationLimiter } = require('../middleware/riskRateLimits');
const { resolvePublicTenant } = require('../services/hotspotVoucherService');
const {
  loadDecryptedChannelSettings,
  handleInboundWhatsAppCommand,
  sendWhatsAppMessage,
} = require('../services/omnichannelMessagingService');

// Meta WhatsApp Cloud API webhook verification handshake
router.get('/:tenantSlug', async (req, res) => {
  try {
    const tenant = await resolvePublicTenant(req.params.tenantSlug);
    const settings = await loadDecryptedChannelSettings(tenant._id);
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (
      mode === 'subscribe' &&
      settings?.whatsapp?.verifyToken &&
      token === settings.whatsapp.verifyToken
    ) {
      return res.status(200).send(String(challenge || ''));
    }
    return res.sendStatus(403);
  } catch {
    return res.sendStatus(404);
  }
});

// Inbound WhatsApp Cloud API messages -> self-service commands (BALANCE / PAY / RECONNECT / SUPPORT)
router.post('/:tenantSlug', paymentInitiationLimiter, async (req, res) => {
  try {
    const tenant = await resolvePublicTenant(req.params.tenantSlug);
    const settings = await loadDecryptedChannelSettings(tenant._id);
    const entries = Array.isArray(req.body?.entry) ? req.body.entry : [];
    const processed = [];

    for (const entry of entries) {
      for (const change of entry?.changes || []) {
        const messages = change?.value?.messages || [];
        for (const msg of messages) {
          if (msg?.type !== 'text' || !msg?.from) continue;
          const result = await handleInboundWhatsAppCommand({
            tenantId: tenant._id,
            fromPhone: msg.from,
            text: msg.text?.body || '',
          });

          if (settings?.whatsapp?.enabled && settings?.whatsapp?.phoneNumberId && settings?.whatsapp?.accessToken) {
            await sendWhatsAppMessage({
              phoneNumberId: settings.whatsapp.phoneNumberId,
              accessToken: settings.whatsapp.accessToken,
              apiVersion: settings.whatsapp.apiVersion || 'v21.0',
              to: msg.from,
              body: result.replyText,
            }).catch(() => null);
          }
          processed.push({ from: msg.from, command: result.command });
        }
      }
    }

    return res.json({ ok: true, processed });
  } catch (err) {
    return res.status(err?.statusCode || 500).json({ error: err?.message || 'Webhook failed' });
  }
});

module.exports = router;
