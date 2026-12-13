import React from "react";
import { Field } from "../ui/Field";
import { SectionCard, SummaryCard } from "../service-ops/ServiceOpsPrimitives";
import { StatusBadge } from "./StatusBadge";

export function CampaignComposerCard({
  campaignForm,
  campaignPreview,
  campaignBusy,
  campaignMessage,
  templateOptions,
  onUpdateField,
  onUpdateAudience,
  onPreview,
  onSend,
}) {
  return (
    <SectionCard
      title="Campaign Composer"
      subtitle="Preview the audience and suppression decisions before sending a bulk customer notice."
      actions={
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn" onClick={onPreview} disabled={campaignBusy === "preview"}>
            {campaignBusy === "preview" ? "Previewing..." : "Preview"}
          </button>
          <button
            className="btn"
            style={{ background: "#c2410c" }}
            onClick={onSend}
            disabled={campaignBusy === "send" || !campaignPreview?.counts?.sendable}
          >
            {campaignBusy === "send" ? "Sending..." : "Send Campaign"}
          </button>
        </div>
      }
    >
      {campaignMessage ? (
        <div style={{ color: "#166534", fontWeight: 800, marginBottom: 12 }}>{campaignMessage}</div>
      ) : null}
      <div style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 12 }}>
          <Field label="Campaign name">
            <input
              value={campaignForm.name}
              onChange={(event) => onUpdateField("name", event.target.value)}
              placeholder="Campaign name"
              style={{ padding: "11px 12px", border: "1px solid #cbd5e1", borderRadius: 12 }}
            />
          </Field>
          <Field label="broadcast">
            <select
              value={campaignForm.templateType}
              onChange={(event) => onUpdateField("templateType", event.target.value)}
              style={{ padding: "11px 12px", border: "1px solid #cbd5e1", borderRadius: 12 }}
            >
              <option value="broadcast">broadcast</option>
              <option value="payment-link">payment-link</option>
              {templateOptions
                .filter((type) => !["broadcast", "payment-link"].includes(type))
                .map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Service alert">
            <select
              value={campaignForm.category}
              onChange={(event) => onUpdateField("category", event.target.value)}
              style={{ padding: "11px 12px", border: "1px solid #cbd5e1", borderRadius: 12 }}
            >
              <option value="service">Service alert</option>
              <option value="billing">Billing</option>
              <option value="payment-link">Payment link</option>
              <option value="marketing">Marketing</option>
            </select>
          </Field>
          <label style={{ display: "flex", gap: 8, alignItems: "center", color: "#334155", fontWeight: 800 }}>
            <input
              type="checkbox"
              checked={campaignForm.includePaylink}
              onChange={(event) => onUpdateField("includePaylink", event.target.checked)}
            />
            Generate paylinks
          </label>
        </div>

        <textarea
          value={campaignForm.body}
          onChange={(event) => onUpdateField("body", event.target.value)}
          rows={3}
          placeholder="Message body. Supports {{name}}, {{account_number}}, {{plan_name}}, {{payment_link}}, and {{message}}."
          style={{ padding: "11px 12px", border: "1px solid #cbd5e1", borderRadius: 12 }}
        />
        <Field label="Optional {{message}} variable">
          <input
            value={campaignForm.message}
            onChange={(event) => onUpdateField("message", event.target.value)}
            placeholder="Optional {{message}} variable"
            style={{ padding: "11px 12px", border: "1px solid #cbd5e1", borderRadius: 12 }}
          />
        </Field>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(160px,1fr))", gap: 12 }}>
          <Field label="Any status">
            <select
              value={campaignForm.audience.status}
              onChange={(event) => onUpdateAudience("status", event.target.value)}
              style={{ padding: "11px 12px", border: "1px solid #cbd5e1", borderRadius: 12 }}
            >
              <option value="">Any status</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="suspended">Suspended</option>
            </select>
          </Field>
          <Field label="Any connection">
            <select
              value={campaignForm.audience.connectionType}
              onChange={(event) => onUpdateAudience("connectionType", event.target.value)}
              style={{ padding: "11px 12px", border: "1px solid #cbd5e1", borderRadius: 12 }}
            >
              <option value="">Any connection</option>
              <option value="pppoe">PPPoE</option>
              <option value="static">Static</option>
            </select>
          </Field>
          <Field label="Audience search">
            <input
              value={campaignForm.audience.query}
              onChange={(event) => onUpdateAudience("query", event.target.value)}
              placeholder="Audience search"
              style={{ padding: "11px 12px", border: "1px solid #cbd5e1", borderRadius: 12 }}
            />
          </Field>
          <select
            value={campaignForm.audience.limit}
            onChange={(event) => onUpdateAudience("limit", Number(event.target.value))}
            style={{ padding: "11px 12px", border: "1px solid #cbd5e1", borderRadius: 12 }}
          >
            {[50, 100, 200, 500].map((value) => (
              <option key={value} value={value}>
                {value} max recipients
              </option>
            ))}
          </select>
        </div>
      </div>

      {campaignPreview ? (
        <div style={{ marginTop: 16, display: "grid", gap: 12 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10 }}>
            <SummaryCard title="Matched" value={campaignPreview.counts?.total || 0} />
            <SummaryCard title="Sendable" value={campaignPreview.counts?.sendable || 0} accent="#166534" />
            <SummaryCard title="Suppressed" value={campaignPreview.counts?.skipped || 0} accent="#92400e" />
            <SummaryCard title="Missing Phone" value={campaignPreview.counts?.missingPhone || 0} accent="#b91c1c" />
          </div>
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Recipient</th>
                  <th>Allowed</th>
                  <th>Reason</th>
                  <th>Preview</th>
                </tr>
              </thead>
              <tbody>
                {(campaignPreview.sample || []).map((row) => (
                  <tr key={row.customerId}>
                    <td>
                      <strong>{row.name || "-"}</strong>
                      <div style={{ color: "#64748b", fontSize: 13 }}>{row.accountNumber || row.phone || "-"}</div>
                    </td>
                    <td>
                      <StatusBadge value={row.allowed ? "sent" : "skipped"} />
                    </td>
                    <td>{row.reason || "-"}</td>
                    <td style={{ maxWidth: 420 }}>{row.messagePreview || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </SectionCard>
  );
}
