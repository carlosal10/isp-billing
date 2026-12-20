// routes/tenant.js
const express = require('express');
const Tenant = require('../models/Tenant');
const {
  ensureLegacyStaticIpPool,
  getLegacyStaticIpPool,
  isValidIPv4,
} = require('../utils/staticIpPool');
const { requireRole } = require('../middleware/requireRole');
const router = express.Router();

// GET /api/tenant/me - current tenant info from req.tenantId
router.get("/me", async (req, res) => {
  if (!req.tenantId) return res.status(401).json({ ok:false, error:"Missing tenant" });
  try {
    const t = await Tenant.findById(req.tenantId).lean();
    const legacyPoolDoc = await getLegacyStaticIpPool(req.tenantId).catch(() => null);
    const legacyPool = legacyPoolDoc
      ? (typeof legacyPoolDoc.toObject === 'function' ? legacyPoolDoc.toObject() : legacyPoolDoc)
      : null;
    const staticIpPool = Array.isArray(legacyPool?.addressList) && legacyPool.addressList.length
      ? legacyPool.addressList
      : Array.isArray(t?.staticIpPool)
        ? t.staticIpPool
        : [];
    return res.json({
      ok: true,
      id: String(req.tenantId),
      name: t?.name || "",
      subdomain: t?.subdomain ?? null,
      accountPrefix: t?.accountPrefix || "",
      staticIpPool,
      branding: {
        logoUrl: t?.branding?.logoUrl || "",
        primaryColor: t?.branding?.primaryColor || "#0f766e",
        accentColor: t?.branding?.accentColor || "#0284c7",
        supportPhone: t?.branding?.supportPhone || "",
        supportWhatsapp: t?.branding?.supportWhatsapp || "",
        supportEmail: t?.branding?.supportEmail || "",
        customDomain: t?.branding?.customDomain || "",
        portalWelcome: t?.branding?.portalWelcome || "",
        receiptFooter: t?.branding?.receiptFooter || "",
      },
    });
  } catch {
    return res.status(500).json({ ok:false, error:"Failed to load tenant" });
  }
});


// PUT /api/tenant/subdomain - set or update subdomain for this tenant
router.put('/subdomain', async (req, res) => {
  try {
    const { subdomain } = req.body || {};
    if (!subdomain || !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(String(subdomain))) {
      return res.status(400).json({ ok: false, error: 'Invalid subdomain' });
    }
    // Ensure uniqueness
    const exists = await Tenant.findOne({ subdomain: String(subdomain).toLowerCase(), _id: { $ne: req.tenantId } }).select('_id').lean();
    if (exists) return res.status(409).json({ ok: false, error: 'Subdomain already taken' });

    const t = await Tenant.findByIdAndUpdate(
      req.tenantId,
      { $set: { subdomain: String(subdomain).toLowerCase() } },
      { new: true }
    ).lean();

    const root = process.env.ROOT_DOMAIN || null;
    const url = root && t?.subdomain ? `https://${t.subdomain}.${root}` : null;
    return res.json({ ok: true, subdomain: t?.subdomain || null, url });
  } catch (e) {
    return res.status(500).json({ ok: false, error: 'Failed to set subdomain' });
  }
});

// ---- Account number prefix (tenant setting) ----
// PUT /api/tenant/account/prefix { prefix }
router.put('/account/prefix', async (req, res) => {
  try {
    const { prefix } = req.body || {};
    const p = String(prefix || '').trim();
    if (p.length > 20) return res.status(400).json({ ok: false, error: 'Prefix too long (max 20 chars)' });
    const t = await Tenant.findByIdAndUpdate(req.tenantId, { $set: { accountPrefix: p } }, { new: true }).lean();
    return res.json({ ok: true, accountPrefix: t?.accountPrefix || '' });
  } catch (e) {
    return res.status(500).json({ ok: false, error: 'Failed to set account prefix' });
  }
});

// ---- Static IP pool management ----
// PUT /api/tenant/static/ip-pool { pool }
// Accepts an array of IPv4 strings or a single string with IPs separated by commas/newlines/spaces.
router.put('/static/ip-pool', async (req, res) => {
  try {
    let pool = req.body?.pool;
    // Support alternate key 'text'
    if ((pool == null || pool === '') && typeof req.body?.text === 'string') pool = req.body.text;

    let items = [];
    if (Array.isArray(pool)) {
      items = pool;
    } else if (typeof pool === 'string') {
      items = pool
        .split(/[\n,\s]+/g)
        .map((s) => String(s || '').trim())
        .filter(Boolean);
    } else {
      items = [];
    }

    const out = [];
    const seen = new Set();
    for (const v of items) {
      const ip = String(v || '').trim();
      if (!ip) continue;
      if (!isValidIPv4(ip)) continue; // only allow IPv4 in pool
      const key = ip;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(ip);
      if (out.length >= 2048) break; // sanity limit
    }

    const t = await Tenant.findByIdAndUpdate(
      req.tenantId,
      { $set: { staticIpPool: out } },
      { new: true }
    ).lean();
    const syncedPool = await ensureLegacyStaticIpPool(req.tenantId, out).catch(() => null);
    return res.json({
      ok: true,
      staticIpPool: Array.isArray(syncedPool?.addressList) ? syncedPool.addressList : Array.isArray(t?.staticIpPool) ? t.staticIpPool : [],
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: 'Failed to save static IP pool' });
  }
});

// ---- White-label tenant branding ----
// PUT /api/tenant/branding
router.put('/branding', requireRole('owner', 'admin'), async (req, res) => {
  try {
    const body = req.body || {};
    const hexColor = (v, fallback) =>
      /^#[0-9a-fA-F]{3,8}$/.test(String(v || '').trim()) ? String(v).trim() : fallback;
    const clean = (v, max = 300) => String(v || '').trim().slice(0, max);

    const branding = {
      logoUrl: clean(body.logoUrl, 500),
      primaryColor: hexColor(body.primaryColor, '#0f766e'),
      accentColor: hexColor(body.accentColor, '#0284c7'),
      supportPhone: clean(body.supportPhone, 40),
      supportWhatsapp: clean(body.supportWhatsapp, 40),
      supportEmail: clean(body.supportEmail, 120),
      customDomain: clean(body.customDomain, 160).toLowerCase(),
      portalWelcome: clean(body.portalWelcome, 300),
      receiptFooter: clean(body.receiptFooter, 300),
    };

    const updated = await Tenant.findByIdAndUpdate(
      req.tenantId,
      { $set: { branding } },
      { new: true }
    ).lean();

    return res.json({ ok: true, branding: updated?.branding || branding });
  } catch {
    return res.status(500).json({ ok: false, error: 'Failed to save tenant branding' });
  }
});

module.exports = router;
