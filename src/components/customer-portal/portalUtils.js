export const EMPTY_TICKET_FORM = {
  title: "",
  category: "",
  priority: "medium",
  assetId: "",
  description: "",
  note: "",
};

export const EMPTY_PAYMENT_FORM = {
  invoiceId: "",
  phone: "",
};

export const EMPTY_PIN_FORM = {
  currentPin: "",
  newPin: "",
};

export function formatDateTime(value) {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : "-";
}

export function formatMoney(value, currency = "KES") {
  const amount = Number(value || 0);
  return new Intl.NumberFormat("en-KE", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function formatToken(value) {
  return String(value || "")
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function badge(value) {
  const normalized = String(value || "").toLowerCase();
  if (["paid", "resolved", "closed", "success", "active"].includes(normalized)) {
    return { background: "#dcfce7", color: "#166534" };
  }
  if (["overdue", "critical", "chargeback", "failed"].includes(normalized)) {
    return { background: "#fee2e2", color: "#991b1b" };
  }
  if (["issued", "pending", "open", "investigating", "high"].includes(normalized)) {
    return { background: "#dbeafe", color: "#1d4ed8" };
  }
  if (["scheduled", "monitoring", "partially_paid", "medium"].includes(normalized)) {
    return { background: "#fef3c7", color: "#92400e" };
  }
  return { background: "#e2e8f0", color: "#475569" };
}
