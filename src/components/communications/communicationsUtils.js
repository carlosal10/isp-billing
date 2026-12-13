export const EMPTY_CAMPAIGN_FORM = {
  name: "",
  templateType: "broadcast",
  category: "service",
  language: "en",
  body: "Hi {{name}}, {{message}}",
  message: "",
  includePaylink: false,
  audience: {
    status: "active",
    connectionType: "",
    query: "",
    limit: 200,
  },
};

export function formatDateTime(value) {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : "-";
}

export function formatToken(value) {
  return String(value || "unknown")
    .split(/[-_:]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function statusTone(value) {
  const status = String(value || "").toLowerCase();
  if (["sent", "delivered"].includes(status)) return { background: "#dcfce7", color: "#166534" };
  if (status === "failed") return { background: "#fee2e2", color: "#991b1b" };
  if (status === "skipped") return { background: "#fef3c7", color: "#92400e" };
  return { background: "#dbeafe", color: "#1d4ed8" };
}

export function buildCampaignPayload(campaignForm) {
  return {
    ...campaignForm,
    audience: {
      ...campaignForm.audience,
      limit: Number(campaignForm.audience.limit || 200),
    },
  };
}

export function collectTemplateOptions(templates = [], deliveries = []) {
  const values = new Set();
  templates.forEach((template) => {
    if (template.type) values.add(template.type);
  });
  deliveries.forEach((delivery) => {
    if (delivery.templateType) values.add(delivery.templateType);
  });
  return Array.from(values).sort();
}
