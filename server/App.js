// App.js
require("dotenv").config();
if (process.env.MPESA_CALLBACK_URL) {
  process.env.MPESA_CALLBACK_URL = process.env.MPESA_CALLBACK_URL.trim();
}
const { validateEnv } = require("./utils/env");
validateEnv();
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const cookieParser = require('cookie-parser');
const path = require("path");
const { buildBaseUrl } = require("./utils/paylink");
const requireAuth = require("./middleware/requireAuth");
const requireTenant = require("./middleware/requireTenant");
const requirePlatformAdmin = require("./middleware/requirePlatformAdmin");
const requirePlatformSuperAdmin = require("./middleware/requirePlatformSuperAdmin");
const requireManagedGateway = require("./middleware/requireManagedGateway");
const { authenticateTenantSocket } = require("./security/tenantSocketAuth");
const {
  canUseTerminalRole,
  parseCli,
  isAllowed,
  redactCommand,
  sanitizeTerminalResult,
  sanitizeTerminalWords,
  sendCommand: sendTerminalCommand,
} = require("./services/terminal");
const { isPublicRequestPath } = require("./middleware/publicPaths");
const { requestContext } = require("./middleware/requestContext");
const { securityHeaders } = require("./middleware/securityHeaders");
const stripeWebhook = require("./routes/stripeWebhook");
const {
  requestMetricsMiddleware,
  requireMetricsAccess,
} = require("./middleware/requestMetrics");

const app = express();

// ---- HTTP + Socket.IO ----
const http = require("http");
const { Server } = require("socket.io");
const server = http.createServer(app);

// ---- CORS origins (prod + local dev) ----
function parseOrigins(value) {
  return String(value || "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

const CLIENT_ORIGINS = parseOrigins(process.env.CLIENT_ORIGINS || process.env.CLIENT_URL);
const ALLOWED_ORIGINS = [
  ...CLIENT_ORIGINS,
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "https://isp-billing-is9m.onrender.com",
  "https://isp-billing-1crk.onrender.com",
].filter(Boolean);

const io = new Server(server, {
  cors: {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true); // allow server-to-server / curl
      if (ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
      return cb(new Error("CORS blocked (WS): " + origin));
    },
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "x-isp-id", "x-isp-server", "X-Request-ID"],
    credentials: true,
  },
});

// ----------------- Middleware -----------------
app.set("trust proxy", 1);
app.use(requestContext());
app.use(securityHeaders());
app.use(requestMetricsMiddleware());
// Stripe signature verification requires the untouched request bytes.
// This mount must remain before the global JSON parser.
app.use("/api/payment/stripe", stripeWebhook);
app.use(express.json({ limit: "1mb", verify(req,res,buf){
  if(req.originalUrl.startsWith("/api/webhooks/whatsapp/")) req.rawWhatsAppBody=Buffer.from(buf);
} }));
app.use(cookieParser());

// CORS (HTTP)
app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
      return cb(new Error("CORS blocked: " + origin));
    },
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "x-isp-id", "X-Requested-With", "x-isp-server", "X-API-KEY", "X-Platform-Bootstrap-Token", "Accept", "X-Request-ID"],
    exposedHeaders: ["X-Request-ID"],
    credentials: true,
    optionsSuccessStatus: 204,
  })
);

// Preflight early (Express 5): RegExp catch-all
app.options(/.*/, (req, res) => res.sendStatus(204));

// ---- Lightweight request logger (proves headers arrive) ----
app.use((req, res, next) => {
  const t0 = Date.now();
  res.on("finish", () => {
    const dur = Date.now() - t0;
    const sawAuth = !!req.headers.authorization;
    const hasTenantHeader = !!req.headers["x-isp-id"];
    console.log(
      `[${req.id}] [${req.method}] ${res.statusCode} ${normalizePath(req.originalUrl)} ${dur}ms`,
      { sawAuth, hasTenantHeader }
    );
  });
  next();
});

// ----------------- MongoDB -----------------
async function connectDatabase({ jobs = true } = {}) {
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
    console.log("✅ Connected to MongoDB Atlas");
    const { jobsEnabledByDefault, syncScheduledJobStates } = require("./utils/scheduler");
    if (!jobs || !jobsEnabledByDefault()) return;
    const { registerJobs } = require("./jobs/register");
    registerJobs();
    await syncScheduledJobStates().catch((err) => {
      console.warn("[scheduler] failed to sync persisted job state", err?.message || err);
    });
}

