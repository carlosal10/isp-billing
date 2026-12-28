'use strict';
const mongoose = require('mongoose');
const sample = new mongoose.Schema({
  key: { type: String, required: true },
  username: { type: String, required: true },
  uptimeSeconds: { type: Number, required: true },
  uploadBytes: { type: String, required: true },
  downloadBytes: { type: String, required: true },
}, { _id: false });
const schema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true },
  routerId: { type: mongoose.Schema.Types.ObjectId, required: true },
  bucket: { type: Date, required: true },
  observedAt: { type: Date, required: true },
  sessions: { type: [sample], required: true },
});
schema.index({ tenantId: 1, routerId: 1, bucket: 1 }, { unique: true });
schema.index({ tenantId: 1, routerId: 1, observedAt: 1 });
schema.index({ observedAt: 1 }, { expireAfterSeconds: 26 * 3600 });
module.exports = mongoose.model('PppoeTrafficSample', schema);
