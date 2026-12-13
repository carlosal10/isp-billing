import React from "react";
import { SectionCard } from "./SectionCard";
import { formatTokenLabel, statusTone } from "./platformGatewayUtils";

export function QueueSummaryCards({ summary }) {
  const providerSummary = Object.entries(summary?.byProvider || {});
  const statusSummary = Object.entries(summary?.byStatus || {});

  return (
    <>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
          gap: 12,
        }}
      >
        <SectionCard title="Queue Size">
          <div style={{ fontSize: 30, fontWeight: 700 }}>{summary?.total || 0}</div>
        </SectionCard>
        <SectionCard title="Claimed">
          <div style={{ fontSize: 30, fontWeight: 700, color: "#0f766e" }}>
            {summary?.claimed || 0}
          </div>
        </SectionCard>
        <SectionCard title="Over 24h">
          <div style={{ fontSize: 30, fontWeight: 700, color: "#b45309" }}>
            {summary?.stale24h || 0}
          </div>
        </SectionCard>
        <SectionCard title="Over 72h">
          <div style={{ fontSize: 30, fontWeight: 700, color: "#991b1b" }}>
            {summary?.stale72h || 0}
          </div>
        </SectionCard>
      </div>

      {providerSummary.length || statusSummary.length ? (
        <SectionCard
          title="Queue Signals"
          subtitle="Filter-aware counts to help triage by provider, status, and age."
        >
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
              gap: 16,
            }}
          >
            <div>
              <div style={{ fontWeight: 700, marginBottom: 10 }}>By Provider</div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {providerSummary.length ? (
                  providerSummary.map(([key, count]) => (
                    <span
                      key={key}
                      style={{
                        padding: "6px 10px",
                        borderRadius: 999,
                        background: "#eef2ff",
                        color: "#3730a3",
                        fontWeight: 700,
                        fontSize: 13,
                      }}
                    >
                      {formatTokenLabel(key)}: {count}
                    </span>
                  ))
                ) : (
                  <span style={{ color: "#64748b" }}>No provider data.</span>
                )}
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 700, marginBottom: 10 }}>By Status</div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {statusSummary.length ? (
                  statusSummary.map(([key, count]) => {
                    const tone = statusTone(key);
                    return (
                      <span
                        key={key}
                        style={{
                          ...tone,
                          padding: "6px 10px",
                          borderRadius: 999,
                          fontWeight: 700,
                          fontSize: 13,
                        }}
                      >
                        {formatTokenLabel(key)}: {count}
                      </span>
                    );
                  })
                ) : (
                  <span style={{ color: "#64748b" }}>No status data.</span>
                )}
              </div>
            </div>
          </div>
        </SectionCard>
      ) : null}
    </>
  );
}
