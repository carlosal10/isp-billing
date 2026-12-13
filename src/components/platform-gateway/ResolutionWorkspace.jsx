import React from "react";
import { Field } from "../ui/Field";
import { SectionCard } from "./SectionCard";
import {
  ageLabel,
  formatDateTime,
  formatJsonBlock,
  formatTokenLabel,
  queueOwnerLabel,
  statusTone,
} from "./platformGatewayUtils";

export function ResolutionWorkspace({
  selectedEventId,
  selectedEvent,
  detailLoading,
  historyLoading,
  actionHistory,
  claimedByMe,
  blockedByAnotherOperator,
  busyAction,
  tenantQuery,
  onChangeTenantQuery,
  tenantLoading,
  tenantResults,
  selectedTenant,
  onSelectTenant,
  actionNote,
  onChangeActionNote,
  resolutionType,
  resolutionQuery,
  onChangeResolutionQuery,
  resolutionLoading,
  resolutionResults,
  selectedResolution,
  onSelectResolution,
  onClaim,
  onRelease,
  onAdopt,
  onRetry,
  onResolve,
}) {
  return (
    <SectionCard
      title="Resolution Workspace"
      subtitle="Inspect the raw receipt, coordinate ownership, and complete recovery safely."
    >
      {!selectedEventId ? (
        <div style={{ color: "#64748b" }}>Select an orphan event from the queue to begin.</div>
      ) : detailLoading ? (
        <div style={{ color: "#64748b" }}>Loading event detail...</div>
      ) : !selectedEvent ? (
        <div style={{ color: "#64748b" }}>
          This event is no longer available in the orphan queue.
        </div>
      ) : (
        <div style={{ display: "grid", gap: 18 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            <div>
              <div style={{ fontSize: 22, fontWeight: 800 }}>
                {formatTokenLabel(selectedEvent.provider)} {formatTokenLabel(selectedEvent.kind)}
              </div>
              <div style={{ marginTop: 6, color: "#64748b" }}>
                Received {formatDateTime(selectedEvent.createdAt || selectedEvent.firstSeenAt)} ·{" "}
                {ageLabel(selectedEvent)}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <span
                style={{
                  ...statusTone(selectedEvent.eventStatus),
                  padding: "6px 12px",
                  borderRadius: 999,
                  fontSize: 13,
                  fontWeight: 700,
                }}
              >
                {formatTokenLabel(selectedEvent.eventStatus)}
              </span>
              <span
                style={{
                  padding: "6px 12px",
                  borderRadius: 999,
                  fontSize: 13,
                  fontWeight: 700,
                  background: claimedByMe ? "#dbeafe" : "#f1f5f9",
                  color: claimedByMe ? "#1d4ed8" : "#334155",
                }}
              >
                {queueOwnerLabel(selectedEvent)}
              </span>
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
              gap: 12,
            }}
          >
            <div style={{ padding: 12, borderRadius: 12, background: "#f8fafc" }}>
              <div style={{ color: "#64748b", fontSize: 12 }}>External ID</div>
              <div style={{ marginTop: 4, fontWeight: 700 }}>
                {selectedEvent.externalId || selectedEvent.transactionId || "-"}
              </div>
            </div>
            <div style={{ padding: 12, borderRadius: 12, background: "#f8fafc" }}>
              <div style={{ color: "#64748b", fontSize: 12 }}>Account Number</div>
              <div style={{ marginTop: 4, fontWeight: 700 }}>
                {selectedEvent.accountNumber || "-"}
              </div>
            </div>
            <div style={{ padding: 12, borderRadius: 12, background: "#f8fafc" }}>
              <div style={{ color: "#64748b", fontSize: 12 }}>Phone</div>
              <div style={{ marginTop: 4, fontWeight: 700 }}>
                {selectedEvent.phoneNumber || "-"}
              </div>
            </div>
            <div style={{ padding: 12, borderRadius: 12, background: "#f8fafc" }}>
              <div style={{ color: "#64748b", fontSize: 12 }}>Amount</div>
              <div style={{ marginTop: 4, fontWeight: 700 }}>
                {selectedEvent.amount != null ? `KES ${selectedEvent.amount}` : "-"}
              </div>
            </div>
          </div>

          {selectedEvent.processingError ? (
            <div
              style={{
                padding: "12px 14px",
                borderRadius: 12,
                background: "#fff7ed",
                color: "#9a3412",
                border: "1px solid #fed7aa",
              }}
            >
              {selectedEvent.processingError}
            </div>
          ) : null}

          {blockedByAnotherOperator ? (
            <div
              style={{
                padding: "12px 14px",
                borderRadius: 12,
                background: "#eff6ff",
                color: "#1d4ed8",
                border: "1px solid #bfdbfe",
              }}
            >
              This orphan is currently claimed by {queueOwnerLabel(selectedEvent)}. Claim ownership will need to be released before you can adopt, retry, or resolve it.
            </div>
          ) : null}

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={onClaim}
              disabled={busyAction !== "" || claimedByMe || blockedByAnotherOperator}
              style={{
                border: "1px solid #cbd5e1",
                background: "#fff",
                borderRadius: 12,
                padding: "10px 14px",
                cursor:
                  !busyAction && !claimedByMe && !blockedByAnotherOperator
                    ? "pointer"
                    : "not-allowed",
                fontWeight: 700,
              }}
            >
              {busyAction === "claim" ? "Claiming..." : "Claim Queue Ownership"}
            </button>
            <button
              type="button"
              onClick={onRelease}
              disabled={busyAction !== "" || !claimedByMe}
              style={{
                border: "1px solid #cbd5e1",
                background: "#fff",
                borderRadius: 12,
                padding: "10px 14px",
                cursor: !busyAction && claimedByMe ? "pointer" : "not-allowed",
                fontWeight: 700,
              }}
            >
              {busyAction === "release" ? "Releasing..." : "Release Claim"}
            </button>
          </div>

          <div style={{ display: "grid", gap: 10 }}>
            <label style={{ fontWeight: 700 }}>Target Tenant</label>
            <Field label="Search by tenant name or subdomain">
              <input
                value={tenantQuery}
                onChange={(e) => onChangeTenantQuery(e.target.value)}
                placeholder="Search by tenant name or subdomain"
                style={{
                  padding: 11,
                  borderRadius: 10,
                  border: "1px solid #cbd5e1",
                }}
              />
            </Field>
            {tenantLoading ? (
              <div style={{ color: "#64748b", fontSize: 14 }}>Searching tenants...</div>
            ) : null}
            {tenantResults.length ? (
              <div style={{ display: "grid", gap: 8 }}>
                {tenantResults.map((tenant) => (
                  <button
                    key={tenant._id}
                    type="button"
                    onClick={() => onSelectTenant(tenant)}
                    style={{
                      textAlign: "left",
                      padding: 12,
                      borderRadius: 12,
                      border:
                        selectedTenant?._id === tenant._id
                          ? "1px solid #2563eb"
                          : "1px solid #e2e8f0",
                      background: selectedTenant?._id === tenant._id ? "#eff6ff" : "#fff",
                      cursor: "pointer",
                    }}
                  >
                    <div style={{ fontWeight: 700 }}>{tenant.name}</div>
                    <div style={{ color: "#64748b", marginTop: 4, fontSize: 13 }}>
                      {tenant.subdomain || "No subdomain"}
                    </div>
                  </button>
                ))}
              </div>
            ) : null}

            {selectedTenant ? (
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: 12,
                  background: "#eff6ff",
                  color: "#1d4ed8",
                  fontWeight: 700,
                }}
              >
                Selected tenant: {selectedTenant.name}
              </div>
            ) : null}
          </div>

          <div style={{ display: "grid", gap: 10 }}>
            <label style={{ fontWeight: 700 }}>Operator Note</label>
            <Field label="Optional context for the audit trail">
              <textarea
                value={actionNote}
                onChange={(e) => onChangeActionNote(e.target.value)}
                placeholder="Optional context for the audit trail"
                rows={3}
                style={{
                  padding: 12,
                  borderRadius: 10,
                  border: "1px solid #cbd5e1",
                  resize: "vertical",
                }}
              />
            </Field>
          </div>

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={onAdopt}
              disabled={!selectedTenant?._id || busyAction !== "" || blockedByAnotherOperator}
              style={{
                border: "1px solid #cbd5e1",
                background: "#fff",
                borderRadius: 12,
                padding: "10px 14px",
                cursor:
                  selectedTenant?._id && !busyAction && !blockedByAnotherOperator
                    ? "pointer"
                    : "not-allowed",
                fontWeight: 700,
              }}
            >
              {busyAction === "adopt" ? "Adopting..." : "Adopt To Tenant"}
            </button>
            <button
              type="button"
              onClick={onRetry}
              disabled={!selectedTenant?._id || busyAction !== "" || blockedByAnotherOperator}
              style={{
                border: "none",
                background: "#0f172a",
                color: "#fff",
                borderRadius: 12,
                padding: "10px 14px",
                cursor:
                  selectedTenant?._id && !busyAction && !blockedByAnotherOperator
                    ? "pointer"
                    : "not-allowed",
                fontWeight: 700,
              }}
            >
              {busyAction === "retry" ? "Retrying..." : "Adopt And Retry"}
            </button>
          </div>

          {resolutionType ? (
            <div style={{ display: "grid", gap: 12 }}>
              <div style={{ fontWeight: 800 }}>
                Manual Resolution Target
                <span style={{ color: "#64748b", fontWeight: 500 }}>
                  {" "}
                  · {resolutionType === "payment" ? "payment record" : "customer record"}
                </span>
              </div>
              <input
                value={resolutionQuery}
                onChange={(e) => onChangeResolutionQuery(e.target.value)}
                placeholder={
                  resolutionType === "payment"
                    ? "Search by account, transaction, phone, or customer"
                    : "Search by account, name, phone, or email"
                }
                disabled={!selectedTenant?._id || blockedByAnotherOperator}
                style={{
                  padding: 11,
                  borderRadius: 10,
                  border: "1px solid #cbd5e1",
                }}
              />

              {resolutionLoading ? (
                <div style={{ color: "#64748b", fontSize: 14 }}>
                  Searching resolution candidates...
                </div>
              ) : null}

              {resolutionResults.length ? (
                <div style={{ display: "grid", gap: 8 }}>
                  {resolutionResults.map((item) => (
                    <button
                      key={item._id}
                      type="button"
                      onClick={() => onSelectResolution(item)}
                      style={{
                        textAlign: "left",
                        padding: 12,
                        borderRadius: 12,
                        border:
                          selectedResolution?._id === item._id
                            ? "1px solid #2563eb"
                            : "1px solid #e2e8f0",
                        background:
                          selectedResolution?._id === item._id ? "#eff6ff" : "#fff",
                        cursor: "pointer",
                      }}
                    >
                      <div style={{ fontWeight: 700 }}>
                        {resolutionType === "payment"
                          ? item.accountNumber || item.transactionId || item._id
                          : item.name || item.accountNumber || item._id}
                      </div>
                      <div style={{ marginTop: 4, color: "#64748b", fontSize: 13 }}>
                        {resolutionType === "payment"
                          ? [item.customerName, item.planName, item.status, item.transactionId]
                              .filter(Boolean)
                              .join(" · ")
                          : [item.accountNumber, item.phone, item.email]
                              .filter(Boolean)
                              .join(" · ")}
                      </div>
                    </button>
                  ))}
                </div>
              ) : selectedTenant?._id && resolutionQuery.trim() ? (
                <div style={{ color: "#64748b", fontSize: 14 }}>
                  No matching {resolutionType === "payment" ? "payments" : "customers"} found in the selected tenant.
                </div>
              ) : null}

              <button
                type="button"
                onClick={onResolve}
                disabled={
                  !selectedTenant?._id ||
                  !selectedResolution?._id ||
                  busyAction !== "" ||
                  blockedByAnotherOperator
                }
                style={{
                  border: "none",
                  background: "#2563eb",
                  color: "#fff",
                  borderRadius: 12,
                  padding: "11px 14px",
                  cursor:
                    selectedTenant?._id &&
                    selectedResolution?._id &&
                    !busyAction &&
                    !blockedByAnotherOperator
                      ? "pointer"
                      : "not-allowed",
                  fontWeight: 700,
                }}
              >
                {busyAction === "resolve"
                  ? "Resolving..."
                  : `Resolve To ${resolutionType === "payment" ? "Payment" : "Customer"}`}
              </button>
            </div>
          ) : null}

          <div style={{ display: "grid", gap: 14 }}>
            <div>
              <div style={{ fontWeight: 800, marginBottom: 8 }}>Queue Action History</div>
              {historyLoading ? (
                <div style={{ color: "#64748b", fontSize: 14 }}>Loading action history...</div>
              ) : actionHistory.length ? (
                <div style={{ display: "grid", gap: 8 }}>
                  {actionHistory.map((entry) => (
                    <div
                      key={entry._id}
                      style={{
                        padding: 12,
                        borderRadius: 12,
                        background: "#f8fafc",
                        border: "1px solid #e2e8f0",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          gap: 12,
                          flexWrap: "wrap",
                        }}
                      >
                        <div style={{ fontWeight: 700 }}>{formatTokenLabel(entry.action)}</div>
                        <div style={{ color: "#64748b", fontSize: 13 }}>
                          {formatDateTime(entry.createdAt)}
                        </div>
                      </div>
                      <div style={{ marginTop: 6, color: "#475569", fontSize: 13 }}>
                        {entry.actorDisplay || entry.actor || "Unknown operator"}
                      </div>
                      {entry.note ? (
                        <div style={{ marginTop: 6, color: "#334155", fontSize: 13 }}>
                          {entry.note}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ color: "#64748b", fontSize: 14 }}>No queue actions recorded yet.</div>
              )}
            </div>

            <div>
              <div style={{ fontWeight: 800, marginBottom: 8 }}>Payload</div>
              <pre
                style={{
                  margin: 0,
                  padding: 14,
                  borderRadius: 12,
                  background: "#0f172a",
                  color: "#e2e8f0",
                  overflowX: "auto",
                  fontSize: 12,
                  lineHeight: 1.5,
                }}
              >
                {formatJsonBlock(selectedEvent.payload)}
              </pre>
            </div>
            <div>
              <div style={{ fontWeight: 800, marginBottom: 8 }}>Headers</div>
              <pre
                style={{
                  margin: 0,
                  padding: 14,
                  borderRadius: 12,
                  background: "#f8fafc",
                  color: "#0f172a",
                  overflowX: "auto",
                  fontSize: 12,
                  lineHeight: 1.5,
                  border: "1px solid #e2e8f0",
                }}
              >
                {formatJsonBlock(selectedEvent.headers)}
              </pre>
            </div>
          </div>
        </div>
      )}
    </SectionCard>
  );
}
