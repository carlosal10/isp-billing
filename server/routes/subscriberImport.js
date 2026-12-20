'use strict';

const express = require('express');
const router = express.Router();
const { requireRole } = require('../middleware/requireRole');
const {
  previewMikrotikImport,
  executeMikrotikImport,
  previewCsvImport,
  executeCsvImport,
  CSV_TEMPLATE,
} = require('../services/subscriberImportService');

router.use(requireRole('owner', 'admin'));

function sendErr(res, err, fallback = 'Import request failed') {
  const code = err?.statusCode || 500;
  return res.status(code).json({ error: err?.message || fallback });
}

router.post('/mikrotik/preview', async (req, res) => {
  try {
    const routerId = req.body?.routerId;
    if (!routerId) return res.status(400).json({ error: 'routerId is required.' });
    const data = await previewMikrotikImport({
      tenantId: req.tenantId,
      routerId,
    });
    return res.json(data);
  } catch (err) {
    return sendErr(res, err, 'Failed to scan MikroTik router');
  }
});

router.post('/mikrotik/commit', async (req, res) => {
  try {
    const { routerId, items, defaultPlanId, defaultExpiryDays } = req.body || {};
    if (!routerId) return res.status(400).json({ error: 'routerId is required.' });
    const result = await executeMikrotikImport({
      tenantId: req.tenantId,
      routerId,
      items,
      defaultPlanId,
      defaultExpiryDays,
    });
    return res.status(201).json(result);
  } catch (err) {
    return sendErr(res, err, 'Failed to import MikroTik subscribers');
  }
});

router.post('/csv/preview', async (req, res) => {
  try {
    const csvText = req.body?.csvText;
    if (!csvText) return res.status(400).json({ error: 'csvText is required.' });
    const data = await previewCsvImport({
      tenantId: req.tenantId,
      csvText,
    });
    return res.json(data);
  } catch (err) {
    return sendErr(res, err, 'Failed to validate CSV');
  }
});

router.post('/csv/commit', async (req, res) => {
  try {
    const { csvText, routerId, defaultPlanId, defaultExpiryDays } = req.body || {};
    if (!csvText) return res.status(400).json({ error: 'csvText is required.' });
    const result = await executeCsvImport({
      tenantId: req.tenantId,
      csvText,
      routerId,
      defaultPlanId,
      defaultExpiryDays,
    });
    return res.status(201).json(result);
  } catch (err) {
    return sendErr(res, err, 'Failed to import CSV subscribers');
  }
});

router.get('/csv/template', (_req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="swiftbridge-subscribers-template.csv"');
  return res.send(CSV_TEMPLATE);
});

module.exports = router;