// ----------------- Auth Middlewares -----------------
const authenticate = (req, res, next) => {
  if (req.method === "OPTIONS") return res.sendStatus(204);
  if (isPublicRequestPath(req.originalUrl || req.url || "")) return next();
  return requireAuth(req, res, next);
};

const attachTenant = (req, res, next) => {
  if (isPublicRequestPath(req.originalUrl || req.url || "")) return next();
  return requireTenant(req, res, next);
};

// ----------------- Routes -----------------
// Core
const customerRoutes = require("./routes/Customer");
const planRoutes = require("./routes/plans");
const invoiceRoutes = require("./routes/Invoices");
const financeRoutes = require("./routes/finance");
const auditLogRoutes = require("./routes/auditLogs");
const teamAccessRoutes = require("./routes/teamAccess");
const nocOperationsRoutes = require("./routes/nocOperations");
const opsHealthRoutes = require("./routes/opsHealth");
const serviceOperationsRoutes = require("./routes/serviceOperations");
const supportOperationsRoutes = require("./routes/supportOperations");
const usageLogsRoutes = require("./routes/usageLogs");
const networkAssignmentsRoutes = require("./routes/networkAssignments");
const radiusServersRoutes = require("./routes/radiusServers");
const networkUsageRoutes = require("./routes/networkUsage");
const fupPoliciesRoutes = require("./routes/fupPolicies");
const wireguardRoutes = require("./routes/wireguard");
const subscriberImportRoutes = require("./routes/subscriberImport");
const resellersRoutes = require("./routes/resellers");
const taxComplianceRoutes = require("./routes/taxCompliance");
const paymentRailsRoutes = require("./routes/paymentRails");
const routerMaintenanceRoutes = require("./routes/routerMaintenance");
const networkAdvancedRoutes = require("./routes/networkAdvanced");
const statsRoutes = require("./routes/Stats");

// Auth (HYBRID SPLIT)
const tenantAuthRoutes = require("./routes/tenantAuth");      // /api/auth/*
const invitesRoutes = require("./routes/invites");
const platformAuthRoutes = require("./routes/platformAuth");  // /platform-api/auth/*
const portalAuthRoutes = require("./routes/portalAuth");
const customerPortalRoutes = require("./routes/customerPortal");
const platformGatewayEventsRoutes = require("./routes/platformGatewayEvents");

// MikroTik
const mikrotikUserRoutes = require("./routes/mikrotikUser");
const mikrotikConnectRoutes = require("./routes/mikrotikConnect");
const mikrotikServersRoutes = require("./routes/mikrotikServers");
const mikrotikRoutes = require("./routes/mikrotik");
const mikrotikTerminalRoutes = require("./routes/mikrotikTerminal");
const mikrotikAdminRoutes = require("./routes/mikrotikAdmin");
const staticControlRoutes = require("./routes/staticControl");
const queuesRoutes = require("./routes/queues");
const arpRoutes = require("./routes/arp");
const pppoeRoutes = require("./routes/pppoe");
const customersProfilesRoutes = require("./routes/customersProfiles");
const mikrotikProfilesRoutes = require("./routes/mikrotikProfiles");
const staticCandidatesRoutes = require("./routes/staticCandidates");

// Hotspot
const hotspotPlansRoutes = require("./routes/hotspotPlans");
const hotspotVouchersRoutes = require("./routes/hotspotVouchers");
const publicHotspotRoutes = require("./routes/publicHotspot");
const hotspotRoutes = require("./routes/hotspot");

