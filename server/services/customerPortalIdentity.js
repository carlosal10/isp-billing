'use strict';

const { normalizeMsisdn } = require('../utils/stkPush');

// Financial inactivity is not a portal suspension; archived history keeps
// its existing policy. Privacy-anonymized or disabled identities are denied.
function portalIdentityAvailable(customer) {
  return !!customer && customer.status !== 'anonymized' &&
    customer.portalProfile?.isEnabled !== false && customer.privacyProfile?.isAnonymized !== true;
}
function portalSessionVersion(customer) {
  const version = customer?.portalProfile?.sessionVersion;
  if (version === undefined) return 0;
  return Number.isSafeInteger(version) && version >= 0 ? version : null;
}
function portalVersionFilter(version) {
  return version === 0 ? { $or: [{ 'portalProfile.sessionVersion': 0 }, { 'portalProfile.sessionVersion': { $exists: false } }] }
    : { 'portalProfile.sessionVersion': version };
}

function normalizePortalTenantLookup(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizePortalAccountNumber(value) {
  return String(value || '').trim().toUpperCase();
}

function matchesCustomerCredential(customer, credential) {
  const probe = String(credential || '').trim();
  if (!probe) return false;

  const email = String(customer?.email || '').trim().toLowerCase();
  const phoneRaw = String(customer?.phone || '').trim();
  const normalizedProbePhone = normalizeMsisdn(probe);
  const normalizedCustomerPhone = normalizeMsisdn(phoneRaw);

  if (email && probe.toLowerCase() === email) return true;
  if (phoneRaw && probe === phoneRaw) return true;
  if (normalizedProbePhone && normalizedCustomerPhone && normalizedProbePhone === normalizedCustomerPhone) {
    return true;
  }
  return false;
}

async function resolvePortalLoginMethod(
  customer,
  { credential, pin } = {},
  { comparePin } = {}
) {
  const pinHash = String(customer?.portalProfile?.pinHash || '').trim();
  if (pinHash) {
    if (!pin || typeof comparePin !== 'function') return null;
    return (await comparePin(String(pin), pinHash)) ? 'pin' : null;
  }

  return null;
}

module.exports = {
  matchesCustomerCredential,
  portalIdentityAvailable, portalSessionVersion, portalVersionFilter,
  normalizePortalAccountNumber,
  normalizePortalTenantLookup,
  resolvePortalLoginMethod,
};
