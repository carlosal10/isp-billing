import React from "react";
import { AuditMetaItem } from "./AuditMetaItem";
import { formatCurrency, formatDateTime, formatTokenLabel } from "./paymentFormatters";

export function PaymentAuditPanel({
  audit,
  loading,
  error,
  onRefresh,
  onClose,
  onInspectInvoice,
}) {
  if (error) {
    return (
      <div className="gateway-alert danger finance-audit-feedback">
        <strong>Payment detail failed:</strong> {error}
      </div>
    );
  }
  if (loading) {
    return <div className="gateway-empty-panel">Loading payment detail...</div>;
  }
  if (!audit) {
    return (
      <div className="gateway-empty-panel compact">
        Select <strong>Inspect</strong> on any payment to review allocations, credits, and ledger movement.
      </div>
    );
  }

  const lifecycleSummary =
    audit.status === "Refunded"
      ? `Refunded ${formatDateTime(audit.refundedAt) || ""}`.trim()
      : audit.status === "Reversed"
        ? `Reversed ${formatDateTime(audit.reversedAt) || ""}`.trim()
        : audit.status === "Chargeback"
          ? `Chargeback ${formatDateTime(audit.chargedBackAt) || ""}`.trim()
          : "Active";

  return (
    <div className="gateway-event-detail finance-audit-panel">
      <div className="gateway-event-detail-header">
        <div>
          <h3>Payment Audit</h3>
          <p className="section-subtitle">
            Inspect how this payment flowed into invoices, credits, and the ledger.
          </p>
        </div>
        <div className="gateway-detail-actions">
          {audit.invoice?._id ? (
            <button
              type="button"
              className="secondary"
              onClick={() => onInspectInvoice(audit.invoice._id)}
            >
              Open Invoice
            </button>
          ) : null}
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
        <AuditMetaItem label="Payment ID" value={audit._id} mono />
        <AuditMetaItem label="Transaction ID" value={audit.transactionId} mono />
        <AuditMetaItem
          label="Customer"
          value={
            audit.customerName
              ? `${audit.customerName} (${audit.accountNumber || "N/A"})`
              : audit.accountNumber || "-"
          }
        />
        <AuditMetaItem label="Plan" value={audit.planName || "-"} />
        <AuditMetaItem
          label="Invoice"
          value={
            audit.invoiceNumber
              ? `${audit.invoiceNumber} (${audit.invoice?.status || "linked"})`
              : "Unlinked"
          }
        />
        <AuditMetaItem label="Status" value={formatTokenLabel(audit.status)} />
        <AuditMetaItem label="Amount" value={formatCurrency(audit.amount, audit.currency)} />
        <AuditMetaItem
          label="Allocated"
          value={formatCurrency(audit.totals?.allocatedAmount, audit.currency)}
        />
        <AuditMetaItem
          label="Unapplied"
          value={formatCurrency(audit.totals?.unappliedAmount, audit.currency)}
        />
        <AuditMetaItem
          label="Credits Issued"
          value={formatCurrency(audit.totals?.creditIssued, audit.currency)}
        />
        <AuditMetaItem label="Validated" value={formatDateTime(audit.validatedAt) || "-"} />
        <AuditMetaItem label="Created" value={formatDateTime(audit.createdAt) || "-"} />
        <AuditMetaItem label="Expiry" value={formatDateTime(audit.expiryDate) || "-"} />
        <AuditMetaItem label="Finance Version" value={String(audit.financeVersion ?? 0)} />
        <AuditMetaItem label="Lifecycle" value={lifecycleSummary} />
      </div>

      <section className="finance-audit-section">
        <h4>Allocations</h4>
        <div className="finance-audit-table">
          <table className="data-table finance-detail-table">
            <thead>
              <tr>
                <th>Invoice</th>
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
                    <td>
                      <strong>{allocation.invoice?.invoiceNumber || allocation.invoice?._id || "-"}</strong>
                      <div className="muted-inline">{formatTokenLabel(allocation.invoice?.status || "unknown")}</div>
                    </td>
                    <td>{formatCurrency(allocation.amount, allocation.currency)}</td>
                    <td>{formatTokenLabel(allocation.status)}</td>
                    <td>{formatDateTime(allocation.appliedAt) || "-"}</td>
                    <td>{formatDateTime(allocation.reversedAt) || "-"}</td>
                    <td className="actions" style={{ textAlign: "right" }}>
                      {allocation.invoice?._id ? (
                        <button
                          type="button"
                          className="secondary table-action"
                          onClick={() => onInspectInvoice(allocation.invoice._id)}
                        >
                          Inspect Invoice
                        </button>
                      ) : (
                        "-"
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6} style={{ textAlign: "center" }}>
                    No invoice allocations recorded for this payment.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="finance-audit-section">
        <h4>Credit Notes</h4>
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
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {audit.creditNotes?.length ? (
                audit.creditNotes.map((note) => (
                  <tr key={note._id}>
                    <td>{note.creditNoteNumber || note._id}</td>
                    <td>{formatCurrency(note.amount, note.currency)}</td>
                    <td>{formatCurrency(note.remainingAmount, note.currency)}</td>
                    <td>{formatTokenLabel(note.status)}</td>
                    <td>{note.reason || "-"}</td>
                    <td>{formatDateTime(note.issuedAt) || "-"}</td>
                    <td className="actions" style={{ textAlign: "right" }}>
                      {note.sourceInvoice?._id ? (
                        <button
                          type="button"
                          className="secondary table-action"
                          onClick={() => onInspectInvoice(note.sourceInvoice._id)}
                        >
                          Source Invoice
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
                    No credit notes were issued from this payment.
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
                    No ledger entries were linked to this payment.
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