// Payments
const paymentRoutes = require("./routes/payment");
const paymentCallbackRoutes = require("./routes/paymentCallback");
const paymentConfigRoutes = require("./routes/paymentConfig");
const mpesaC2BRoutes = require("./routes/mpesaC2B");
const mpesaSettingsRoutes = require("./routes/mpesaSettings");
const smsRoutes = require("./routes/sms");
const messagingChannelsRoutes = require("./routes/messagingChannels");
const whatsappWebhookRoutes = require("./routes/whatsappWebhook");
const paylinkRoutes = require("./routes/paylink");
const paylinkAdminRoutes = require("./routes/paylinkAdmin");
const healthDetailRoutes = require("./routes/health");
const eventsRoutes = require("./routes/events");
const jobsRoutes = require("./routes/jobs");
const platformControlCenterRoutes = require("./routes/platformControlCenter");
const apiKeysRoutes = require("./routes/apiKeys");
const integrationApiRoutes = require("./routes/integrationApi");
const flagsRoutes = require("./routes/flags");
const archiveRoutes = require("./routes/archive");
const {
  buildLiveness,
  buildReadiness,
  readinessStatusCode,
} = require("./services/runtimeHealthService");
const {
  normalizePath,
  renderPrometheusMetrics,
  requestMetrics,
} = require("./services/requestMetricsService");
const { createProcessLifecycle } = require("./services/processLifecycleService");
const { shutdown: shutdownMikrotikPool } = require("./utils/mikrotikConnectionManager");

// Debug
const debugRoutes = require("./routes/debug");
const tenantRoutes = require("./routes/tenant");
const accountRoutes = require("./routes/account");
const fs = require('fs');

const linkedPppControl = require('./services/linkedPppControlService');
const lifecycle = createProcessLifecycle({
  server,
  mongooseInstance: mongoose,
  shutdownTasks: [
    { name: 'linked-ppp-control', run: linkedPppControl.stop },
    {
      name: 'mikrotik-connection-pool',
      run: shutdownMikrotikPool,
    },
  ],
  timeoutMs: process.env.SHUTDOWN_TIMEOUT_MS,
  logger: console,
});

// ----------------- Health -----------------
app.get("/api/health", (req, res) => res.json(buildLiveness()));
app.use("/api/health", authenticate, attachTenant, healthDetailRoutes);
// Simple unauthenticated health endpoint (useful for external probes and CORS preflight)
app.get("/health", (req, res) => res.json(buildLiveness()));
app.get("/ready", (req, res) => {
  const report = buildReadiness({ mongooseInstance: mongoose, lifecycleState: lifecycle.state });
  res.status(readinessStatusCode(report)).json(report);
});
app.get("/metrics", requireMetricsAccess(), (req, res) => {
  res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
  res.send(renderPrometheusMetrics(requestMetrics.snapshot()));
});
// Serve OpenAPI (raw yaml)
app.get('/api/docs/openapi.yaml', (req, res) => {
  try {
    const p = path.resolve(__dirname, '../docs/openapi.yaml');
    res.setHeader('Content-Type', 'application/yaml');
    fs.createReadStream(p).pipe(res);
  } catch { res.status(404).end(); }
});
// Short paylink redirect (e.g., https://server/pl/<token>)
app.get('/pl/:token', (req, res) => {
  const token = req.params.token;
  if (!token) return res.status(400).send('Missing pay token');
  try {
    const base = buildBaseUrl();
    if (!base) {
      return res.redirect(302, `/pay?token=${encodeURIComponent(token)}`);
    }
    const target = `${base}/pay?token=${encodeURIComponent(token)}`;
    return res.redirect(302, target);
  } catch (err) {
    console.warn('[paylink-short] redirect failed', err?.message || err);
    return res.redirect(302, `/pay?token=${encodeURIComponent(token)}`);
  }
});
// NOTE: Defer mounting any generic '/api' guarded stacks until after public routes

// ----------------- Mount APIs -----------------
// Tenant realm auth
app.use("/api/auth", tenantAuthRoutes);
app.use("/api/invites", invitesRoutes);

