const express = require('express');
const router = express.Router();
const DailyUsage = require('../models/UsageLog');
const { getRecordedBandwidth } = require('../services/usageReportService');
const { readAccountingAnalytics } = require('../services/accountingAnalyticsService');
const { pickServerId } = require('../services/mikrotikSupport');
const requireRole = require('../middleware/requireRole');
const { sendCommand } = require('../utils/mikrotikConnectionManager');

// Record snapshot for today (idempotent per day per tenant)
router.post('/record', async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const now = new Date();
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

    // Probe router for active sessions
    let ppp = [], hs = [];
    const serverId = req.headers['x-isp-server'] || req.query.serverId || null;
    try { ppp = await sendCommand('/ppp/active/print', [], { tenantId, timeoutMs: 8000, serverId }); } catch {}
    try { hs = await sendCommand('/ip/hotspot/active/print', [], { tenantId, timeoutMs: 8000, serverId }); } catch {}
    const count = (Array.isArray(ppp) ? ppp.length : 0) + (Array.isArray(hs) ? hs.length : 0);

    const updated = await DailyUsage.findOneAndUpdate(
      { tenantId, date: day },
      { $set: { activeUsersCount: count } },
      { new: true, upsert: true }
    ).lean();

    return res.json({ ok: true, date: updated.date, activeUsersCount: updated.activeUsersCount });
  } catch (e) {
    return res.status(500).json({ ok: false, error: 'Failed to record usage' });
  }
});

// Fetch last N days of snapshots
router.get('/daily', async (req, res) => {
  const days = Math.min(90, Math.max(1, parseInt(req.query.days, 10) || 7));
  const now = new Date();
  const fromDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - days + 1));
  const routerId = req.headers['x-isp-server'] || req.query.serverId || null;
  try {
    const data = await DailyUsage.find({ tenantId: req.tenantId, date: { $gte: fromDate } })
      .sort({ date: 1 })
      .select('date activeUsersCount')
      .lean();
    const bandwidthItems = await getRecordedBandwidth({ tenantId: req.tenantId, routerId, fromDate });
    res.json({ ok: true, items: data, bandwidthItems, bandwidthScope: routerId ? 'router' : 'tenant' });
  } catch (e) {
    res.status(e.statusCode === 400 ? 400 : 500).json({ ok: false, error: e.statusCode === 400 ? 'Invalid usage scope' : 'Failed to load usage' });
  }
});

// Recorded PPPoE analytics, with tenant and optional router scope.
router.get('/analytics', requireRole('any'), async (req,res) => {
  try {
    const days = req.query.days == null ? 14 : Number(req.query.days);
    const result = await readAccountingAnalytics({tenantId:req.tenantId,routerId:pickServerId(req),days});
    return res.json(result);
  } catch (error) {
    return res.status(error.statusCode || 500).json({ok:false,error:error.statusCode?error.message:'Unable to load accounting analytics'});
  }
});
module.exports = router;

