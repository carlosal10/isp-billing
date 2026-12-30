'use strict';

const express = require('express');
const requireRole = require('../middleware/requireRole');
const { getTenantOpsHealth } = require('../services/opsHealthService');

const { readAccessWork } = require('../services/accessWorkDiagnostics');
const router = express.Router();

router.get('/summary', requireRole('owner', 'admin'), async (req, res) => {
  try {
    const summary = await getTenantOpsHealth(req.tenantId);
    res.json(summary);
  } catch (err) {
    console.error('ops health summary error:', err);
    res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to load operations health' });
  }
});

router.get('/access-work', requireRole('owner', 'admin'), async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store').json(await readAccessWork({ tenantId: req.tenantId, query: req.query }));
  } catch (err) {
    if (err?.statusCode === 400) return res.status(400).json({ error: err.message });
    // Raw job errors, query details and credential-bearing payloads are never returned.
    console.error('access work diagnostic read failed:', err?.name || 'Error');
    return res.status(500).json({ error: 'Access work could not be verified' });
  }
});

module.exports = router;
