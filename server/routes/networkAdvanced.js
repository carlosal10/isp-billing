'use strict';

const express = require('express');
const router = express.Router();
const { requireRole } = require('../middleware/requireRole');
const RadiusServer = require('../models/RadiusServer');
const { decryptField } = require('../security/fieldEncryption');
const { sendRadiusCoaPacket } = require('../services/radiusAaaService');
const {
  pollRouterHealth,
  getRouterMetricsHistory,
  getNetworkGeoTopology,
} = require('../services/networkMonitoringService');
const {
  triggerGenieAcsTask,
  classifyOpticalPower,
  generateOltOnuProvisioningScript,
} = require('../services/acsOltService');

router.use(requireRole('owner', 'admin'));

function sendErr(res, err, fallback = 'Network operation failed') {
  return res.status(err?.statusCode || 500).json({ error: err?.message || fallback });
}

router.post('/radius/coa', async (req, res) => {
  try {
    const { radiusServerId, host, port = 3799, secret, action = 'disconnect', username, framedIp, rateLimit, acctSessionId } = req.body || {};
    let targetHost = host;
    let targetSecret = secret;
    if (radiusServerId) {
      const server = await RadiusServer.findOne({ _id: radiusServerId, tenantId: req.tenantId })
        .select('+sharedSecret')
        .lean();
      if (!server) return res.status(404).json({ error: 'RADIUS server not found.' });
      targetHost = targetHost || server.host;
      targetSecret = targetSecret || (server.sharedSecret ? decryptField(server.sharedSecret) : '');
    }
    if (!targetHost || !targetSecret) {
      return res.status(400).json({ error: 'Target host and RADIUS shared secret are required.' });
    }
    const result = await sendRadiusCoaPacket({
      host: targetHost,
      port,
      secret: targetSecret,
      action,
      username,
      framedIp,
      rateLimit,
      acctSessionId,
    });
    return res.json(result);
  } catch (err) {
    return sendErr(res, err, 'RADIUS CoA/Disconnect request failed');
  }
});

router.post('/routers/:id/poll', async (req, res) => {
  try {
    const result = await pollRouterHealth({
      tenantId: req.tenantId,
      routerId: req.params.id,
    });
    return res.json(result);
  } catch (err) {
    return sendErr(res, err, 'Router health poll failed');
  }
});

router.get('/routers/:id/metrics', async (req, res) => {
  try {
    const metrics = await getRouterMetricsHistory({
      tenantId: req.tenantId,
      routerId: req.params.id,
      limit: req.query.limit,
    });
    return res.json({ metrics });
  } catch (err) {
    return sendErr(res, err, 'Failed to fetch router metrics');
  }
});

router.get('/topology/map', async (req, res) => {
  try {
    const topology = await getNetworkGeoTopology({ tenantId: req.tenantId });
    return res.json(topology);
  } catch (err) {
    return sendErr(res, err, 'Failed to load network map topology');
  }
});

router.post('/acs/task', async (req, res) => {
  try {
    const result = await triggerGenieAcsTask({
      baseUrl: req.body?.baseUrl,
      apiKey: req.body?.apiKey,
      deviceId: req.body?.deviceId,
      taskName: req.body?.taskName,
      parameterValues: req.body?.parameterValues,
    });
    return res.json({ ok: true, ...result });
  } catch (err) {
    return sendErr(res, err, 'GenieACS task failed');
  }
});

router.post('/olt/script', (req, res) => {
  try {
    const script = generateOltOnuProvisioningScript(req.body || {});
    const optical =
      req.body?.rxPowerDbm !== undefined
        ? classifyOpticalPower(req.body.rxPowerDbm)
        : null;
    return res.json({ ok: true, ...script, optical });
  } catch (err) {
    return sendErr(res, err, 'OLT script generation failed');
  }
});

module.exports = router;
