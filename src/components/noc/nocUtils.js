export const EMPTY_INCIDENT_FORM = {
  title: "",
  summary: "",
  kind: "outage",
  severity: "medium",
  status: "open",
  site: "",
  routerName: "",
  detectedAt: "",
  startedAt: "",
  plannedStart: "",
  plannedEnd: "",
  customerQuery: "",
  affectedCustomers: [],
  affectedAssetIds: [],
  assetIdToAdd: "",
  update: "",
  tags: "",
  notificationState: "not_started",
};

export function formatDateTime(value) {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : "-";
}

export function toDateTimeLocal(value) {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60 * 1000).toISOString().slice(0, 16);
}

export function formatToken(value) {
  return String(value || "")
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function statusBadge(value) {
  const status = String(value || "").toLowerCase();
  if (["critical"].includes(status)) return { background: "#fee2e2", color: "#991b1b" };
  if (["resolved", "closed"].includes(status)) return { background: "#dcfce7", color: "#166534" };
  if (["scheduled", "maintenance"].includes(status)) return { background: "#fef3c7", color: "#92400e" };
  if (["monitoring", "investigating", "open", "high"].includes(status)) {
    return { background: "#dbeafe", color: "#1d4ed8" };
  }
  return { background: "#e2e8f0", color: "#475569" };
}

export function incidentToFormValues(incident) {
  return {
    title: incident.title || "",
    summary: incident.summary || "",
    kind: incident.kind || "outage",
    severity: incident.severity || "medium",
    status: incident.status || "open",
    site: incident.site || "",
    routerName: incident.routerName || "",
    detectedAt: toDateTimeLocal(incident.detectedAt),
    startedAt: toDateTimeLocal(incident.startedAt),
    plannedStart: toDateTimeLocal(incident.plannedStart),
    plannedEnd: toDateTimeLocal(incident.plannedEnd),
    customerQuery: "",
    affectedCustomers: Array.isArray(incident.affectedCustomers) ? incident.affectedCustomers : [],
    affectedAssetIds: Array.isArray(incident.affectedAssets)
      ? incident.affectedAssets.map((asset) => asset._id)
      : [],
    assetIdToAdd: "",
    update: "",
    tags: Array.isArray(incident.tags) ? incident.tags.join(", ") : "",
    notificationState: incident.notificationState || "not_started",
  };
}

export function incidentPayloadFromForm(form) {
  return {
    title: form.title,
    summary: form.summary || undefined,
    kind: form.kind,
    severity: form.severity,
    status: form.status,
    site: form.site || undefined,
    routerName: form.routerName || undefined,
    detectedAt: form.detectedAt || undefined,
    startedAt: form.startedAt || undefined,
    plannedStart: form.plannedStart || undefined,
    plannedEnd: form.plannedEnd || undefined,
    affectedCustomerIds: form.affectedCustomers.map((customer) => customer._id),
    affectedAssetIds: form.affectedAssetIds,
    update: form.update || undefined,
    tags: form.tags
      ? form.tags
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
      : [],
    notificationState: form.notificationState,
  };
}
