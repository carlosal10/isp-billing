import React from "react";
import { AuditMetaItem } from "./AuditMetaItem";
import {
  formatCurrency,
  formatDateOnly,
  formatDateTime,
  formatTokenLabel,
} from "./paymentFormatters";

export function InvoiceAuditPanel({
  audit,
  loading,
  error,
  onRefresh,
  onClose,
  onInspectPayment,
}) {
  if (error) {
    return (
      <div className="gateway-alert danger finance-audit-feedback">
        <strong>Invoice detail failed:</strong> {error}
      </div>
    );
  }
  if (loading) {
    return <div className="gateway-empty-panel">Loading invoice detail...</div>;
  }
  if (!audit) {
    return (
      <div className="gateway-empty-panel compact">
        Select <strong>Inspect</strong> on any invoice to review its line items, allocations, credits, and ledger trail.
      </div>
    );
  }

  const servicePeriod =
    audit.servicePeriodStart || audit.servicePeriodEnd
      ? `${formatDateOnly(audit.servicePeriodStart) || "?"} to ${formatDateOnly(audit.servicePeriodEnd) || "?"}`
      : "Not set";

  return (
    <div className="gateway-event-detail finance-audit-panel">
      <div className="gateway-event-detail-header">
        <div>
          <h3>Invoice Audit</h3>
          <p className="section-subtitle">
            Review how this invoice was issued, settled, credited, and posted to the ledger.
          </p>
        </div>
        <div className="gateway-detail-actions">
          <button
            type="button"
            className="secondary"
            onClick={() => onRefresh(audit._id)}
          >
            Refresh
          </button>
          <button
            type="button"
            className="secondary"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </div>

      <div className="gateway-detail-grid">
        <AuditMetaItem label="Invoice ID" value={audit._id} mono />
        <AuditMetaItem label="Invoice Number" value={audit.invoiceNumber} mono />
        <AuditMetaItem
          label="Customer"
          value={
            audit.customerName
              ? `${audit.customerName} (${audit.accountNumber || "N/A"})`
              : audit.accountNumber || "-"
          }
        />
        <AuditMetaItem label="Plan" value={audit.planName || "-"} />
        <AuditMetaItem label="Status" value={formatTokenLabel(audit.status)} />
        <AuditMetaItem label="Dunning" value={formatTokenLabel(audit.dunningStage || "none")} />
        <AuditMetaItem label="Total" value={formatCurrency(audit.totals?.total, audit.currency)} />
        <AuditMetaItem label="Paid" value={formatCurrency(audit.totals?.amountPaid, audit.currency)} />
        <AuditMetaItem label="Credited" value={formatCurrency(audit.totals?.amountCredited, audit.currency)} />
        <AuditMetaItem label="Balance" value={formatCurrency(audit.totals?.balanceDue, audit.currency)} />
        <AuditMetaItem label="Due Date" value={formatDateOnly(audit.dueDate) || "-"} />
        <AuditMetaItem label="Service Period" value={servicePeriod} />
        <AuditMetaItem
          label="Autopay"
          value={
            audit.autopayEnabled
              ? `${formatTokenLabel(audit.autopayStatus || "enabled")} (${audit.autopayAttemptCount || 0} attempt(s))`
              : "Disabled"
          }
        />
      </div>

      <section className="finance-audit-section">
        <h4>Line Items</h4>
        <div className="finance-audit-table">
          <table className="data-table finance-detail-table">
            <thead>
              <tr>
                <th>Description</th>
                <th>Kind</th>
                <th>Qty</th>
                <th>Unit Price</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {audit.lineItems?.length ? (
                audit.lineItems.map((item, index) => (
                  <tr key={`${audit._id}-line-${index}`}>
                    <td>{item.description || "-"}</td>
                    <td>{formatTokenLabel(item.kind || "service")}</td>
                    <td>{item.quantity ?? 0}</td>
                    <td>{formatCurrency(item.unitPrice, audit.currency)}</td>
                    <td>{formatCurrency(item.amount, audit.currency)}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={5} style={{ textAlign: "center" }}>
                    No line items were stored on this invoice.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="finance-audit-section">
        <h4>Allocations</h4>
        <div className="finance-audit-table">
          <table className="data-table finance-detail-table">
            <thead>
              <tr>
                <th>Source</th>
                <th>Reference</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Applied</th>
                <th>Reversed</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {audit.allocations?.length ? (
                audit.allocations.map((allocation) => (
                  <tr key={allocation._id}>
                    <td>{formatTokenLabel(allocation.sourceType)}</td>
                    <td>
                      {allocation.payment?.transactionId ||
                        allocation.creditNote?.creditNoteNumber ||
                        allocation.payment?._id ||
                        allocation.creditNote?._id ||
                        "-"}
                      <div className="muted-inline">
                        {allocation.payment?.status
                          ? `Payment ${formatTokenLabel(allocation.payment.status)}`
                          : allocation.creditNote?.status
                            ? `Credit ${formatTokenLabel(allocation.creditNote.status)}`
                            : "No linked source"}
                      </div>
                    </td>
                    <td>{formatCurrency(allocation.amount, allocation.currency)}</td>
                    <td>{formatTokenLabel(allocation.status)}</td>
                    <td>{formatDateTime(allocation.appliedAt) || "-"}</td>
                    <td>{formatDateTime(allocation.reversedAt) || "-"}</td>
                    <td className="actions" style={{ textAlign: "right" }}>
                      {allocation.payment?._id ? (
                        <button
                          type="button"
                          className="secondary table-action"
                          onClick={() => onInspectPayment(allocation.payment._id)}
                        >
                          Inspect Payment
                        </button>
                      ) : (
                        "-"
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center" }}>
                    No allocations have been applied to this invoice yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="finance-audit-section">
        <h4>Source Credits</h4>
        <div className="finance-audit-table">
          <table className="data-table finance-detail-table">
            <thead>
              <tr>
                <th>Credit Note</th>
                <th>Amount</th>
                <th>Remaining</th>
                <th>Status</th>
                <th>Reason</th>
                <th>Issued</th>
              </tr>
            </thead>
            <tbody>
              {audit.sourceCreditNotes?.length ? (
                audit.sourceCreditNotes.map((note) => (
                  <tr key={note._id}>
                    <td>{note.creditNoteNumber || note._id}</td>
                    <td>{formatCurrency(note.amount, note.currency)}</td>
                    <td>{formatCurrency(note.remainingAmount, note.currency)}</td>
                    <td>{formatTokenLabel(note.status)}</td>
                    <td>{note.reason || "-"}</td>
                    <td>{formatDateTime(note.issuedAt) || "-"}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6} style={{ textAlign: "center" }}>
                    No credit notes originated from this invoice.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="finance-audit-section">
        <h4>Ledger Entries</h4>
        <div className="finance-audit-table">
          <table className="data-table finance-detail-table">
            <thead>
              <tr>
                <th>Effective</th>
                <th>Account</th>
                <th>Direction</th>
                <th>Amount</th>
                <th>Source</th>
                <th>Batch</th>
                <th>Reversed</th>
              </tr>
            </thead>
            <tbody>
              {audit.ledgerEntries?.length ? (
                audit.ledgerEntries.map((entry) => (
                  <tr key={entry._id}>
                    <td>{formatDateTime(entry.effectiveAt) || "-"}</td>
                    <td>{entry.account || "-"}</td>
                    <td>{formatTokenLabel(entry.direction)}</td>
                    <td>{formatCurrency(entry.amount, entry.currency)}</td>
                    <td>{formatTokenLabel(entry.sourceType)}</td>
                    <td className="mono-text">{entry.batchId || "-"}</td>
                    <td>{formatDateTime(entry.reversedAt) || "-"}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center" }}>
                    No ledger entries were linked to this invoice.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
