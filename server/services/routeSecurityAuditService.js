'use strict';

const ROUTE_SECURITY_POLICIES = Object.freeze({
  'GET /api/health': { access: 'public-liveness', reason: 'Public health probe.' },
  'GET /health': { access: 'public-liveness', reason: 'Public health probe.' },
  'GET /ready': { access: 'public-readiness', reason: 'Public readiness probe for deployment platforms.' },
  'GET /api/docs/openapi.yaml': { access: 'public-docs', reason: 'Serves public API contract.' },
  'GET /pl/:token': { access: 'public-redirect', reason: 'Short paylink redirect only.' },
  'GET /metrics': {
    access: 'metrics-token',
    requiredGuards: ['requireMetricsAccess'],
    reason: 'Metrics endpoint must be hidden unless a metrics token is accepted.',
  },
  'USE /api/auth': { access: 'public-auth', reason: 'Tenant login/register surface.' },
  'USE /api/invites': {
    access: 'route-managed-auth',
    reason: 'Invite accept is public; list/create/revoke are guarded inside invites route.',
  },
  'USE /gateway-api/managed-radius': { access: 'managed-radius-binding-token', reason: 'Opt-in per-NAS gateway credentials with exact binding, encrypted snapshot and cache receipt.' },
  'USE /gateway-api/managed-wireguard/peers': { access: 'managed-gateway-token', requiredGuards: ['requireManagedGateway'], reason: 'Dedicated read-only gateway credential; no tenant access.' },
  'USE /platform-api/auth': { access: 'public-platform-auth', reason: 'Platform admin login surface.' },
  'USE /portal-api/auth': { access: 'route-managed-portal-auth', reason: 'Portal login is public; verify is guarded inside route.' },
  'USE /portal-api': {
    access: 'route-managed-portal-auth',
    reason: 'Customer portal API is guarded by requirePortalAuth inside the route module.',
  },
  'USE /api/paylink': { access: 'public-paylink', reason: 'Public customer payment starter.' },
  'USE /api/public/hotspot': {
    access: 'public-captive-portal',
    reason: 'Public hotspot captive portal for plan listing, voucher redemption, and STK checkout.',
  },
  'USE /api/payment/callback': { access: 'provider-callback', reason: 'M-Pesa callback compatibility path.' },
  'USE /api/payments/callback': { access: 'provider-callback', reason: 'M-Pesa callback canonical path.' },
  'USE /api/payment/stripe': { access: 'provider-callback', reason: 'Stripe webhook receiver.' },
  'USE /api/mpesa/c2b': { access: 'provider-callback', reason: 'M-Pesa C2B webhook receiver.' },
  'USE /api/webhooks/whatsapp': {
    access: 'provider-callback',
    reason: 'Meta WhatsApp Cloud API verification and inbound self-service message webhook.',
  },
  'USE /api/integration': {
    access: 'api-key-auth',
    reason: 'Integration API is guarded by API key middleware inside the route module.',
  },
});

