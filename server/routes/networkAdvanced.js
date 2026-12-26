'use strict';

const express = require('express');
const router = express.Router();
const { requireRole } = require('../middleware/requireRole');
const RadiusServer = require('../models/RadiusServer');
const { decryptField } = require('../security/fieldEncryption');
const {requireDirectControl,checkRadius,checkAcs}=require('../security/directNetworkPolicy');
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
    requireDirectControl(req.tenantId);
    const {radiusServerId,action='disconnect',username,framedIp,rateLimit,acctSessionId}=req.body||{};
    if(!radiusServerId||req.body?.host||req.body?.port||req.body?.secret)return res.status(400).json({error:'Use an approved saved RADIUS server without endpoint overrides'});
    const server=await RadiusServer.findOne({_id:radiusServerId,tenantId:req.tenantId}).select('+sharedSecret').lean();
    const target=checkRadius(req.tenantId,server);
    const targetSecret=server.sharedSecret?decryptField(server.sharedSecret):'';
    if(!targetSecret)return res.status(400).json({error:'RADIUS shared secret is required'});
    const result = await sendRadiusCoaPacket({
      host: target.host,
      port: target.port,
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
    const baseUrl=checkAcs(req.tenantId,req.body?.baseUrl);
    if (req.body?.taskName==='factoryReset') return res.status(403).json({error:'Factory reset requires a separately verified device recovery workflow'});
    const result = await triggerGenieAcsTask({
      baseUrl,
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
