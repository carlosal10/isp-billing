export const DUE_WINDOW_DAYS = 3;
export const REFRESH_FAST_MS = 20_000;
export const REFRESH_SLOW_MS = 60_000;
export const PAGE_SIZE = 10;

export const safeDate = (d) => {
  if (!d) return null;
  const t = new Date(d);
  return Number.isFinite(t.getTime()) ? t : null;
};

export function formatDate(d) {
  const t = safeDate(d);
  return t ? t.toLocaleString() : "-";
}

export function daysUntil(date, now = Date.now()) {
  const d = safeDate(date);
  if (!d) return Infinity;
  return Math.ceil((d.getTime() - now) / (1000 * 60 * 60 * 24));
}

export function daysSince(date, now = Date.now()) {
  const d = safeDate(date);
  if (!d) return 0;
  return Math.ceil((now - d.getTime()) / (1000 * 60 * 60 * 24));
}

export async function retry(fn, { attempts = 2, baseDelay = 400 } = {}) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, baseDelay * (i + 1)));
    }
  }
  throw lastErr;
}

export function accountKeys(value) {
  const raw = (value == null ? "" : String(value)).trim();
  if (!raw) return [];
  const keys = new Set();
  const push = (key) => {
    if (key) keys.add(key);
  };
  push(raw);
  push(raw.toUpperCase());
  push(raw.toLowerCase());
  const compact = raw.replace(/[^A-Za-z0-9]/g, "");
  if (compact && compact !== raw) {
    push(compact);
    push(compact.toUpperCase());
    push(compact.toLowerCase());
  }
  return Array.from(keys);
}

export function deriveCreatedAt(customer) {
  if (!customer) return null;
  if (customer.createdAt) {
    const dt = new Date(customer.createdAt);
    return Number.isFinite(dt.getTime()) ? dt : null;
  }
  const rawId = customer._id ? String(customer._id) : "";
  if (rawId.length === 24) {
    const ts = parseInt(rawId.slice(0, 8), 16);
    if (Number.isFinite(ts)) return new Date(ts * 1000);
  }
  return null;
}