const ROUTE_MODULE_POLICIES = Object.freeze([
  {file:'server/routes/platformStaticControl.js',requiredSnippets:['platform-admin','isSuper!==true','Cache-Control','actorId:req.user.sub'],reason:'Static router control requires explicit platform super admin approval.'},
  {file:'server/routes/staticControl.js',requiredSnippets:["requireRole('owner','admin')",'serverId:req.query.routerId','Legacy bulk static writes are disabled'],reason:'Static inventory is read-only exact router scope; broad mutations retired.'},
  {file:'server/routes/networkAssignments.js',requiredSnippets:["router.post('/:id/static-reconciliation/review',requireRole('owner','admin')","router.post('/:id/static-reconciliation/execute',requireRole('owner','admin')",'tenantId:req.tenantId','actorId:actor(req)'],reason:'Static exact reviewed reconciliation is tenant owner/admin only.'},
  {file:'server/routes/platformLocalPppControl.js',requiredSnippets:['platform-admin','isSuper!==true','Cache-Control','actorId:req.user.sub'],reason:'Platform super administrator must approve or revoke exact local PPPoE router control.'},
  {file:'server/routes/networkAssignments.js',requiredSnippets:["router.post('/:id/local-reconciliation/review', requireRole('owner','admin')","router.post('/:id/local-reconciliation/execute', requireRole('owner','admin')",'tenantId:req.tenantId','actorId:actor(req)'],reason:'Only current tenant owners or admins can execute exact reviewed local control.'},
  { file:'server/routes/platformManagedRadius.js', requiredSnippets:['platform-admin', 'isSuper!==true', 'MANAGED_RADIUS_SYNC_ENABLED', 'Cache-Control', 'stage({tenantId'], reason:'Only the platform super administrator can stage disabled RADIUS bindings.' },
  { file:'server/routes/managedRadiusSnapshots.js', requiredSnippets:['MANAGED_RADIUS_SYNC_ENABLED', 'req.headers.authorization', 'issue({bindingId:', 'ack({bindingId:', 'Cache-Control'], reason:'Only scoped RADIUS gateway credentials may request encrypted snapshots and cache acknowledgments.' },
  {
    file: 'server/middleware/requireAuth.js',
    requiredSnippets: ['verifyTenantAccessToken', 'req.authRealm = "tenant-staff"'],
    reason: 'Tenant API authentication must accept tenant-staff access tokens only.',
  },
  {
    file: 'server/middleware/requireTenant.js',
    requiredSnippets: ['Tenant header does not match access token', 'No membership in tenant'],
    reason: 'Tenant context must come from the token and require a current membership.',
  },
  {
    file: 'server/security/tenantSocketAuth.js',
    requiredSnippets: ['verifyTenantAccessToken', 'Tenant does not match access token', 'Tenant membership required'],
    reason: 'Terminal websocket authentication must enforce realm, tenant, and membership.',
  },
  {
    file: 'server/routes/platformAuth.js',
    requiredSnippets: [
      'router.post("/register", registrationLimiter, authorizePlatformRegistration',
      'router.post("/login", loginLimiter',
      'router.get("/verify", requirePlatformAdmin',
      'req.platformBootstrap === true ? true',
    ],
    reason: 'Platform registration must be bootstrap- or super-admin-authorized and verification must enforce its realm.',
  },
  {
    file: 'server/routes/tenantAuth.js',
    requiredSnippets: [
      'router.post("/register", registrationLimiter',
      'router.post("/login", loginLimiter',
      'router.post("/refresh", refreshLimiter',
      'router.get("/me", requireAuth, requireTenant',
    ],
    reason: 'Tenant session introspection must enforce the tenant realm and current membership.',
  },
  {
    file: 'server/services/refreshTokenService.js',
    requiredSnippets: [
      "createHash('sha256')",
      'isRevoked: { $ne: true }',
      'expiresAt: { $gt: now }',
      'revokedAt: now',
    ],
    reason: 'Refresh tokens must be consumed atomically, expire predictably, and record revocation.',
  },
  {
    file: 'server/services/customerPortalIdentity.js',
    requiredSnippets: ['resolvePortalLoginMethod', "return (await comparePin(String(pin), pinHash)) ? 'pin' : null"],
    reason: 'A configured customer portal PIN must not fall back to contact-value authentication.',
  },
  {
    file: 'server/routes/apiKeys.js',
    requiredSnippets: ["router.use(requireRole('owner', 'admin'))"],
    reason: 'API key management must be owner/admin only.',
  },
  {
    file: 'server/routes/auditLogs.js',
    requiredSnippets: ["router.use(requireRole('owner', 'admin'))"],
    reason: 'Audit logs must be owner/admin only.',
  },
  {
    file: 'server/routes/customerPortal.js',
    requiredSnippets: ['router.use(requirePortalAuth)', "router.post('/payments/mpesa/stk', paymentInitiationLimiter"],
    reason: 'Customer portal data routes require portal authentication and payment initiation limits.',
  },
  {
    file: 'server/routes/portalAuth.js',
    requiredSnippets: ["router.post('/login', portalLoginLimiter", "router.post('/challenge', portalChallengeLimiter", "router.post('/challenge/complete', portalChallengeCompleteLimiter", "router.get('/verify', requirePortalAuth"],
    reason: 'Portal sign-in must be rate-limited and portal verification must enforce its token realm.',
  },
  {
    file: 'server/routes/paylink.js',
    requiredSnippets: ["router.post('/stk', paymentInitiationLimiter"],
    reason: 'Public paylink payment initiation must be rate-limited.',
  },
  {
    file: 'server/routes/Customer.js',
    requiredSnippets: [
      '"/:id/privacy/export", requireRole("owner", "admin")',
      '"/:id/privacy/anonymization-plan", requireRole("owner", "admin")',
      '"/:id/privacy/anonymize", requireRole("owner", "admin")',
    ],
    reason: 'Customer privacy export and anonymization actions must be owner/admin only.',
  },
  {
    file: 'server/routes/finance.js',
    requiredSnippets: ["requireRole('owner', 'admin')"],
    reason: 'Finance reports must be owner/admin only.',
  },
  {
    file: 'server/routes/integrationApi.js',
    requiredSnippets: ['router.use(apiKeyAuth)', 'requireApiKeyScope'],
    reason: 'Integration API requires API key authentication and scoped access.',
  },
  {
    file: 'server/routes/invites.js',
    requiredSnippets: ['protectedTenantAccess', 'requireRole("owner", "admin")'],
    reason: 'Invite management must be authenticated and owner/admin only.',
  },
  {
    file: 'server/routes/Invoices.js',
    requiredSnippets: ["requireRole('owner', 'admin')"],
    reason: 'Invoice mutation endpoints must be owner/admin only.',
  },
  {
    file: 'server/routes/paymentConfig.js',
    requiredSnippets: ["router.use(requireRole('owner', 'admin'))", 'serializePaymentConfig'],
    reason: 'Payment credentials must be owner/admin-managed and redacted from responses.',
  },
  {
    file: 'server/models/PaymentConfig.js',
    requiredSnippets: ["set: encryptField", "PaymentConfigSchema.index({ ispId: 1, provider: 1 }, { unique: true })"],
    reason: 'Payment-provider credentials must be encrypted before persistence and unique per tenant/provider.',
  },
  {
    file: 'server/models/MikrotikConnection.js',
    requiredSnippets: ['password: { type: String, required: true, set: encryptField }'],
    reason: 'Router passwords must be encrypted before persistence.',
  },
  {
    file: 'server/models/SmsSettings.js',
    requiredSnippets: ['set: encryptField'],
    reason: 'SMS-provider credentials must be encrypted before persistence.',
  },
  {
    file: 'server/routes/mpesaSettings.js',
    requiredSnippets: ["router.use(requireRole('owner', 'admin'))", 'return req.tenantId', 'serializePaymentConfig'],
    reason: 'Legacy M-Pesa settings must use trusted tenant context, role guards, and redacted responses.',
  },
  {
    file: 'server/routes/mikrotikServers.js',
    requiredSnippets: [
      "router.post('/', requireRole('owner', 'admin')",
      "router.put('/:id', requireRole('owner', 'admin')",
      "router.delete('/:id', requireRole('owner', 'admin')",
    ],
    reason: 'Router credential and inventory mutations must be owner/admin only.',
  },
  {
    file: 'server/routes/mikrotikConnect.js',
    requiredSnippets: ["router.post(\"/\", requireRole('owner', 'admin')"],
    reason: 'Router connection credentials may be changed by owners/admins only.',
  },
  {
    file: 'server/routes/platformControlCenter.js',
    requiredSnippets: ['router.use(requirePlatformSuperAdmin)', "select('_id name subdomain createdAt')", "select(staffFields)", "isSuper:false,isActive:true", "isSuper:{$ne:true}", "$inc:{sessionVersion:1}"],
    reason: 'Only verified platform super admins can read cross-tenant owner metrics.',
  },
  {
    file: 'server/routes/jobs.js',
    requiredSnippets: ['requirePlatformSuperAdmin', "req.authRealm === 'platform-admin'"],
    reason: 'Shared scheduler controls must be restricted to current platform super administrators.',
  },
  {
    file: 'server/routes/nocOperations.js',
    requiredSnippets: ["requireRole('owner', 'admin')"],
    reason: 'NOC incident operations must be owner/admin only.',
  },
  {
    file: 'server/routes/opsHealth.js',
    requiredSnippets: ["requireRole('owner', 'admin')"],
    reason: 'Operational health rollups must be owner/admin only.',
  },
  {
    file: 'server/routes/payment.js',
    requiredSnippets: [
      "router.post('/manual', requireRole('owner', 'admin')",
      "router.post('/adjust', requireRole('owner', 'admin')",
      "router.put('/:id', requireRole('owner', 'admin')",
      "router.delete('/:id', requireRole('owner', 'admin')",
      "router.patch('/:id/restore', requireRole('owner', 'admin')",
      'paymentInitiationLimiter',
    ],
    reason: 'Payment record mutations must be owner/admin only and payment starts must be rate-limited.',
  },
  {
    file: 'server/routes/platformGatewayEvents.js',
    requiredSnippets: ['platformActor(req)'],
    reason: 'Platform gateway-event actions must keep platform actor attribution.',
  },
  {
    file: 'server/routes/serviceOperations.js',
    requiredSnippets: ["requireRole('owner', 'admin')"],
    reason: 'Inventory/IPAM operations must be owner/admin only.',
  },
  {
    file: 'server/routes/sms.js',
    requiredSnippets: [
      "router.post('/settings', requireRole('owner', 'admin')",
      "requireRole('owner', 'admin')",
      'serializeSmsSettings',
    ],
    reason: 'SMS credentials and campaigns must be owner/admin-managed, with credentials redacted from responses.',
  },
  {
    file: 'server/routes/supportOperations.js',
    requiredSnippets: ["requireRole('owner', 'admin')"],
    reason: 'Support and work-order operations must be owner/admin only.',
  },
  {
    file: 'server/models/WireGuardHub.js',
    requiredSnippets: ['privateKey: { type: String, required: true, set: encryptField, select: false }'],
    reason: 'WireGuard hub private keys must be encrypted at rest and excluded from default queries.',
  },
  {
    file: 'server/models/WireGuardPeer.js',
    requiredSnippets: [
      'privateKey: { type: String, default: null, set: encryptField, select: false }',
      'presharedKey: { type: String, default: null, set: encryptField, select: false }',
    ],
    reason: 'WireGuard peer private and preshared keys must be encrypted at rest and excluded from default queries.',
  },
  {
    file: 'server/routes/wireguard.js',
    requiredSnippets: ["router.use(requireRole('owner', 'admin'))"],
    reason: 'WireGuard hub and peer management must be owner/admin only.',
  },
  {
    file: 'server/routes/publicHotspot.js',
    requiredSnippets: [
      "router.post('/:tenantSlug/redeem', paymentInitiationLimiter",
      "router.post('/:tenantSlug/checkout/stk', paymentInitiationLimiter",
    ],
    reason: 'Public hotspot voucher redemption and STK checkout must be rate-limited.',
  },
  {
    file: 'server/routes/hotspotVouchers.js',
    requiredSnippets: [
      "router.post('/batches', requireRole('owner', 'admin')",
      "router.post('/promos', requireRole('owner', 'admin')",
    ],
    reason: 'Voucher batch and promo code mutations must be owner/admin only.',
  },
  {
    file: 'server/routes/subscriberImport.js',
    requiredSnippets: ["router.use(requireRole('owner', 'admin'))"],
    reason: 'Bulk MikroTik and CSV subscriber imports must be owner/admin only.',
  },
  {
    file: 'server/routes/resellers.js',
    requiredSnippets: ["router.use(requireRole('owner', 'admin'))"],
    reason: 'Reseller float wallet and voucher batch issuance must be owner/admin only.',
  },
  {
    file: 'server/routes/messagingChannels.js',
    requiredSnippets: ["router.use(requireRole('owner', 'admin'))", 'serializeSmsSettings'],
    reason: 'Omnichannel messaging credentials must be owner/admin only and redacted in responses.',
  },
  {
    file: 'server/routes/whatsappWebhook.js',
    requiredSnippets: ["router.post('/:tenantSlug', paymentInitiationLimiter"],
    reason: 'Public WhatsApp inbound webhook must be rate-limited.',
  },
  {
    file: 'server/routes/taxCompliance.js',
    requiredSnippets: ["router.use(requireRole('owner', 'admin'))"],
    reason: 'KRA VAT and eTIMS configuration and submissions must be owner/admin only.',
  },
  {
    file: 'server/models/Tenant.js',
    requiredSnippets: ['etimsApiKey: { type: String, set: encryptField, select: false }'],
    reason: 'Tenant eTIMS API keys must be encrypted at rest and excluded from default queries.',
  },
  {
    file: 'server/routes/paymentRails.js',
    requiredSnippets: ["router.use(requireRole('owner', 'admin'))", 'paymentInitiationLimiter'],
    reason: 'Multi-rail payment initiation and M-Pesa reversals must be owner/admin only and rate-limited.',
  },
  {
    file: 'server/routes/routerMaintenance.js',
    requiredSnippets: ["router.use(requireRole('owner', 'admin'))"],
    reason: 'Router drift audits and encrypted configuration backups must be owner/admin only.',
  },
  {
    file: 'server/models/RouterConfigBackup.js',
    requiredSnippets: ['configEncrypted: { type: String, required: true, set: encryptField, select: false }'],
    reason: 'MikroTik configuration backups must be encrypted at rest and excluded from default queries.',
  },
  {
    file: 'server/routes/networkAdvanced.js',
    requiredSnippets: ["router.use(requireRole('owner', 'admin'))"],
    reason: 'RADIUS CoA, RouterOS health polling, GenieACS TR-069, and OLT provisioning must be owner/admin only.',
  },
]);