// Platform-admin realm
app.use("/platform-api/auth", platformAuthRoutes);
app.use("/platform-api/gateway-events", requirePlatformAdmin, platformGatewayEventsRoutes);
app.use("/platform-api/managed-wireguard/routes", requirePlatformAdmin, require("./routes/platformManagedWireGuard"));
app.use("/platform-api/local-ppp-control", requirePlatformAdmin, require("./routes/platformLocalPppControl"));
app.use("/platform-api/static-control", requirePlatformAdmin, require("./routes/platformStaticControl"));
app.use("/platform-api/managed-radius", requirePlatformAdmin, requirePlatformSuperAdmin, require("./routes/platformManagedRadius"));
app.use("/platform-api/control-center", requirePlatformAdmin, requirePlatformSuperAdmin, platformControlCenterRoutes);
app.use("/platform-api", requirePlatformAdmin, jobsRoutes);
app.use("/gateway-api/managed-wireguard/peers", requireManagedGateway, require("./routes/managedGatewayPeers"));
const managedRadiusSnapshotRoutes = require("./routes/managedRadiusSnapshots").createRouter();
app.use("/gateway-api/managed-radius", managedRadiusSnapshotRoutes);
app.use("/portal-api/auth", portalAuthRoutes);
app.use("/portal-api", customerPortalRoutes);

// Public paylink endpoints (must be before any generic /api auth wrappers)
app.use("/api/paylink", paylinkRoutes);
app.use("/api/public/hotspot", publicHotspotRoutes);
// Public payment provider callbacks (support both singular/plural path variations)
app.use("/api/payment/callback", paymentCallbackRoutes);
app.use("/api/payments/callback", paymentCallbackRoutes);
app.use("/api/mpesa/c2b", mpesaC2BRoutes);
app.use("/api/webhooks/whatsapp", whatsappWebhookRoutes);
app.use("/api/integration", integrationApiRoutes);

// Now mount generic '/api' stacks and protected APIs
app.use("/api", authenticate, attachTenant, eventsRoutes);
app.use("/api", authenticate, attachTenant, jobsRoutes);
app.use("/api/api-keys", authenticate, attachTenant, apiKeysRoutes);
app.use("/api/flags", authenticate, attachTenant, flagsRoutes);
app.use("/api", authenticate, attachTenant, archiveRoutes);

// Tenant-protected app APIs
app.use("/api/customers", authenticate, attachTenant, customerRoutes);
app.use("/api/plans", authenticate, attachTenant, planRoutes);
app.use("/api/invoices", authenticate, attachTenant, invoiceRoutes);
app.use("/api/finance", authenticate, attachTenant, financeRoutes);
app.use("/api/audit-logs", authenticate, attachTenant, auditLogRoutes);
app.use("/api/team", authenticate, attachTenant, teamAccessRoutes);
app.use("/api/noc", authenticate, attachTenant, nocOperationsRoutes);
app.use("/api/ops-health", authenticate, attachTenant, opsHealthRoutes);
app.use("/api/service-ops", authenticate, attachTenant, serviceOperationsRoutes);
app.use("/api/support", authenticate, attachTenant, supportOperationsRoutes);
app.use("/api/usageLogs", authenticate, attachTenant, usageLogsRoutes);
app.use("/api/network/assignments", authenticate, attachTenant, networkAssignmentsRoutes);
app.use("/api/network/radius-servers", authenticate, attachTenant, radiusServersRoutes);
app.use("/api/network/usage", authenticate, attachTenant, networkUsageRoutes);
app.use("/api/network/fup-policies", authenticate, attachTenant, fupPoliciesRoutes);
app.use("/api/network/wireguard", authenticate, attachTenant, wireguardRoutes);
app.use("/api/network/maintenance", authenticate, attachTenant, routerMaintenanceRoutes);
app.use("/api/network/advanced", authenticate, attachTenant, networkAdvancedRoutes);
app.use("/api/import", authenticate, attachTenant, subscriberImportRoutes);
app.use("/api/resellers", authenticate, attachTenant, resellersRoutes);
app.use("/api/tax", authenticate, attachTenant, taxComplianceRoutes);
app.use("/api/payment-rails", authenticate, attachTenant, paymentRailsRoutes);
app.use("/api/stats", authenticate, attachTenant, statsRoutes);
app.use("/api/tenant", authenticate, attachTenant, tenantRoutes);
app.use("/api/account", authenticate, attachTenant, accountRoutes);
app.use("/api/queues", authenticate, attachTenant, queuesRoutes);
app.use("/api/arp", authenticate, attachTenant, arpRoutes);
app.use("/api/pppoe", authenticate, attachTenant, pppoeRoutes);  
app.use("/api/customers", authenticate, attachTenant, customersProfilesRoutes);
app.use("/api/mikrotik", authenticate, attachTenant, mikrotikProfilesRoutes);
app.use("/api/static-candidates", authenticate, attachTenant, staticCandidatesRoutes);


