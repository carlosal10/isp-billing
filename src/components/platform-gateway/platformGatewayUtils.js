export const DEFAULT_FILTERS = {
  provider: "",
  kind: "",
  eventStatus: "",
  claimState: "all",
  sort: "oldest",
  limit: "50",
};

export const EMPTY_SUMMARY = {
  total: 0,
  claimed: 0,
  unclaimed: 0,
  stale24h: 0,
  stale72h: 0,
  byStatus: {},
  byProvider: {},
};

export function formatDateTime(value) {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : "-";
}

export function formatTokenLabel(value) {
  return String(value || "")
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function formatJsonBlock(value) {
  try {
    return JSON.stringify(value ?? {}, null, 2);
  } catch {
    return String(value ?? "");
  }
}

export function statusTone(status) {
  switch (String(status || "").toLowerCase()) {
    case "processed":
      return { color: "#166534", background: "#dcfce7" };
    case "unmatched":
      return { color: "#92400e", background: "#fef3c7" };
    case "failed":
    case "rejected":
      return { color: "#991b1b", background: "#fee2e2" };
    case "processing":
    case "received":
      return { color: "#1d4ed8", background: "#dbeafe" };
    default:
      return { color: "#475569", background: "#e2e8f0" };
  }
}

export function getResolutionTargetType(event) {
  const provider = String(event?.provider || "").toLowerCase();
  const kind = String(event?.kind || "").toLowerCase();
  if (
    (provider === "mpesa" && kind === "stk-callback") ||
    (provider === "stripe" && kind === "webhook")
  ) {
    return "payment";
  }
  if (provider === "mpesa" && kind === "c2b-confirmation") {
    return "customer";
  }
  return null;
}

export function ageLabel(event) {
  const hours = Number(event?.queueAgeHours);
  if (!Number.isFinite(hours)) return "-";
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m old`;
  if (hours < 24) return `${hours.toFixed(hours < 10 ? 1 : 0)}h old`;
  const days = hours / 24;
  return `${days.toFixed(days < 10 ? 1 : 0)}d old`;
}

export function queueOwnerLabel(event) {
  return event?.queueOwnerDisplay || event?.queueOwner || "Unclaimed";
}
