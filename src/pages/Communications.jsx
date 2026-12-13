import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Field } from "../components/ui/Field";
import { api } from "../lib/apiClient";
import { useAuth } from "../context/AuthContext";
import { SectionCard, SummaryCard } from "../components/service-ops/ServiceOpsPrimitives";
import { CampaignComposerCard } from "../components/communications/CampaignComposerCard";
import { DeliveryAndCampaignsSection } from "../components/communications/DeliveryAndCampaignsSection";
import {
  EMPTY_CAMPAIGN_FORM,
  buildCampaignPayload,
  collectTemplateOptions,
  formatDateTime,
  formatToken,
} from "../components/communications/communicationsUtils";

export default function Communications() {
  const { role, status } = useAuth();
  const canView = role === "owner" || role === "admin";
  const [settings, setSettings] = useState({});
  const [summary, setSummary] = useState(null);
  const [deliveries, setDeliveries] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [campaigns, setCampaigns] = useState([]);
  const [filters, setFilters] = useState({ status: "", templateType: "", limit: 100 });
  const [campaignForm, setCampaignForm] = useState(EMPTY_CAMPAIGN_FORM);
  const [campaignPreview, setCampaignPreview] = useState(null);
  const [campaignBusy, setCampaignBusy] = useState("");
  const [campaignMessage, setCampaignMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);

  const templateOptions = useMemo(
    () => collectTemplateOptions(templates, deliveries),
    [deliveries, templates]
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [settingsRes, summaryRes, deliveriesRes, templatesRes] = await Promise.all([
        api.get("/sms/settings").catch(() => ({ data: {} })),
        api.get("/sms/summary", { params: { days: 30 } }),
        api.get("/sms/deliveries", {
          params: {
            limit: filters.limit,
            status: filters.status || undefined,
            templateType: filters.templateType || undefined,
          },
        }),
        api.get("/sms/templates").catch(() => ({ data: [] })),
      ]);
      const campaignsRes = await api
        .get("/sms/campaigns", { params: { limit: 25 } })
        .catch(() => ({ data: [] }));
      setSettings(settingsRes.data || {});
      setSummary(summaryRes.data || {});
      setDeliveries(Array.isArray(deliveriesRes.data) ? deliveriesRes.data : []);
      setTemplates(Array.isArray(templatesRes.data) ? templatesRes.data : []);
      setCampaigns(Array.isArray(campaignsRes.data) ? campaignsRes.data : []);
      setLastUpdatedAt(new Date().toISOString());
    } catch (err) {
      setError(err?.message || "Failed to load communications data");
    } finally {
      setLoading(false);
    }
  }, [filters.limit, filters.status, filters.templateType]);

  useEffect(() => {
    if (status !== "auth" || !canView) return undefined;
    let active = true;
    load().catch((err) => {
      if (active) setError(err?.message || "Failed to load communications data");
    });
    return () => {
      active = false;
    };
  }, [canView, load, status]);

  const updateFilter = (key, value) => {
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const updateCampaignField = (key, value) => {
    setCampaignForm((current) => ({ ...current, [key]: value }));
    setCampaignPreview(null);
    setCampaignMessage("");
  };

  const updateAudienceField = (key, value) => {
    setCampaignForm((current) => ({
      ...current,
      audience: { ...current.audience, [key]: value },
    }));
    setCampaignPreview(null);
    setCampaignMessage("");
  };

  const previewCampaign = async () => {
    setCampaignBusy("preview");
    setCampaignMessage("");
    setError("");
    try {
      const { data } = await api.post("/sms/campaigns/preview", buildCampaignPayload(campaignForm));
      setCampaignPreview(data);
      setCampaignMessage(
        `Preview ready: ${data?.counts?.sendable || 0} sendable of ${data?.counts?.total || 0}.`
      );
    } catch (err) {
      setCampaignMessage("");
      setError(err?.message || "Failed to preview campaign");
    } finally {
      setCampaignBusy("");
    }
  };

  const sendCampaign = async () => {
    const sendable = Number(campaignPreview?.counts?.sendable || 0);
    if (!sendable) {
      setCampaignMessage("Preview the campaign and confirm at least one recipient is sendable.");
      return;
    }
    const confirmed = window.confirm(
      `Send this campaign to ${sendable} recipient(s)? Suppressed customers will be logged as skipped.`
    );
    if (!confirmed) return;

    setCampaignBusy("send");
    setCampaignMessage("");
    setError("");
    try {
      const { data } = await api.post("/sms/campaigns", buildCampaignPayload(campaignForm));
      const campaign = data?.campaign || data;
      setCampaignMessage(
        `Campaign sent: ${campaign?.counts?.sent || 0} sent, ${campaign?.counts?.skipped || 0} skipped, ${campaign?.counts?.failed || 0} failed.`
      );
      setCampaignPreview(null);
      setCampaignForm(EMPTY_CAMPAIGN_FORM);
      await load();
    } catch (err) {
      setError(err?.message || "Failed to send campaign");
    } finally {
      setCampaignBusy("");
    }
  };

  if (status === "unknown") return <div style={{ padding: 20 }}>Checking session...</div>;
  if (status !== "auth") return <div style={{ padding: 20 }}>Please log in to view communications.</div>;
  if (!canView) {
    return <div style={{ padding: 20 }}>Communications governance is limited to tenant owners and admins.</div>;
  }

  return (
    <div
      style={{
        minHeight: "100%",
        padding: 20,
        display: "grid",
        gap: 20,
        background:
          "radial-gradient(circle at top left, #fff7ed 0, transparent 30%), linear-gradient(180deg, #f8fafc 0%, #f1f5f9 46%, #eefbf6 100%)",
      }}
    >
      <header>
        <div style={{ color: "#c2410c", fontWeight: 900, letterSpacing: "0.08em", textTransform: "uppercase" }}>
          Communications
        </div>
        <h1 style={{ margin: "6px 0 4px", color: "#0f172a", fontSize: 34 }}>Notification Center</h1>
        <p style={{ margin: 0, color: "#475569", maxWidth: 840 }}>
          Monitor outbound SMS delivery, template coverage, and provider health for billing reminders, paylinks, and customer notices.
        </p>
      </header>

      {error ? <div style={{ color: "#b91c1c", fontWeight: 800 }}>{error}</div> : null}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))", gap: 14 }}>
        <SummaryCard
          title="SMS Status"
          value={settings.enabled ? "Enabled" : "Disabled"}
          hint={`Primary provider: ${formatToken(settings.primaryProvider || "not configured")}`}
          accent={settings.enabled ? "#166534" : "#b91c1c"}
        />
        <SummaryCard
          title="30-Day Sends"
          value={summary?.total ?? "-"}
          hint={`${summary?.sent || 0} sent, ${summary?.delivered || 0} delivered`}
          accent="#1d4ed8"
        />
        <SummaryCard
          title="Failures"
          value={summary?.failed ?? "-"}
          hint={`${summary?.skipped || 0} skipped or suppressed`}
          accent={(summary?.failed || 0) > 0 ? "#b91c1c" : "#166534"}
        />
        <SummaryCard
          title="Templates"
          value={templates.length}
          hint={`${templates.filter((template) => template.active !== false).length} active`}
          accent="#c2410c"
        />
      </div>

      <SectionCard
        title="Controls"
        subtitle={lastUpdatedAt ? `Last updated ${formatDateTime(lastUpdatedAt)}` : "Filter delivery history"}
        actions={
          <button className="btn" onClick={load} disabled={loading}>
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        }
      >
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 12 }}>
          <Field label="All statuses">
            <select
              value={filters.status}
              onChange={(event) => updateFilter("status", event.target.value)}
              style={{ padding: "11px 12px", border: "1px solid #cbd5e1", borderRadius: 12 }}
            >
              <option value="">All statuses</option>
              <option value="queued">Queued</option>
              <option value="sent">Sent</option>
              <option value="delivered">Delivered</option>
              <option value="failed">Failed</option>
              <option value="skipped">Skipped</option>
            </select>
          </Field>
          <Field label="All templates">
            <select
              value={filters.templateType}
              onChange={(event) => updateFilter("templateType", event.target.value)}
              style={{ padding: "11px 12px", border: "1px solid #cbd5e1", borderRadius: 12 }}
            >
              <option value="">All templates</option>
              {templateOptions.map((templateType) => (
                <option key={templateType} value={templateType}>
                  {templateType}
                </option>
              ))}
            </select>
          </Field>
          <select
            value={filters.limit}
            onChange={(event) => updateFilter("limit", Number(event.target.value))}
            style={{ padding: "11px 12px", border: "1px solid #cbd5e1", borderRadius: 12 }}
          >
            {[50, 100, 250, 500].map((value) => (
              <option key={value} value={value}>
                {value} rows
              </option>
            ))}
          </select>
        </div>
      </SectionCard>

      <CampaignComposerCard
        campaignForm={campaignForm}
        campaignPreview={campaignPreview}
        campaignBusy={campaignBusy}
        campaignMessage={campaignMessage}
        templateOptions={templateOptions}
        onUpdateField={updateCampaignField}
        onUpdateAudience={updateAudienceField}
        onPreview={previewCampaign}
        onSend={sendCampaign}
      />

      <DeliveryAndCampaignsSection
        summary={summary}
        deliveries={deliveries}
        campaigns={campaigns}
        loading={loading}
      />
    </div>
  );
}
