import React from "react";
import { SectionCard } from "../service-ops/ServiceOpsPrimitives";
import { StatusBadge } from "./StatusBadge";
import { formatDateTime, formatToken } from "./communicationsUtils";

export function DeliveryAndCampaignsSection({ summary, deliveries, campaigns, loading }) {
  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(300px,1fr))", gap: 16 }}>
        <SectionCard title="Provider Mix" subtitle="Volume by provider and channel over the last 30 days">
          <div style={{ display: "grid", gap: 10 }}>
            {(summary?.byProvider || []).map((row) => (
              <div
                key={`${row.provider}:${row.channel}`}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 12,
                  padding: "11px 12px",
                  borderRadius: 12,
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                }}
              >
                <span style={{ fontWeight: 800 }}>
                  {formatToken(row.provider)} / {formatToken(row.channel)}
                </span>
                <span style={{ color: "#475569" }}>{row.count}</span>
              </div>
            ))}
            {!summary?.byProvider?.length ? (
              <div style={{ color: "#64748b" }}>No provider traffic recorded yet.</div>
            ) : null}
          </div>
        </SectionCard>

        <SectionCard
          title="Recent Failures"
          subtitle="Fast triage for misconfigured credentials, provider outages, or invalid contacts"
        >
          <div style={{ display: "grid", gap: 10 }}>
            {(summary?.recentFailures || []).map((failure) => (
              <div
                key={failure.id}
                style={{
                  padding: 12,
                  borderRadius: 12,
                  background: "#fef2f2",
                  border: "1px solid #fecaca",
                }}
              >
                <strong>{failure.customer?.name || failure.to || "Unknown recipient"}</strong>
                <div style={{ color: "#991b1b", marginTop: 4 }}>{failure.errorMessage || "Delivery failed"}</div>
                <div style={{ color: "#64748b", fontSize: 13, marginTop: 4 }}>
                  {formatDateTime(failure.createdAt)}
                </div>
              </div>
            ))}
            {!summary?.recentFailures?.length ? (
              <div style={{ color: "#64748b" }}>No recent failures in the selected window.</div>
            ) : null}
          </div>
        </SectionCard>
      </div>

      <SectionCard title="Delivery Ledger" subtitle={`${deliveries.length} recent outbound SMS delivery record(s)`}>
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Created</th>
                <th>Status</th>
                <th>Recipient</th>
                <th>Template</th>
                <th>Provider</th>
                <th>Message Preview</th>
                <th>Error</th>
              </tr>
            </thead>
            <tbody>
              {deliveries.map((delivery) => (
                <tr key={delivery.id}>
                  <td>{formatDateTime(delivery.createdAt)}</td>
                  <td>
                    <StatusBadge value={delivery.status} />
                  </td>
                  <td>
                    <strong>{delivery.customer?.name || delivery.normalizedTo || "-"}</strong>
                    <div style={{ color: "#64748b", fontSize: 13 }}>
                      {delivery.customer?.accountNumber || delivery.to || "-"}
                    </div>
                  </td>
                  <td>{delivery.templateType || "-"}</td>
                  <td>{formatToken(delivery.provider || "unknown")}</td>
                  <td style={{ maxWidth: 340 }}>{delivery.bodyPreview || "-"}</td>
                  <td style={{ color: delivery.errorMessage ? "#991b1b" : "#64748b" }}>
                    {delivery.errorMessage || "-"}
                  </td>
                </tr>
              ))}
              {!deliveries.length ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center", padding: 24 }}>
                    {loading ? "Loading deliveries..." : "No delivery records match the current filters."}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </SectionCard>

      <SectionCard title="Recent Campaigns" subtitle={`${campaigns.length} campaign audit record(s)`}>
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Created</th>
                <th>Name</th>
                <th>Status</th>
                <th>Audience</th>
                <th>Counts</th>
                <th>Preview</th>
              </tr>
            </thead>
            <tbody>
              {campaigns.map((campaign) => (
                <tr key={campaign.id}>
                  <td>{formatDateTime(campaign.createdAt)}</td>
                  <td>
                    <strong>{campaign.name || "-"}</strong>
                    <div style={{ color: "#64748b", fontSize: 13 }}>
                      {campaign.templateType || "-"} / {campaign.category || "-"}
                    </div>
                  </td>
                  <td>
                    <StatusBadge value={campaign.status} />
                  </td>
                  <td>
                    {campaign.audience?.status || "any"} status
                    <div style={{ color: "#64748b", fontSize: 13 }}>
                      {campaign.audience?.connectionType || "any"} connection
                    </div>
                  </td>
                  <td>
                    {campaign.counts?.sent || 0} sent
                    <div style={{ color: "#64748b", fontSize: 13 }}>
                      {campaign.counts?.skipped || 0} skipped / {campaign.counts?.failed || 0} failed
                    </div>
                  </td>
                  <td style={{ maxWidth: 340 }}>{campaign.bodyPreview || "-"}</td>
                </tr>
              ))}
              {!campaigns.length ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: "center", padding: 24 }}>
                    No campaigns have been sent yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </SectionCard>
    </>
  );
}
