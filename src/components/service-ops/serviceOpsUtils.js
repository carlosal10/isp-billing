export const EMPTY_ASSET_FORM = {
  assetTag: "",
  name: "",
  kind: "cpe",
  status: "in_stock",
  vendor: "",
  model: "",
  serialNumber: "",
  macAddress: "",
  site: "",
  location: "",
  notes: "",
};

export const EMPTY_ASSIGNMENT_FORM = {
  assetId: "",
  customerQuery: "",
  customerId: "",
  customerLabel: "",
  installedAt: "",
  notes: "",
};

export const EMPTY_POOL_FORM = {
  name: "",
  cidr: "",
  kind: "static",
  gateway: "",
  dnsServers: "",
  vlanId: "",
  site: "",
  status: "active",
  notes: "",
};

export const EMPTY_IP_FORM = {
  poolId: "",
  purpose: "customer-wan",
  ipAddress: "",
  customerQuery: "",
  customerId: "",
  customerLabel: "",
  assetId: "",
  note: "",
};

export function formatDateTime(value) {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : "-";
}

export function formatToken(value) {
  return String(value || "")
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function poolDescriptor(pool) {
  if (!pool) return "-";
  if (pool.allocationStrategy === "list") {
    const count = Array.isArray(pool.addressList) ? pool.addressList.length : 0;
    return `${count} listed IP${count === 1 ? "" : "s"}`;
  }
  return pool.cidr || "-";
}

export function statusBadge(value) {
  const status = String(value || "").toLowerCase();
  if (["active", "assigned", "allocated"].includes(status)) {
    return { background: "#dcfce7", color: "#166534" };
  }
  if (["reserved", "maintenance"].includes(status)) {
    return { background: "#fef3c7", color: "#92400e" };
  }
  if (["disabled", "faulty", "retired", "released"].includes(status)) {
    return { background: "#fee2e2", color: "#991b1b" };
  }
  return { background: "#e2e8f0", color: "#475569" };
}

export function parseDnsServers(value) {
  return value
    ? String(value)
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)
    : [];
}
