'use strict';

const REDACT_KEYS = /pass|secret|token|key|authorization|credential|private/i;

function redactObject(value, depth = 0) {
  if (depth > 4 || value == null) return value;
  if (Array.isArray(value)) return value.map((item) => redactObject(item, depth + 1));
  if (typeof value !== 'object') return value;

  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = REDACT_KEYS.test(k) ? '[REDACTED]' : redactObject(v, depth + 1);
  }
  return out;
}

function formatLogEntry(level, message, context = {}) {
  return JSON.stringify({
    timestamp: new Date().toISOString(),
    level: String(level || 'info').toLowerCase(),
    service: 'swiftbridge-isp-billing',
    message: String(message || ''),
    ...redactObject(context),
  });
}

function logJson(level, message, context = {}, sink = console) {
  const line = formatLogEntry(level, message, context);
  if (level === 'error' && typeof sink.error === 'function') sink.error(line);
  else if (level === 'warn' && typeof sink.warn === 'function') sink.warn(line);
  else if (typeof sink.log === 'function') sink.log(line);
  return line;
}

function evaluateOperationalAlerts({
  failedJobsCount = 0,
  deadLetterOutboxCount = 0,
  offlineRoutersCount = 0,
} = {}) {
  const alerts = [];
  if (Number(failedJobsCount) > 0) {
    alerts.push({
      code: 'FAILED_JOBS_PRESENT',
      severity: Number(failedJobsCount) >= 5 ? 'critical' : 'warning',
      count: Number(failedJobsCount),
      message: `${failedJobsCount} scheduled job(s) failed and require operator attention.`,
    });
  }
  if (Number(deadLetterOutboxCount) > 0) {
    alerts.push({
      code: 'OUTBOX_DEAD_LETTERS',
      severity: 'critical',
      count: Number(deadLetterOutboxCount),
      message: `${deadLetterOutboxCount} network/billing outbox item(s) reached dead-letter state.`,
    });
  }
  if (Number(offlineRoutersCount) > 0) {
    alerts.push({
      code: 'OFFLINE_ROUTERS',
      severity: 'critical',
      count: Number(offlineRoutersCount),
      message: `${offlineRoutersCount} MikroTik router(s) failed health polling.`,
    });
  }
  return {
    healthy: alerts.length === 0,
    alertCount: alerts.length,
    alerts,
  };
}

module.exports = {
  redactObject,
  formatLogEntry,
  logJson,
  evaluateOperationalAlerts,
};
