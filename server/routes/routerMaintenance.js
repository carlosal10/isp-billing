'use strict';

const express = require('express');
const router = express.Router();
const { requireRole } = require('../middleware/requireRole');
const {
  captureRouterBackup,
  listRouterBackups,
  getRouterBackupContent,
  diffRouterBackups,
  auditRouterDrift,
} = require('../services/routerDriftAndBackupService');

router.use(requireRole('owner', 'admin'));

function sendErr(res, err, fallback = 'Router maintenance request failed') {
  return res.status(err?.statusCode || 500).json({ error: err?.message || fallback });
}

router.post('/routers/:id/drift-audit', async (req, res) => {
  try {
    const report = await auditRouterDrift({
      tenantId: req.tenantId,
      routerId: req.params.id,
    });
    return res.json(report);
  } catch (err) {
    return sendErr(res, err, 'Router drift audit failed');
  }
});

router.post('/routers/:id/backups', async (req, res) => {
  try {
    const backup = await captureRouterBackup({
      tenantId: req.tenantId,
      routerId: req.params.id,
      capturedBy: req.user?.email || req.user?.sub || 'manual',
    });
    return res.status(201).json({ backup });
  } catch (err) {
    return sendErr(res, err, 'Router backup failed');
  }
});

router.get('/backups', async (req, res) => {
  try {
    const backups = await listRouterBackups({
      tenantId: req.tenantId,
      routerId: req.query.routerId || null,
      limit: req.query.limit,
    });
    return res.json({ backups });
  } catch (err) {
    return sendErr(res, err, 'Failed to list router backups');
  }
});

router.get('/backups/:backupId', async (req, res) => {
  try {
    const backup = await getRouterBackupContent({
      tenantId: req.tenantId,
      backupId: req.params.backupId,
    });
    return res.json({ backup });
  } catch (err) {
    return sendErr(res, err, 'Failed to load router backup');
  }
});

router.get('/backups/diff/:fromId/:toId', async (req, res) => {
  try {
    const diff = await diffRouterBackups({
      tenantId: req.tenantId,
      fromBackupId: req.params.fromId,
      toBackupId: req.params.toId,
    });
    return res.json(diff);
  } catch (err) {
    return sendErr(res, err, 'Failed to diff router backups');
  }
});

module.exports = router;
