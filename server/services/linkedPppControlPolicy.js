'use strict';
// Only internal, leased assignment work can use these three RouterOS mutations.
// The default relay and every other command remain read-only.
const CAPABILITY = Symbol('linked-ppp-control');
const id = value => /^[a-f0-9]{24}$/i.test(String(value || ''));
const lower = value => String(value).toLowerCase();
function scopes(env = process.env) {
  if (!env.WG_LINKED_PPP_CONTROL_ROUTES_JSON) return [];
  const bad = () => { throw Error('Invalid linked PPPoE control scope'); };
  if (env.WG_RELAY_ENABLED !== 'true' || !['static','hybrid'].includes(env.WG_RELAY_MODE || 'static') || env.JOBS_ENABLED !== 'false') bad();
  let rows;
  try { rows = JSON.parse(env.WG_LINKED_PPP_CONTROL_ROUTES_JSON); } catch { bad(); }
  if (!Array.isArray(rows) || !rows.length || rows.length > 50) bad();
  const routes = require('../utils/wireguardSshRelay').parseRoutes(env.WG_RELAY_ROUTES_JSON);
  const seen = new Set();
  return rows.map(row => {
    if (!row || !id(row.tenantId) || !id(row.routerId) ||
        Object.keys(row).some(k => !['tenantId','routerId','existingAssignmentIds','allowNewLinks','newLinkUsernames'].includes(k))) bad();
    const tenantId = lower(row.tenantId), routerId = lower(row.routerId), key = tenantId + ':' + routerId;
    const existing = row.existingAssignmentIds || [];
    const newLinkUsernames = row.newLinkUsernames || [];
    if ((row.allowNewLinks !== undefined && typeof row.allowNewLinks !== 'boolean') || !Array.isArray(newLinkUsernames) || newLinkUsernames.length > 50 ||
        newLinkUsernames.some(n => typeof n !== 'string' || !n.trim() || n !== n.trim() || n.length > 128 || /[\x00-\x1f\x7f]/.test(n))) bad();
    if (!Array.isArray(existing) || existing.length > 50 || existing.some(x => !id(x)) || seen.has(key) ||
        !routes.some(r => lower(r.tenantId) === tenantId && lower(r.routerId) === routerId)) bad();
    seen.add(key);
    return { tenantId, routerId, existingAssignmentIds: [...new Set(existing.map(lower))], allowNewLinks: row.allowNewLinks === true, newLinkUsernames: [...new Set(newLinkUsernames)] };
  });
}
function scopeFor(tenantId, routerId, env = process.env) {
  return scopes(env).find(s => s.tenantId === lower(tenantId) && s.routerId === lower(routerId));
}
function approvesNewLink(tenantId, routerId, username, env = process.env) {
  const scope = scopeFor(tenantId, routerId, env);
  return !!scope && (scope.allowNewLinks || scope.newLinkUsernames.includes(username));
}
function approved(a, env = process.env) {
  if (!a || a.accessType !== 'pppoe' || a.authenticationMode !== 'local' || a.provisioningMode !== 'link' ||
      a.desiredState === 'absent' || a.status === 'released' || a.credentialVersion > a.appliedCredentialVersion) return false;
  const scope = scopeFor(a.tenantId, a.routerId, env);
  return !!scope && (a.metadata?.linkedPppControl === true || scope.existingAssignmentIds.includes(lower(a._id)));
}
function allowsWrite(route, path, words, token, env = process.env) {
  if (token !== CAPABILITY || !route || route.managed || !scopeFor(route.tenantId, route.routerId, env) ||
      !Array.isArray(words) || !/^=\.id=\*[0-9a-f]+$/i.test(words[0] || '')) return false;
  if (path === '/ppp/active/remove') return words.length === 1;
  return path === '/ppp/secret/set' && words.length === 2 &&
    (/^=disabled=(yes|no)$/.test(words[1]) || /^=comment=billing-assignment:[a-f0-9]{24}$/i.test(words[1]));
}
module.exports = { CAPABILITY, scopes, scopeFor, approvesNewLink, approved, allowsWrite };
