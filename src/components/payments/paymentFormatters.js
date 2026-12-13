export const DEFAULT_GATEWAY_FILTERS = {
  provider: "",
  kind: "",
  eventStatus: "",
  paymentId: "",
  limit: "50",
};

export const RETRYABLE_GATEWAY_STATUSES = new Set(["unmatched", "failed", "rejected"]);

export function getGatewayResolutionTargetType(event) {
  const provider = String(event?.provider || "").toLowerCase();
  const kind = String(event?.kind || "").toLowerCase();
  if ((provider === "mpesa" && kind === "stk-callback") || (provider === "stripe" && kind === "webhook")) {
    return "payment";
  }
  if (provider === "mpesa" && kind === "c2b-confirmation") {
    return "customer";
  }
  return null;
}

export function formatTokenLabel(value) {
  return String(value || "")
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function getGatewayStatusTone(status) {
  switch (String(status || "").toLowerCase()) {
    case "processed":
      return "success";
    case "unmatched":
      return "warning";
    case "failed":
    case "rejected":
      return "danger";
    case "processing":
    case "received":
      return "info";
    default:
      return "neutral";
  }
}

export function formatJsonBlock(value) {
  try {
    return JSON.stringify(value ?? {}, null, 2);
  } catch {
    return String(value ?? "");
  }
}

export function getErrMsg(err, fallback = "Request failed") {
  return (
    err?.response?.data?.error ||
    err?.response?.data?.message ||
    err?.message ||
    fallback
  );
}

export function formatDateTime(value) {
  if (!value) return "";
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatDateOnly(value) {
  if (!value) return "";
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return "";
  return d.toLocaleDateString();
}

export function formatCurrency(value, currency = "KES") {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "-";
  return `${amount.toFixed(2)} ${currency || "KES"}`;
}

export function summarizeGatewayStatuses(gatewayEvents = []) {
  const summary = {};
  gatewayEvents.forEach((event) => {
    const key = String(event?.eventStatus || "unknown").toLowerCase();
    summary[key] = (summary[key] || 0) + 1;
  });
  return summary;
}

export const PAYMENT_EXPORT_HEADERS = [
  "Payment ID",
  "Account #",
  "Customer",
  "Plan",
  "Amount (KES)",
  "Method",
  "Status",
  "Validated At",
  "Created At",
  "Expiry Date",
];

export function buildPaymentExportRows(payments = []) {
  return payments.map((p) => ({
    "Payment ID": p._id || "",
    "Account #": p.accountNumber || p.customer?.accountNumber || "",
    Customer: p.customerName || p.customer?.name || "",
    Plan: p.plan?.name || "",
    "Amount (KES)": Number.isFinite(Number(p.amount)) ? Number(p.amount).toFixed(2) : p.amount || "",
    Method: p.method || "",
    Status: p.status || "",
    "Validated At": formatDateTime(p.validatedAt),
    "Created At": formatDateTime(p.createdAt),
    "Expiry Date": formatDateTime(p.expiryDate),
  }));
}
