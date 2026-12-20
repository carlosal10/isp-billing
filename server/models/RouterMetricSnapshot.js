'use strict';

const mongoose = require('mongoose');

const RouterMetricSnapshotSchema = new mongoose.Schema(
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
    status: { type: String, enum: ['online', 'offline'], required: true },
    cpuLoadPercent: { type: Number, default: 0 },
    memoryUsedBytes: { type: Number, default: 0 },
    memoryTotalBytes: { type: Number, default: 0 },
    uptime: { type: String, default: '' },
    version: { type: String, default: '' },
    activePppoeCount: { type: Number, default: 0 },
    activeHotspotCount: { type: Number, default: 0 },
    latencyMs: { type: Number, default: 0 },
    interfaces: {
      type: [
        {
          name: String,
          running: Boolean,
          rxBytes: Number,
          txBytes: Number,
        },
      ],
      default: [],
    },
    error: { type: String, default: '' },
    recordedAt: { type: Date, default: Date.now },
  },
  { timestamps: false }
);

RouterMetricSnapshotSchema.index({ tenantId: 1, routerId: 1, recordedAt: -1 });
RouterMetricSnapshotSchema.index({ recordedAt: 1 }, { expireAfterSeconds: 30 * 86400 });

module.exports = mongoose.model('RouterMetricSnapshot', RouterMetricSnapshotSchema);
