'use strict';

const express = require('express');
const crypto=require('crypto');
const InboundMessageReceipt=require('../models/InboundMessageReceipt');
const {equalToken,verifySignature,authorizedMessages}=require('../security/whatsappWebhookAuth');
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
      settings.whatsapp.enabled && settings.whatsapp.appSecret &&
      equalToken(token,settings.whatsapp.verifyToken)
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
    const config=settings?.whatsapp;
    if(!config?.enabled||!config.accessToken||!verifySignature(req.rawWhatsAppBody,req.get('X-Hub-Signature-256'),config.appSecret))return res.sendStatus(403);
    const messages=authorizedMessages(req.body,config);
    let processed=0;
    for(const msg of messages){
      // Claim before external dispatch. At-most-once on ambiguous provider
      // acceptance rather than a duplicate message charged to a workspace.
      const id=crypto.createHash('sha256').update(String(tenant._id)+':'+msg.id).digest('hex');
      try{await InboundMessageReceipt.create({_id:id,expiresAt:new Date(Date.now()+7*86400000)});}
      catch(err){if(err?.code===11000)continue;throw err;}
      try{
        const result=await handleInboundWhatsAppCommand({tenantId:tenant._id,fromPhone:msg.from,text:msg.text.body});
        await sendWhatsAppMessage({phoneNumberId:config.phoneNumberId,accessToken:config.accessToken,apiVersion:config.apiVersion||'v21.0',to:msg.from,body:result.replyText});
        processed++;
      }catch{ /* do not leak customer identifiers or retry an uncertain dispatch */ }
    }
    return res.json({ok:true,processed});
  } catch (err) {
    return res.status(err?.statusCode || 500).json({ error: 'Webhook failed' });
  }
});

module.exports = router;