// MikroTik PPPoE & connectivity
app.use("/api/pppoe", authenticate, attachTenant, mikrotikUserRoutes);
app.use("/api/connect", authenticate, attachTenant, mikrotikConnectRoutes);
app.use("/api", authenticate, attachTenant, mikrotikRoutes);

// Terminal: allow OPTIONS, then auth
app.use(
  "/api/mikrotik/terminal",
  (req, res, next) => (req.method === "OPTIONS" ? res.sendStatus(204) : next()),
  authenticate,
  attachTenant,
  mikrotikTerminalRoutes
);

// Admin Mikrotik ops (whitelist, connection upsert/test)
app.use("/api/mikrotik/admin", authenticate, attachTenant, mikrotikAdminRoutes);
app.use("/api/mikrotik/servers", authenticate, attachTenant, mikrotikServersRoutes);
// Static-IP migration & enforcement (monitor -> enforce)
app.use("/api/static", authenticate, attachTenant, staticControlRoutes);

// Hotspot
app.use("/api/hotspot-plans", authenticate, attachTenant, hotspotPlansRoutes);
app.use("/api/hotspot/vouchers", authenticate, attachTenant, hotspotVouchersRoutes);
app.use("/api/hotspot", authenticate, attachTenant, hotspotRoutes);

// Payments & M-Pesa
app.use("/api/payments", authenticate, attachTenant, paymentRoutes);
app.use("/api/payment-config", authenticate, attachTenant, paymentConfigRoutes);
app.use("/api/mpesa-settings", authenticate, attachTenant, mpesaSettingsRoutes);
// SMS settings/templates (tenant)
app.use("/api/sms", authenticate, attachTenant, smsRoutes);
app.use("/api/channels", authenticate, attachTenant, messagingChannelsRoutes);
// Admin/protected paylink helpers
app.use("/api/paylink/admin", authenticate, attachTenant, paylinkAdminRoutes);

// Debug (echo headers as seen *after* guards)
app.use("/api/debug", authenticate, attachTenant, debugRoutes);

// ----------------- Serve SPA (static build) -----------------
// Gate behind SERVE_CLIENT to avoid double-hosting when frontend is separate
if (String(process.env.SERVE_CLIENT).toLowerCase() === 'true') {
  try {
    const buildDir = path.resolve(__dirname, "../build");
    app.use(express.static(buildDir));
    // Rewrite non-API routes to index.html so deep-links refresh
    app.get(/^(?!\/(api|platform-api)\b).*$/, (req, res, next) => {
      if (req.method !== 'GET') return next();
      res.sendFile(path.join(buildDir, "index.html"));
    });
  } catch {}
}

// ----------------- Socket.IO (namespaced terminal) -----------------
io.of("/terminal").use(async (socket, next) => {
  try {
    const context = await authenticateTenantSocket(socket.handshake.auth || {});
    if (!canUseTerminalRole(context.role)) {
      return next(new Error("Terminal role required"));
    }
    socket.user = context.user;
    socket.tenantId = context.tenantId;
    socket.membership = context.membership;
    socket.role = context.role;
    socket.authToken = context.authToken;
    return next();
  } catch (err) {
    return next(new Error("Unauthorized"));
  }
});

io.of("/terminal").on("connection", (socket) => {
  console.log("🔌 terminal connected", { user: socket.user?.sub, tenant: socket.tenantId });
  socket.on("exec", async (payload) => {
    try {
      const command = payload?.command;
      const context = await authenticateTenantSocket({
        token: socket.authToken,
        ispId: socket.tenantId,
      });
      socket.membership = context.membership;
      socket.role = context.role;
      if (!canUseTerminalRole(context.role)) {
        throw new Error("Terminal role required");
      }
      const { path, words } = parseCli(command);
      if (!isAllowed(path)) return socket.emit("error", `Not allowed: ${path}`);
      const result = await sendTerminalCommand(socket.tenantId, path, words);
      socket.emit("result", {
        command: redactCommand(command),
        words: sanitizeTerminalWords(words),
        result: sanitizeTerminalResult(result),
      });
    } catch (e) {
      const authorizationFailure = /token|tenant|membership|jwt|expired|role|forbidden/i.test(e?.message || "");
      socket.emit("error", authorizationFailure ? "Session expired or tenant access revoked" : (e?.message || "exec failed"));
      if (authorizationFailure) socket.disconnect(true);
    }
  });
  socket.on("disconnect", () => console.log("🔌 terminal disconnected"));
});

