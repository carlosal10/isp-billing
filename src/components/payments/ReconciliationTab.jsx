import React, { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/apiClient";
import { AuditMetaItem } from "./AuditMetaItem";
import {
  DEFAULT_GATEWAY_FILTERS,
  RETRYABLE_GATEWAY_STATUSES,
  formatDateTime,
  formatJsonBlock,
  formatTokenLabel,
  getErrMsg,
  getGatewayResolutionTargetType,
  getGatewayStatusTone,
  summarizeGatewayStatuses,
} from "./paymentFormatters";

export function ReconciliationTab({ canOperateGatewayEvents }) {
  const [gatewayEvents, setGatewayEvents] = useState([]);
  const [gatewayLoading, setGatewayLoading] = useState(false);
  const [gatewayError, setGatewayError] = useState("");
  const [gatewayFilters, setGatewayFilters] = useState(DEFAULT_GATEWAY_FILTERS);
  const [selectedGatewayEventId, setSelectedGatewayEventId] = useState(null);
  const [selectedGatewayEvent, setSelectedGatewayEvent] = useState(null);
  const [gatewayDetailLoading, setGatewayDetailLoading] = useState(false);
  const [gatewayDetailError, setGatewayDetailError] = useState("");
  const [gatewayActionMessage, setGatewayActionMessage] = useState(null);
  const [retryingGatewayEventId, setRetryingGatewayEventId] = useState(null);
  const [gatewayResolutionQuery, setGatewayResolutionQuery] = useState("");
  const [gatewayResolutionResults, setGatewayResolutionResults] = useState([]);
  const [gatewayResolutionLoading, setGatewayResolutionLoading] = useState(false);
  const [gatewayResolutionError, setGatewayResolutionError] = useState("");
  const [gatewayResolutionNote, setGatewayResolutionNote] = useState("");
  const [resolvingGatewayEventId, setResolvingGatewayEventId] = useState(null);

  const fetchGatewayEvents = async (filters = gatewayFilters) => {
    setGatewayLoading(true);
    setGatewayError("");
    try {
      const params = {
        limit: filters.limit || DEFAULT_GATEWAY_FILTERS.limit,
      };
      if (filters.provider) params.provider = filters.provider;
      if (filters.kind) params.kind = filters.kind;
      if (filters.eventStatus) params.eventStatus = filters.eventStatus;
      if (filters.paymentId.trim()) params.paymentId = filters.paymentId.trim();

      const { data } = await api.get("/payments/events", { params });
      const events = Array.isArray(data) ? data : [];
      setGatewayEvents(events);
      setSelectedGatewayEventId((current) =>
        current && events.some((event) => event._id === current) ? current : null
      );
      if (selectedGatewayEventId && !events.some((event) => event._id === selectedGatewayEventId)) {
        setSelectedGatewayEvent(null);
        setGatewayDetailError("");
      }
    } catch (err) {
      console.error("Failed to load payment gateway events:", err);
      setGatewayError(getErrMsg(err, "Failed to load payment gateway events"));
      setGatewayEvents([]);
      setSelectedGatewayEventId(null);
      setSelectedGatewayEvent(null);
      setGatewayDetailError("");
    } finally {
      setGatewayLoading(false);
    }
  };

  useEffect(() => {
    fetchGatewayEvents(gatewayFilters);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!gatewayActionMessage) return undefined;
    const timer = setTimeout(() => setGatewayActionMessage(null), 3000);
    return () => clearTimeout(timer);
  }, [gatewayActionMessage]);

  const gatewayResolutionType = useMemo(
    () => getGatewayResolutionTargetType(selectedGatewayEvent),
    [selectedGatewayEvent]
  );

  useEffect(() => {
    if (!selectedGatewayEvent) {
      setGatewayResolutionQuery("");
      setGatewayResolutionResults([]);
      setGatewayResolutionError("");
      setGatewayResolutionNote("");
      return;
    }
    const seedQuery = selectedGatewayEvent.accountNumber || selectedGatewayEvent.phoneNumber || "";
    setGatewayResolutionQuery(seedQuery);
    setGatewayResolutionResults([]);
    setGatewayResolutionError("");
    setGatewayResolutionNote("");
  }, [selectedGatewayEvent, gatewayResolutionType]);

  useEffect(() => {
    if (!selectedGatewayEvent || !gatewayResolutionType || !canOperateGatewayEvents) return undefined;
    const query = gatewayResolutionQuery.trim();
    if (!query) {
      setGatewayResolutionResults([]);
      setGatewayResolutionError("");
      return undefined;
    }

    const timer = setTimeout(async () => {
      setGatewayResolutionLoading(true);
      setGatewayResolutionError("");
      try {
        const endpoint = gatewayResolutionType === "payment" ? "/payments/search" : "/customers/search";
        const { data } = await api.get(endpoint, { params: { query } });
        let results = Array.isArray(data) ? data : [];
        if (gatewayResolutionType === "payment") {
          const expectedMethod =
            String(selectedGatewayEvent.provider || "").toLowerCase() === "stripe"
              ? "stripe"
              : "mpesa";
          results = results.filter(
            (payment) =>
              String(payment.method || "").toLowerCase() === expectedMethod &&
              (payment.status === "Pending" || payment.status === "Failed")
          );
        }
        setGatewayResolutionResults(results);
      } catch (err) {
        console.error("Gateway resolution search failed:", err);
        setGatewayResolutionResults([]);
        setGatewayResolutionError(getErrMsg(err, "Search failed"));
      } finally {
        setGatewayResolutionLoading(false);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [selectedGatewayEvent, gatewayResolutionType, gatewayResolutionQuery, canOperateGatewayEvents]);

  const openGatewayEvent = async (eventId) => {
    setSelectedGatewayEventId(eventId);
    setGatewayDetailLoading(true);
    setGatewayDetailError("");
    try {
      const { data } = await api.get(`/payments/events/${eventId}`);
      setSelectedGatewayEvent(data || null);
    } catch (err) {
      console.error("Failed to load payment gateway event detail:", err);
      setSelectedGatewayEvent(null);
      setGatewayDetailError(getErrMsg(err, "Failed to load gateway event detail"));
    } finally {
      setGatewayDetailLoading(false);
    }
  };

  const applyGatewayFilters = async (e) => {
    e.preventDefault();
    await fetchGatewayEvents(gatewayFilters);
  };

  const resetGatewayFilters = async () => {
    setGatewayFilters(DEFAULT_GATEWAY_FILTERS);
    await fetchGatewayEvents(DEFAULT_GATEWAY_FILTERS);
  };

  const retryGatewayEvent = async (eventId) => {
    if (!eventId || !canOperateGatewayEvents) return;
    setRetryingGatewayEventId(eventId);
    setGatewayActionMessage(null);
    setGatewayDetailError("");
    try {
      const { data } = await api.post(`/payments/events/${eventId}/retry`, {
        note: "Manual retry from payments reconciliation",
      });
      setGatewayActionMessage({
        type: "success",
        message: "Gateway event retried successfully.",
      });
      if (data?.event) {
        setSelectedGatewayEvent(data.event);
        setSelectedGatewayEventId(data.event._id || eventId);
      }
      await fetchGatewayEvents(gatewayFilters);
    } catch (err) {
      setGatewayActionMessage({
        type: "error",
        message: getErrMsg(err, "Gateway event retry failed"),
      });
    } finally {
      setRetryingGatewayEventId(null);
    }
  };

  const resolveGatewayEvent = async (target) => {
    if (!selectedGatewayEvent || !canResolveGatewayEvent || !target?._id) return;
    setResolvingGatewayEventId(target._id);
    setGatewayActionMessage(null);
    setGatewayDetailError("");
    try {
      const payload = {
        note: gatewayResolutionNote.trim() || undefined,
      };
      if (gatewayResolutionType === "payment") {
        payload.paymentId = target._id;
      } else if (gatewayResolutionType === "customer") {
        payload.customerId = target._id;
      }

      const { data } = await api.post(`/payments/events/${selectedGatewayEvent._id}/resolve`, payload);
      setGatewayActionMessage({
        type: "success",
        message: "Gateway event resolved successfully.",
      });
      if (data?.event) {
        setSelectedGatewayEvent(data.event);
        setSelectedGatewayEventId(data.event._id || selectedGatewayEvent._id);
      }
      setGatewayResolutionResults([]);
      await fetchGatewayEvents(gatewayFilters);
    } catch (err) {
      setGatewayActionMessage({
        type: "error",
        message: getErrMsg(err, "Gateway event resolution failed"),
      });
    } finally {
      setResolvingGatewayEventId(null);
    }
  };

  const gatewayStatusSummary = useMemo(
    () => summarizeGatewayStatuses(gatewayEvents),
    [gatewayEvents]
  );

  const canRetryGatewayEvent =
    canOperateGatewayEvents &&
    selectedGatewayEvent &&
    RETRYABLE_GATEWAY_STATUSES.has(String(selectedGatewayEvent.eventStatus || "").toLowerCase());

  const canResolveGatewayEvent =
    canOperateGatewayEvents &&
    selectedGatewayEvent &&
    gatewayResolutionType &&
    RETRYABLE_GATEWAY_STATUSES.has(String(selectedGatewayEvent.eventStatus || "").toLowerCase());

  const gatewayResolutionPlaceholder =
    gatewayResolutionType === "payment"
      ? "Search pending or failed payments by customer or account number"
      : "Search customers by account number, name, phone, or email";

  return (
    <>
      <div className="payments-header">
        <div>
          <h2>Payment Reconciliation</h2>
          <p className="section-subtitle">
            Review webhook and callback receipts, then inspect unmatched or failed events before manual follow-up.
          </p>
        </div>
        <button
          type="button"
          className="secondary"
          onClick={() => fetchGatewayEvents(gatewayFilters)}
          disabled={gatewayLoading}
        >
          {gatewayLoading ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      <form className="gateway-filters" onSubmit={applyGatewayFilters}>
        <label className="field">
          <span>Provider</span>
          <select
            value={gatewayFilters.provider}
            onChange={(e) => setGatewayFilters((current) => ({ ...current, provider: e.target.value }))}
          >
            <option value="">All providers</option>
            <option value="mpesa">M-Pesa</option>
            <option value="stripe">Stripe</option>
          </select>
        </label>

        <label className="field">
          <span>Kind</span>
          <select
            value={gatewayFilters.kind}
            onChange={(e) => setGatewayFilters((current) => ({ ...current, kind: e.target.value }))}
          >
            <option value="">All kinds</option>
            <option value="stk-callback">STK Callback</option>
            <option value="c2b-confirmation">C2B Confirmation</option>
            <option value="webhook">Webhook</option>
          </select>
        </label>

        <label className="field">
          <span>Status</span>
          <select
            value={gatewayFilters.eventStatus}
            onChange={(e) => setGatewayFilters((current) => ({ ...current, eventStatus: e.target.value }))}
          >
            <option value="">All statuses</option>
            <option value="processed">Processed</option>
            <option value="processing">Processing</option>
            <option value="received">Received</option>
            <option value="unmatched">Unmatched</option>
            <option value="failed">Failed</option>
            <option value="rejected">Rejected</option>
          </select>
        </label>

        <label className="field">
          <span>Payment ID</span>
          <input
            type="text"
            placeholder="Exact payment id"
            value={gatewayFilters.paymentId}
            onChange={(e) => setGatewayFilters((current) => ({ ...current, paymentId: e.target.value }))}
          />
        </label>

        <label className="field">
          <span>Rows</span>
          <select
            value={gatewayFilters.limit}
            onChange={(e) => setGatewayFilters((current) => ({ ...current, limit: e.target.value }))}
          >
            <option value="25">25</option>
            <option value="50">50</option>
            <option value="100">100</option>
            <option value="200">200</option>
          </select>
        </label>

        <div className="gateway-filter-actions">
          <button type="submit" className="primary" disabled={gatewayLoading}>
            {gatewayLoading ? "Loading..." : "Apply Filters"}
          </button>
          <button type="button" className="secondary" onClick={resetGatewayFilters} disabled={gatewayLoading}>
            Reset
          </button>
        </div>
      </form>

      <div className="gateway-summary-row">
        <span className="gateway-summary-copy">
          Showing {gatewayEvents.length} event{gatewayEvents.length === 1 ? "" : "s"} in the current filter window.
        </span>
        <div className="gateway-summary-pills">
          {Object.entries(gatewayStatusSummary).map(([status, count]) => (
            <span key={status} className={`status-pill status-${getGatewayStatusTone(status)}`}>
              {count} {formatTokenLabel(status)}
            </span>
          ))}
        </div>
      </div>

      {gatewayError && (
        <div className="payments-toast error" role="alert">
          {gatewayError}
        </div>
      )}

      {!!gatewayActionMessage && (
        <div className={`payments-toast ${gatewayActionMessage.type}`} role="status" aria-live="polite">
          {gatewayActionMessage.message}
        </div>
      )}

      <div className="table-wrapper" tabIndex={0} role="region" aria-label="Billing records">
        <table className="data-table gateway-table">
          <thead>
            <tr>
              <th>Received</th>
              <th>Provider</th>
              <th>Kind</th>
              <th>Status</th>
              <th>Amount</th>
              <th>Account / Phone</th>
              <th>Payment</th>
              <th>Correlation</th>
              <th>Attempts</th>
              <th style={{ textAlign: "right" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {gatewayEvents.map((event) => {
              const correlation =
                event.transactionId || event.externalId || event.externalRef || event.accountNumber || "-";
              return (
                <tr key={event._id} className={selectedGatewayEventId === event._id ? "is-selected" : ""}>
                  <td>{formatDateTime(event.createdAt) || "-"}</td>
                  <td>{formatTokenLabel(event.provider)}</td>
                  <td>{formatTokenLabel(event.kind)}</td>
                  <td>
                    <span className={`status-pill status-${getGatewayStatusTone(event.eventStatus)}`}>
                      {formatTokenLabel(event.eventStatus)}
                    </span>
                  </td>
                  <td>
                    {event.amount ?? "-"}
                    {event.amount ? ` ${event.currency || "KES"}` : ""}
                  </td>
                  <td>
                    <div>{event.accountNumber || "-"}</div>
                    <div className="muted-inline">{event.phoneNumber || "-"}</div>
                  </td>
                  <td title={event.paymentId || ""}>{event.paymentId || "-"}</td>
                  <td title={correlation}>{correlation}</td>
                  <td>
                    {event.attemptCount || 0} run
                    {(event.attemptCount || 0) === 1 ? "" : "s"}
                    {" / "}
                    {event.duplicateCount || 0} dup
                  </td>
                  <td className="actions" style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    <button
                      type="button"
                      className="secondary table-action"
                      onClick={() => openGatewayEvent(event._id)}
                    >
                      Inspect
                    </button>
                  </td>
                </tr>
              );
            })}
            {!gatewayLoading && gatewayEvents.length === 0 && (
              <tr>
                <td colSpan={10} style={{ textAlign: "center" }}>
                  No gateway events match the current filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {gatewayDetailError && (
        <div className="gateway-alert danger">
          <strong>Detail load failed:</strong> {gatewayDetailError}
        </div>
      )}

      {gatewayDetailLoading ? (
        <div className="gateway-empty-panel">Loading gateway event detail...</div>
      ) : selectedGatewayEvent ? (
        <div className="gateway-event-detail">
          <div className="gateway-event-detail-header">
            <div>
              <h3>Gateway Event Details</h3>
              <p className="section-subtitle">
                Review the captured receipt, inspect the failure reason, and retry unresolved events once the underlying issue is fixed.
              </p>
            </div>
            <div className="gateway-detail-actions">
              {canRetryGatewayEvent ? (
                <button
                  type="button"
                  className="primary"
                  onClick={() => retryGatewayEvent(selectedGatewayEvent._id)}
                  disabled={retryingGatewayEventId === selectedGatewayEvent._id}
                >
                  {retryingGatewayEventId === selectedGatewayEvent._id ? "Retrying..." : "Retry Event"}
                </button>
              ) : null}
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setSelectedGatewayEventId(null);
                  setSelectedGatewayEvent(null);
                  setGatewayDetailError("");
                }}
              >
                Close Detail
              </button>
            </div>
          </div>

          <div className="gateway-detail-grid">
            <AuditMetaItem label="Event ID" value={selectedGatewayEvent._id} mono />
            <AuditMetaItem label="Provider" value={formatTokenLabel(selectedGatewayEvent.provider)} />
            <AuditMetaItem label="Kind" value={formatTokenLabel(selectedGatewayEvent.kind)} />
            <div className="gateway-detail-item">
              <span className="gateway-detail-label">Status</span>
              <span className="gateway-detail-value">
                <span className={`status-pill status-${getGatewayStatusTone(selectedGatewayEvent.eventStatus)}`}>
                  {formatTokenLabel(selectedGatewayEvent.eventStatus)}
                </span>
              </span>
            </div>
            <AuditMetaItem label="Received" value={formatDateTime(selectedGatewayEvent.createdAt) || "-"} />
            <AuditMetaItem label="Handled" value={formatDateTime(selectedGatewayEvent.handledAt) || "-"} />
            <AuditMetaItem label="Matched By" value={formatTokenLabel(selectedGatewayEvent.matchedBy) || "-"} />
            <AuditMetaItem label="Payment ID" value={selectedGatewayEvent.paymentId || "-"} mono />
            <AuditMetaItem label="Account Number" value={selectedGatewayEvent.accountNumber || "-"} />
            <AuditMetaItem label="Phone Number" value={selectedGatewayEvent.phoneNumber || "-"} />
            <AuditMetaItem label="Transaction ID" value={selectedGatewayEvent.transactionId || "-"} mono />
            <AuditMetaItem
              label="External Reference"
              value={selectedGatewayEvent.externalId || selectedGatewayEvent.externalRef || "-"}
              mono
            />
            <AuditMetaItem
              label="Amount"
              value={
                selectedGatewayEvent.amount != null
                  ? `${selectedGatewayEvent.amount}${selectedGatewayEvent.amount ? ` ${selectedGatewayEvent.currency || "KES"}` : ""}`
                  : "-"
              }
            />
            <AuditMetaItem
              label="Result"
              value={`${selectedGatewayEvent.resultCode ?? "-"}${selectedGatewayEvent.resultDesc ? ` - ${selectedGatewayEvent.resultDesc}` : ""}`}
            />
            <AuditMetaItem
              label="Processing Attempts"
              value={`${selectedGatewayEvent.attemptCount || 0} attempt(s), ${selectedGatewayEvent.duplicateCount || 0} duplicate receipt(s)`}
            />
          </div>

          {selectedGatewayEvent.processingError && (
            <div className="gateway-alert danger">
              <strong>Processing error:</strong> {selectedGatewayEvent.processingError}
            </div>
          )}

          {canResolveGatewayEvent ? (
            <div className="gateway-resolution-panel">
              <div className="gateway-resolution-header">
                <div>
                  <h4>
                    {gatewayResolutionType === "payment"
                      ? "Manual Payment Binding"
                      : "Manual Customer Binding"}
                  </h4>
                  <p className="section-subtitle">
                    {gatewayResolutionType === "payment"
                      ? "Use this when the receipt belongs to an existing pending or failed payment that automatic matching missed."
                      : "Use this when the receipt should be applied to a specific customer and the system could not identify the correct account automatically."}
                  </p>
                </div>
              </div>

              <div className="gateway-resolution-controls">
                <label className="field">
                  <span>Search Target</span>
                  <input
                    type="text"
                    value={gatewayResolutionQuery}
                    onChange={(e) => setGatewayResolutionQuery(e.target.value)}
                    placeholder={gatewayResolutionPlaceholder}
                  />
                  {gatewayResolutionLoading ? <div className="help-text">Searching...</div> : null}
                  {gatewayResolutionError ? <div className="error-text">{gatewayResolutionError}</div> : null}
                </label>

                <label className="field gateway-note-field">
                  <span>Resolution Note</span>
                  <input
                    type="text"
                    value={gatewayResolutionNote}
                    onChange={(e) => setGatewayResolutionNote(e.target.value)}
                    placeholder="Optional note for the audit trail"
                  />
                </label>
              </div>

              {gatewayResolutionResults.length > 0 ? (
                <div className="gateway-resolution-results">
                  {gatewayResolutionResults.map((item) => (
                    <div key={item._id} className="gateway-resolution-card">
                      <div className="gateway-resolution-copy">
                        <strong>
                          {gatewayResolutionType === "payment"
                            ? item.customerName || "Unknown customer"
                            : item.name || "Unnamed customer"}
                        </strong>
                        <div className="muted-inline">
                          {gatewayResolutionType === "payment"
                            ? `${item.accountNumber || "-"} • ${item.method || "-"}`
                            : `${item.accountNumber || "-"} • ${item.phone || item.email || "No contact"}`}
                        </div>
                        <div className="gateway-resolution-meta">
                          {gatewayResolutionType === "payment"
                            ? `KES ${item.amount ?? "-"} • ${item.status || "-"}`
                            : item.plan?.name
                              ? `Plan: ${item.plan.name}`
                              : "No plan assigned"}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="primary"
                        onClick={() => resolveGatewayEvent(item)}
                        disabled={resolvingGatewayEventId === item._id}
                      >
                        {resolvingGatewayEventId === item._id
                          ? "Resolving..."
                          : gatewayResolutionType === "payment"
                            ? "Resolve to Payment"
                            : "Resolve to Customer"}
                      </button>
                    </div>
                  ))}
                </div>
              ) : gatewayResolutionQuery.trim() && !gatewayResolutionLoading ? (
                <div className="gateway-empty-panel compact">
                  No eligible {gatewayResolutionType === "payment" ? "payments" : "customers"} matched that search.
                </div>
              ) : (
                <div className="gateway-resolution-hint">
                  {gatewayResolutionType === "payment"
                    ? "Start with the account number from the receipt. Only pending or failed payments for the matching gateway are shown."
                    : "Start with the account number, phone number, or customer name from the receipt."}
                </div>
              )}
            </div>
          ) : null}

          <div className="gateway-detail-columns">
            <section className="gateway-json-panel">
              <h4>Payload</h4>
              <pre>{formatJsonBlock(selectedGatewayEvent.payload)}</pre>
            </section>
            <section className="gateway-json-panel">
              <h4>Headers</h4>
              <pre>{formatJsonBlock(selectedGatewayEvent.headers)}</pre>
            </section>
          </div>
        </div>
      ) : (
        <div className="gateway-empty-panel">
          Select <strong>Inspect</strong> on any event to review correlation ids, processing errors, and raw gateway payloads.
        </div>
      )}
    </>
  );
}
