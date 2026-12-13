export const EMPTY_TICKET_FORM = {
  title: "",
  description: "",
  priority: "medium",
  status: "open",
  channel: "internal",
  category: "",
  customerQuery: "",
  customerId: "",
  assetId: "",
  assigneeName: "",
  assigneeEmail: "",
  tags: "",
  note: "",
};

export const EMPTY_WORK_ORDER_FORM = {
  summary: "",
  type: "repair",
  priority: "medium",
  status: "open",
  customerQuery: "",
  customerId: "",
  assetId: "",
  ticketId: "",
  technicianName: "",
  technicianPhone: "",
  site: "",
  scheduledFor: "",
  resolutionNotes: "",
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
  if (["resolved", "completed", "closed"].includes(status)) {
    return { background: "#dcfce7", color: "#166534" };
  }
  if (["scheduled", "waiting"].includes(status)) {
    return { background: "#fef3c7", color: "#92400e" };
  }
  if (["cancelled"].includes(status)) {
    return { background: "#fee2e2", color: "#991b1b" };
  }
  if (["in_progress", "dispatched", "urgent", "high"].includes(status)) {
    return { background: "#dbeafe", color: "#1d4ed8" };
  }
  return { background: "#e2e8f0", color: "#475569" };
}

export function ticketPayloadFromForm(form, isUpdate) {
  const payload = {
    title: form.title,
    description: form.description || undefined,
    priority: form.priority,
    status: form.status,
    channel: form.channel,
    category: form.category || undefined,
    customerId: form.customerId || null,
    assetId: form.assetId || null,
    assigneeName: form.assigneeName || undefined,
    assigneeEmail: form.assigneeEmail || undefined,
    tags: form.tags
      ? form.tags
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
      : [],
  };

  if (form.note.trim()) {
    if (isUpdate) {
      payload.note = form.note.trim();
    } else {
      payload.notes = [{ body: form.note.trim() }];
    }
  }

  return payload;
}

export function workOrderPayloadFromForm(form) {
  return {
    summary: form.summary,
    type: form.type,
    priority: form.priority,
    status: form.status,
    customerId: form.customerId || null,
    assetId: form.assetId || null,
    ticketId: form.ticketId || null,
    technicianName: form.technicianName || undefined,
    technicianPhone: form.technicianPhone || undefined,
    site: form.site || undefined,
    scheduledFor: form.scheduledFor || null,
    resolutionNotes: form.resolutionNotes || undefined,
  };
}

export function ticketToFormValues(ticket) {
  return {
    title: ticket.title || "",
    description: ticket.description || "",
    priority: ticket.priority || "medium",
    status: ticket.status || "open",
    channel: ticket.channel || "internal",
    category: ticket.category || "",
    customerQuery: ticket.customer
      ? `${ticket.customer.name || "Customer"} (${ticket.customer.accountNumber || "N/A"})`
      : "",
    customerId: ticket.customer?._id || "",
    assetId: ticket.asset?._id || "",
    assigneeName: ticket.assigneeName || "",
    assigneeEmail: ticket.assigneeEmail || "",
    tags: Array.isArray(ticket.tags) ? ticket.tags.join(", ") : "",
    note: "",
  };
}

export function workOrderToFormValues(order) {
  return {
    summary: order.summary || "",
    type: order.type || "repair",
    priority: order.priority || "medium",
    status: order.status || "open",
    customerQuery: order.customer
      ? `${order.customer.name || "Customer"} (${order.customer.accountNumber || "N/A"})`
      : "",
    customerId: order.customer?._id || "",
    assetId: order.asset?._id || "",
    ticketId: order.ticket?._id || "",
    technicianName: order.technicianName || "",
    technicianPhone: order.technicianPhone || "",
    site: order.site || "",
    scheduledFor: toDateTimeLocal(order.scheduledFor),
    resolutionNotes: order.resolutionNotes || "",
  };
}
