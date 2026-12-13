import React from "react";
import { Field } from "../ui/Field";
import { SectionCard } from "./SectionCard";
import {
  ageLabel,
  formatTokenLabel,
  queueOwnerLabel,
  statusTone,
} from "./platformGatewayUtils";

export function OrphanQueuePanel({
  filters,
  onChangeFilters,
  onApply,
  loading,
  events,
  selectedEventId,
  currentActorId,
  onSelectEvent,
}) {
  return (
    <SectionCard
      title="Orphan Queue"
      subtitle="Claim, filter, and triage tenantless gateway receipts."
      actions={
        <button
          type="button"
          onClick={() => onApply(filters)}
          style={{
            border: "1px solid #cbd5e1",
            background: "#fff",
            borderRadius: 12,
            padding: "10px 14px",
            cursor: "pointer",
            fontWeight: 700,
          }}
        >
          Refresh
        </button>
      }
    >
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
          gap: 10,
          marginBottom: 10,
        }}
      >
        <Field label="All providers">
          <select
            value={filters.provider}
            onChange={(e) =>
              onChangeFilters((current) => ({ ...current, provider: e.target.value }))
            }
            style={{ padding: 10, borderRadius: 10, border: "1px solid #cbd5e1" }}
          >
            <option value="">All providers</option>
            <option value="stripe">Stripe</option>
            <option value="mpesa">M-Pesa</option>
          </select>
        </Field>
        <Field label="All kinds">
          <select
            value={filters.kind}
            onChange={(e) =>
              onChangeFilters((current) => ({ ...current, kind: e.target.value }))
            }
            style={{ padding: 10, borderRadius: 10, border: "1px solid #cbd5e1" }}
          >
            <option value="">All kinds</option>
            <option value="webhook">Webhook</option>
            <option value="c2b-confirmation">C2B confirmation</option>
            <option value="stk-callback">STK callback</option>
          </select>
        </Field>
        <Field label="All statuses">
          <select
            value={filters.eventStatus}
            onChange={(e) =>
              onChangeFilters((current) => ({
                ...current,
                eventStatus: e.target.value,
              }))
            }
            style={{ padding: 10, borderRadius: 10, border: "1px solid #cbd5e1" }}
          >
            <option value="">All statuses</option>
            <option value="rejected">Rejected</option>
            <option value="failed">Failed</option>
            <option value="unmatched">Unmatched</option>
          </select>
        </Field>
        <Field label="All claims">
          <select
            value={filters.claimState}
            onChange={(e) =>
              onChangeFilters((current) => ({
                ...current,
                claimState: e.target.value,
              }))
            }
            style={{ padding: 10, borderRadius: 10, border: "1px solid #cbd5e1" }}
          >
            <option value="all">All claims</option>
            <option value="unclaimed">Unclaimed</option>
            <option value="claimed">Claimed</option>
            <option value="mine">Mine</option>
          </select>
        </Field>
        <Field label="Oldest first">
          <select
            value={filters.sort}
            onChange={(e) =>
              onChangeFilters((current) => ({ ...current, sort: e.target.value }))
            }
            style={{ padding: 10, borderRadius: 10, border: "1px solid #cbd5e1" }}
          >
            <option value="oldest">Oldest first</option>
            <option value="newest">Newest first</option>
          </select>
        </Field>
        <button
          type="button"
          onClick={() => onApply(filters)}
          style={{
            border: "none",
            background: "#0f172a",
            color: "#fff",
            borderRadius: 10,
            padding: "10px 14px",
            cursor: "pointer",
            fontWeight: 700,
          }}
        >
          Apply
        </button>
      </div>

      {loading ? (
        <div style={{ padding: "12px 0", color: "#64748b" }}>Loading orphan queue...</div>
      ) : events.length === 0 ? (
        <div style={{ padding: "12px 0", color: "#64748b" }}>
          No orphan gateway events match the current filters.
        </div>
      ) : (
        <div style={{ display: "grid", gap: 10 }}>
          {events.map((event) => {
            const isSelected = selectedEventId === event._id;
            const tone = statusTone(event.eventStatus);
            const isMine = event.queueOwner && event.queueOwner === currentActorId;
            return (
              <button
                key={event._id}
                type="button"
                onClick={() => onSelectEvent(event._id)}
                style={{
                  textAlign: "left",
                  border: isSelected ? "1px solid #2563eb" : "1px solid #e2e8f0",
                  borderRadius: 14,
                  padding: 14,
                  background: isSelected ? "#eff6ff" : "#fff",
                  cursor: "pointer",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 12,
                    alignItems: "center",
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ fontWeight: 700 }}>
                    {formatTokenLabel(event.provider)} · {formatTokenLabel(event.kind)}
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <span
                      style={{
                        ...tone,
                        padding: "4px 10px",
                        borderRadius: 999,
                        fontSize: 12,
                        fontWeight: 700,
                      }}
                    >
                      {formatTokenLabel(event.eventStatus)}
                    </span>
                    <span
                      style={{
                        padding: "4px 10px",
                        borderRadius: 999,
                        fontSize: 12,
                        fontWeight: 700,
                        background: isMine ? "#dbeafe" : "#f1f5f9",
                        color: isMine ? "#1d4ed8" : "#475569",
                      }}
                    >
                      {queueOwnerLabel(event)}
                    </span>
                  </div>
                </div>
                <div style={{ marginTop: 8, color: "#475569", fontSize: 14 }}>
                  {event.accountNumber ||
                    event.phoneNumber ||
                    event.externalRef ||
                    "No account hint"}
                </div>
                <div
                  style={{
                    marginTop: 8,
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 12,
                    color: "#64748b",
                    fontSize: 12,
                    flexWrap: "wrap",
                  }}
                >
                  <span>{event.externalId || event.transactionId || "-"}</span>
                  <span>{ageLabel(event)}</span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </SectionCard>
  );
}
