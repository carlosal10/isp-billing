'use strict';

const mongoose = require('mongoose');
const { encryptField } = require('../security/fieldEncryption');

const RouterConfigBackupSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true,
    },
    routerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'MikroTikConnection',
      required: true,
      index: true,
    },
    routerName: { type: String, trim: true, default: '' },
    format: { type: String, enum: ['rsc', 'snapshot'], default: 'rsc' },
    checksum: { type: String, required: true, index: true },
    sizeBytes: { type: Number, default: 0 },
    configEncrypted: { type: String, required: true, set: encryptField, select: false },
    summary: {
      secretCount: { type: Number, default: 0 },
      profileCount: { type: Number, default: 0 },
      queueCount: { type: Number, default: 0 },
      addressCount: { type: Number, default: 0 },
    },
    capturedBy: { type: String, default: 'scheduler' },
  },
  { timestamps: true }
);

RouterConfigBackupSchema.index({ tenantId: 1, routerId: 1, createdAt: -1 });

module.exports = mongoose.model('RouterConfigBackup', RouterConfigBackupSchema);