// ----------------- 404 & Error -----------------
app.use((req, res) =>
  res.status(404).json({
    ok: false,
    error: `Route not found: ${req.originalUrl}`,
    requestId: req.id || null,
  })
);
app.use((err, req, res, next) => {
  console.error("🔥 Error:", { requestId: req.id || null, error: err });
  res.status(500).json({ ok: false, error: "Internal server error", requestId: req.id || null });
});
// ----------------- Start -----------------
const PORT = process.env.PORT || 5000;
// IMPORTANT: use server.listen so Socket.IO works
async function start({ port = PORT, host, jobs = true, signals = true } = {}) {
  if (process.env.WG_RELAY_ENABLED === 'true' && require('./utils/scheduler').jobsEnabledByDefault()) {
    throw new Error('Read-only staging relay requires JOBS_ENABLED=false');
  }
  const managedRelay = require("./services/managedWireGuardRelay").managedModeEnabled();
  if (process.env.WG_RELAY_ENABLED === "true" && !["static", "managed", "hybrid"].includes(process.env.WG_RELAY_MODE || "static")) {
    throw new Error("WG_RELAY_CONFIGURATION");
  }
  if (managedRelay) {
    require("./services/managedWireGuardRelay").validateManagedStartup();
    if (process.env.WG_MANAGED_ENROLLMENT_ENABLED === "true") {
      require("./services/managedWireGuardEnrollment").enrollmentConfig();
      requireManagedGateway.gatewayToken();
    }
  }
  require('./services/linkedPppControlPolicy').scopes();
  await connectDatabase({ jobs });
  if (require("./services/staticControlCapability").enabled()) {
    try { await require("./models/StaticControlGrant").createIndexes(); await require("./models/StaticReconciliation").createIndexes(); }
    catch { await mongoose.disconnect(); throw new Error("Static control indexes could not be initialized"); }
  }
  if (require("./services/localPppControlCapability").enabled()) {
    try { await require("./models/LocalPppControlGrant").createIndexes(); await require("./models/LocalPppReconciliation").createIndexes(); }
    catch { await mongoose.disconnect(); throw new Error("Local PPPoE control indexes could not be initialized"); }
  }
  if (managedRelay) {
    try { await require("./models/ManagedWireGuardRoute").createIndexes(); }
    catch { await mongoose.disconnect(); throw new Error("Managed relay unique indexes could not be initialized"); }
  }
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => { server.removeListener('error', reject); resolve(); });
  });
  if (jobs) linkedPppControl.start();
  if (signals) lifecycle.installSignalHandlers();
  return server;
}

async function stop() {
  linkedPppControl.stop();
  await new Promise((resolve) => io.close(resolve));
  await shutdownMikrotikPool();
  await mongoose.disconnect();
}

if (require.main === module) {
  start().then(() => {
    console.log(`HTTP+WS server listening on ${PORT}`);
    // Recover notifications lost between a database commit and delivery. Runs
    // once when Render is already awake; no timer or remote keepalive.
    void require('./services/managedEnrollmentWake').signal();
    if (require('./services/managedWireGuardRelay').managedModeEnabled()) {
      // A failed managed-only readiness check must not take the existing static
      // router or application offline; the result is a private Render log.
      void require('./utils/wireguardSshRelay').probeManagedTransport().then(result => {
        console.log('Managed SSH transport self-check:', result.code);
      }).catch(() => console.warn('Managed SSH transport self-check: WG_RELAY_PROBE_UNKNOWN'));
    }
  }).catch((err) => {
    console.error('Server startup failed:', err.message);
    process.exitCode = 1;
  });
}

module.exports = app;
module.exports.start = start;
module.exports.stop = stop;
module.exports.httpServer = server;
