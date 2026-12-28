'use strict';
const mongoose = require('mongoose');
const UsageEvent = require('../models/UsageEvent');
async function getRecordedBandwidth({ tenantId, routerId = null, fromDate }) {
  if (!mongoose.isValidObjectId(tenantId) || (routerId && !mongoose.isValidObjectId(routerId))) {
    throw Object.assign(new Error('Invalid usage scope'), { statusCode: 400 });
  }
  const match = { tenantId: new mongoose.Types.ObjectId(String(tenantId)), occurredAt: { $gte: fromDate } };
  if (routerId) match.routerId = new mongoose.Types.ObjectId(String(routerId));
  const rows = await UsageEvent.aggregate([
    { $match: match },
    { $group: {
      _id: { $dateTrunc: { date: '$occurredAt', unit: 'day', timezone: 'UTC' } },
      bytesIn: { $sum: { $toDecimal: '$uploadBytes' } },
      bytesOut: { $sum: { $toDecimal: '$downloadBytes' } },
      recordedEvents: { $sum: 1 },
    } },
    { $sort: { _id: 1 } },
  ]);
  return rows.map(row => ({ date: row._id, bytesIn: row.bytesIn.toString(), bytesOut: row.bytesOut.toString(), recordedEvents: row.recordedEvents }));
}
module.exports = { getRecordedBandwidth };