export function exportOnlineUsersCsv(rows) {
  if (!rows || !rows.length) return;
  const headers = [
    "Source",
    "Account",
    "Name",
    "Phone",
    "IP",
    "Uptime",
    "Bytes In",
    "Bytes Out",
    "Plan",
  ];
  const out = [
    headers,
    ...rows.map((r) => [
      r.source,
      r.accountNumber,
      r.name,
      r.phone,
      r.ip,
      r.uptime,
      r.bytesIn,
      r.bytesOut,
      r.planName,
    ]),
  ]
    .map((a) => a.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","))
    .join("\n");

  const blob = new Blob([out], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `online-users-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function buildCustomerByAccountIndex(customers = []) {
  const map = new Map();
  for (const c of customers) {
    const baseKeys = accountKeys(c?.accountNumber);
    const aliasKeys = Array.isArray(c?.accountAliases)
      ? c.accountAliases.flatMap((alias) => accountKeys(alias))
      : [];
    const keys = [...baseKeys, ...aliasKeys];
    for (const key of keys) {
      if (key && !map.has(key)) {
        map.set(key, c);
      }
    }
  }
  return map;
}

export function buildCustomerByStaticIpIndex(customers = []) {
  const map = new Map();
  for (const c of customers) {
    const ip = c?.staticConfig?.ip;
    if (!ip) continue;
    const raw = String(ip).trim();
    if (raw) {
      if (!map.has(raw)) map.set(raw, c);
      const lower = raw.toLowerCase();
      if (!map.has(lower)) map.set(lower, c);
    }
  }
  return map;
}

export function normalizeByteCounter(...values) {
  for (const value of values) {
    if (typeof value !== 'number' && typeof value !== 'string') continue;
    if (!/^\d+$/.test(String(value).trim())) continue;
    const n = Number(value);
    if (Number.isSafeInteger(n) && n >= 0) return n;
  }
  return null;
}

export function enrichOnlineSessions({
  pppoeSessions = [],
  hotspotSessions = [],
  staticSessions = [],
  showHotspot = false,
  showStatic = true,
  customerByAccount = new Map(),
  customerByStaticIp = new Map(),
}) {
  const mapSession = (s, source) => {
    const hasExactLookup=Object.hasOwn(s,"_dashboardCustomer");
    const username = s.username || s.name || s.user || s.account || s.login || "";
    const acct = String(username || "").trim();
    const accountCandidates = [
      ...accountKeys(username),
      ...accountKeys(s.accountNumber),
    ];
    let c=hasExactLookup?s._dashboardCustomer:null;
    for(const key of hasExactLookup?[]:accountCandidates) {
      if (!key) continue;
      c = customerByAccount.get(key);
      if (c) break;
    }
    if (!c&&!hasExactLookup) {
      const ipRaw = s.address || s.ip || s.ipAddress || "";
      const ipKey = String(ipRaw || "").trim();
      if (ipKey) {
        const candidates = [ipKey, ipKey.toLowerCase()];
        for (const key of candidates) {
          c = customerByStaticIp.get(key);
          if (c) break;
        }
      }
    }
    const status = (c?.status || "").toString().toLowerCase();
    const apiDisabled =
      typeof s.queueDisabled !== "undefined"
        ? !!s.queueDisabled
        : typeof s.disabled !== "undefined"
          ? !!s.disabled
          : undefined;
    // An observed PPPoE session is online even when its billing record is inactive.
    // Don't derive its network action from billing status when the router flag is absent.
    const isDisabled =
      apiDisabled !== undefined ? apiDisabled : source === "PPPoE" ? false : Boolean(status && status !== "active");
    const uptimeStr = s.uptime || (s.lastSeen ? `Last seen ${s.lastSeen}` : "-");
    const uptimeMs =
      typeof s.uptimeMs === "number" && Number.isFinite(s.uptimeMs) ? s.uptimeMs : null;
    const accountNumberOut =
      c?.accountNumber || accountCandidates.find(Boolean) || acct || "-";

    return {
      accountNumber:accountNumberOut,
      actionAccount:hasExactLookup?(typeof username==="string"&&username.length<=128&&!/[\u0000-\u001f\u007f]/.test(username)?username:""):accountNumberOut,
      name: c?.name || s.fullName || "-",
      phone: c?.phone || "-",
      ip: s.address || s.ip || s.ipAddress || "-",
      uptime: uptimeStr,
      uptimeMs,
      bytesIn: normalizeByteCounter(s.bytesIn, s.rx, s["bytes-in"]),
      bytesOut: normalizeByteCounter(s.bytesOut, s.tx, s["bytes-out"]),
      planName: c?.plan?.name || s.plan || "-",
      rollingUsage: source === "PPPoE" ? s.rollingUsage || null : null,
      source: s.source || "PPPoE",
      isDisabled,
    };
  };

  const ppp = (Array.isArray(pppoeSessions) ? pppoeSessions : []).map((s) => ({
    ...mapSession(s, "PPPoE"),
    source: "PPPoE",
  }));
  const hs = showHotspot
    ? (Array.isArray(hotspotSessions) ? hotspotSessions : []).map((s) => ({
        ...mapSession(s, "Hotspot"),
        source: "Hotspot",
      }))
    : [];
  const st = showStatic
    ? (Array.isArray(staticSessions) ? staticSessions : []).map((s) => ({
        ...mapSession(s, "Static"),
        source: "Static",
      }))
    : [];
  return [...ppp, ...hs, ...st];
}

export function buildPaymentMetaByCustomerId(payments = []) {
  const map = new Map();
  for (const p of payments) {
    if (!p?.customer) continue;
    const cid = typeof p.customer === "string" ? p.customer : p.customer._id;
    if (!cid) continue;
    const meta = map.get(cid) || { expiryDate: null, lastPaymentAt: null };
    if (p.expiryDate) {
      const nextExpiryTs = new Date(p.expiryDate).getTime();
      const currentExpiryTs = meta.expiryDate ? new Date(meta.expiryDate).getTime() : null;
      if (
        Number.isFinite(nextExpiryTs) &&
        (!Number.isFinite(currentExpiryTs) || nextExpiryTs > currentExpiryTs)
      ) {
        meta.expiryDate = p.expiryDate;
      }
    }
    const paidAt = p.validatedAt || p.createdAt;
    if (paidAt) {
      const nextPaidTs = new Date(paidAt).getTime();
      const currentPaidTs = meta.lastPaymentAt ? new Date(meta.lastPaymentAt).getTime() : null;
      if (
        Number.isFinite(nextPaidTs) &&
        (!Number.isFinite(currentPaidTs) || nextPaidTs > currentPaidTs)
      ) {
        meta.lastPaymentAt = paidAt;
      }
    }
    map.set(cid, meta);
  }
  return map;
}

export function computeDueSoon(customers = [], paymentMetaByCustomerId = new Map(), now = Date.now()) {
  const out = [];
  const horizon = now + DUE_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  for (const c of customers) {
    const cid = c._id;
    const meta = paymentMetaByCustomerId.get(cid);
    const expiry = meta?.expiryDate;
    if (!expiry) continue;
    const t = new Date(expiry).getTime();
    if (t >= now && t <= horizon) {
      out.push({
        accountNumber: c.accountNumber,
        name: c.name,
        phone: c.phone,
        expiryDate: expiry,
        daysLeft: daysUntil(expiry, now),
        connectionType: c.connectionType || "",
        createdAt: deriveCreatedAt(c),
        lastPaymentAt: meta?.lastPaymentAt || null,
      });
    }
  }
  return out.sort((a, b) => a.daysLeft - b.daysLeft);
}

export function computeExpired(customers = [], paymentMetaByCustomerId = new Map(), now = Date.now()) {
  const out = [];
  for (const c of customers) {
    const cid = c._id;
    const meta = paymentMetaByCustomerId.get(cid);
    const expiry = meta?.expiryDate;
    if (!expiry) continue;
    if (new Date(expiry).getTime() < now) {
      out.push({
        accountNumber: c.accountNumber,
        name: c.name,
        phone: c.phone,
        expiryDate: expiry,
        daysAgo: daysSince(expiry, now),
        connectionType: c.connectionType || "",
        createdAt: deriveCreatedAt(c),
        lastPaymentAt: meta?.lastPaymentAt || null,
      });
    }
  }
  return out.sort((a, b) => b.daysAgo - a.daysAgo);
}

export function computeDashboardCounters({ enrichedOnline = [], dueSoon = [], expired = [], customers = [] }) {
  const onlineCount = enrichedOnline.length;
  const dueCount = dueSoon.length;
  const expiredCount = expired.length;
  const totalCustomers = Array.isArray(customers) ? customers.length : 0;
  const staticInactiveCount = Array.isArray(customers)
    ? customers.reduce((acc, c) => {
        if ((c?.connectionType || "").toLowerCase() !== "static") return acc;
        const status = String(c?.status || "").toLowerCase();
        return status && status !== "active" ? acc + 1 : acc;
      }, 0)
    : 0;
  return { onlineCount, dueCount, expiredCount, totalCustomers, staticInactiveCount };
}

export function buildPaymentsChartData(payments = [], today = new Date()) {
  const days = 14;
  const labels = [];
  const map = new Map();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    labels.push(key);
    map.set(key, 0);
  }
  for (const p of payments) {
    const key = safeDate(p.createdAt) ? new Date(p.createdAt).toISOString().slice(0, 10) : null;
    if (key && map.has(key)) map.set(key, (map.get(key) || 0) + Number(p.amount || 0));
  }
  return {
    labels,
    datasets: [
      {
        label: "Payments (KES) - last 14 days",
        data: labels.map((k) => map.get(k) || 0),
        borderColor: "#175cd3",
        backgroundColor: "rgba(23,92,211,0.14)",
        tension: 0.3,
        pointRadius: 2,
      },
    ],
  };
}

export const PAYMENTS_CHART_OPTIONS = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: { display: false },
    tooltip: { mode: "index", intersect: false },
  },
  scales: {
    x: { ticks: { maxTicksLimit: 7 } },
    y: {
      ticks: { callback: (v) => `KES ${Number(v).toLocaleString()}` },
      grid: { color: "rgba(0,0,0,0.05)" },
    },
  },
};