function normalizePath(value = '') {
  const raw = String(value || '').trim();
  if (!raw || raw === '/') return '/';
  return raw.replace(/\/+$/, '') || '/';
}

function findCallEnd(source, startIndex) {
  const end = source.indexOf('\n);', startIndex);
  if (end !== -1) return end + 3;
  const inlineEnd = source.indexOf(');', startIndex);
  return inlineEnd === -1 ? source.length : inlineEnd + 2;
}

function extractAppRouteMounts(appSource = '') {
  const mounts = [];
  const pattern = /app\.(get|post|put|patch|delete|use)\(\s*["']([^"']+)["']/g;
  let match;
  while ((match = pattern.exec(appSource)) !== null) {
    const startIndex = match.index;
    const callText = appSource.slice(startIndex, findCallEnd(appSource, startIndex));
    mounts.push({
      method: match[1].toUpperCase(),
      path: normalizePath(match[2]),
      key: `${match[1].toUpperCase()} ${normalizePath(match[2])}`,
      callText,
      guards: detectMountGuards(callText),
    });
  }
  return mounts;
}

function detectMountGuards(callText = '') {
  return {
    authenticate: /\bauthenticate\b/.test(callText),
    attachTenant: /\battachTenant\b/.test(callText),
    requirePlatformAdmin: /\brequirePlatformAdmin\b/.test(callText),
    requireMetricsAccess: /\brequireMetricsAccess\b/.test(callText),
    requireManagedGateway: /\brequireManagedGateway\b/.test(callText),
  };
}

function inferredAccess(mount) {
  if (mount.guards.requirePlatformAdmin) return 'platform-admin';
  if (mount.guards.authenticate && mount.guards.attachTenant) return 'tenant-auth';
  if (mount.guards.authenticate) return 'user-auth';
  if (mount.guards.requireMetricsAccess) return 'metrics-token';
  return null;
}

function missingRequiredGuards(mount, policy = {}) {
  return (policy.requiredGuards || []).filter((guard) => !mount.guards[guard]);
}

function auditAppRouteSecurity(appSource = '', policies = ROUTE_SECURITY_POLICIES) {
  const mounts = extractAppRouteMounts(appSource);
  const classified = [];
  const unclassified = [];
  const guardMismatches = [];

  mounts.forEach((mount) => {
    const policy = policies[mount.key] || null;
    const inferred = inferredAccess(mount);
    const missingGuards = missingRequiredGuards(mount, policy || {});
    if (missingGuards.length) {
      guardMismatches.push({ ...mount, policy, missingGuards });
    }

    if (policy || inferred) {
      classified.push({
        ...mount,
        access: policy?.access || inferred,
        reason: policy?.reason || 'Authenticated by app-level middleware.',
      });
      return;
    }

    unclassified.push(mount);
  });

  return {
    ok: unclassified.length === 0 && guardMismatches.length === 0,
    mounts,
    classified,
    unclassified,
    guardMismatches,
  };
}

function auditRouteModulePolicies(fileTextByPath = {}, policies = ROUTE_MODULE_POLICIES) {
  const missing = [];

  policies.forEach((policy) => {
    const text = fileTextByPath[policy.file] || '';
    const missingSnippets = policy.requiredSnippets.filter((snippet) => !text.includes(snippet));
    if (missingSnippets.length) {
      missing.push({
        file: policy.file,
        reason: policy.reason,
        missingSnippets,
      });
    }
  });

  return {
    ok: missing.length === 0,
    checked: policies.length,
    missing,
  };
}

function auditRouteSecurity({ appSource = '', fileTextByPath = {} } = {}) {
  const app = auditAppRouteSecurity(appSource);
  const modules = auditRouteModulePolicies(fileTextByPath);
  return {
    ok: app.ok && modules.ok,
    app,
    modules,
  };
}

module.exports = {
  ROUTE_MODULE_POLICIES,
  ROUTE_SECURITY_POLICIES,
  auditAppRouteSecurity,
  auditRouteModulePolicies,
  auditRouteSecurity,
  detectMountGuards,
  extractAppRouteMounts,
  inferredAccess,
  missingRequiredGuards,
  normalizePath,
};
