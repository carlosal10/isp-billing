'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const p = require('../services/linkedPppControlPolicy');
const tenantId = 'a'.repeat(24), routerId = 'b'.repeat(24), assignmentId = 'c'.repeat(24);
const route = { tenantId, routerId, tunnelHost: '10.80.0.2', relayHost: '10.90.0.2', relayPort: 18728 };
const env = { WG_RELAY_ENABLED: 'true', WG_RELAY_MODE: 'static', JOBS_ENABLED: 'false',
  WG_RELAY_ROUTES_JSON: JSON.stringify([route]), WG_LINKED_PPP_CONTROL_ROUTES_JSON: JSON.stringify([{ tenantId, routerId, existingAssignmentIds: [assignmentId] }]) };
const a = { _id: assignmentId, tenantId, routerId, accessType: 'pppoe', authenticationMode: 'local', provisioningMode: 'link', desiredState: 'suspended', status: 'provisioning', credentialVersion: 0, appliedCredentialVersion: 0 };
test('explicit router scope, existing assignment approval and opt-in metadata are required', () => {
  assert.deepEqual(p.scopes({}), []);
  assert.equal(p.approved(a, {}), false);
  assert.equal(p.approved(a, env), true);
  assert.equal(p.approved({ ...a, _id: 'd'.repeat(24) }, env), false);
  assert.equal(p.approved({ ...a, _id: 'd'.repeat(24), metadata: { linkedPppControl: true } }, env), true);
  for (const changes of [{ tenantId: 'd'.repeat(24) }, { authenticationMode: 'radius' }, { provisioningMode: 'create' }, { desiredState: 'absent' }, { credentialVersion: 1 }]) assert.equal(p.approved({ ...a, ...changes }, env), false);
  assert.throws(() => p.scopes({ ...env, JOBS_ENABLED: 'true' }));
  assert.throws(() => p.scopes({ ...env, WG_RELAY_MODE: 'managed' }));
});
test('internal capability allows only exact PPPoE link/access words on opted-in router', () => {
  const allowed = (path, words, token = p.CAPABILITY, r = route) => p.allowsWrite(r, path, words, token, env);
  assert.equal(allowed('/ppp/secret/set', ['=.id=*A5','=disabled=yes']), true);
  assert.equal(allowed('/ppp/secret/set', ['=.id=*A5','=disabled=no']), true);
  assert.equal(allowed('/ppp/secret/set', ['=.id=*A5','=comment=billing-assignment:' + assignmentId]), true);
  assert.equal(allowed('/ppp/active/remove', ['=.id=*FA']), true);
  assert.equal(allowed('/ppp/secret/set', ['=.id=*A5','=disabled=yes'], 'fake'), false);
  assert.equal(allowed('/ppp/secret/set', ['=.id=*A5','=disabled=yes'], p.CAPABILITY, { ...route, tenantId: 'd'.repeat(24) }), false);
  assert.equal(allowed('/ppp/secret/set', ['=.id=*A5','=password=example']), false);
  assert.equal(allowed('/ppp/secret/set', ['=.id=*A5','=disabled=yes','=profile=other']), false);
  assert.equal(allowed('/ppp/secret/remove', ['=.id=*A5']), false);
  assert.equal(allowed('/ppp/active/remove', ['=numbers=all']), false);
  assert.equal(allowed('/ip/firewall/filter/remove', ['=.id=*A5']), false);
});

test('hardware canary permits just one named new link until broad enrollment is explicitly approved', () => {
  const limited = { ...env, WG_LINKED_PPP_CONTROL_ROUTES_JSON: JSON.stringify([{ tenantId, routerId, newLinkUsernames: ['pilot-local'] }]) };
  assert.equal(p.approvesNewLink(tenantId, routerId, 'pilot-local', limited), true);
  assert.equal(p.approvesNewLink(tenantId, routerId, 'paying-customer', limited), false);
  assert.equal(p.approvesNewLink(tenantId, routerId, 'pilot-local', env), false);
  const all = { ...env, WG_LINKED_PPP_CONTROL_ROUTES_JSON: JSON.stringify([{ tenantId, routerId, allowNewLinks: true }]) };
  assert.equal(p.approvesNewLink(tenantId, routerId, 'any-new-link', all), true);
});
