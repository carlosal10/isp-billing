import React from "react";

export function FinanceTab({
  canViewFinance,
  financeLoading,
  financeError,
  financeSummary,
  financeAging,
  financeCredits,
  financeLedger,
  onRefresh,
}) {
  return (
    <>
      <div className="payments-header">
        <div>
          <h2>Finance</h2>
          <p className="section-subtitle">
            Review invoice aging, unapplied credits, and recent ledger movement from the finance core.
          </p>
        </div>
        <button
          type="button"
          className="secondary"
          onClick={onRefresh}
          disabled={financeLoading || !canViewFinance}
        >
          {financeLoading ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {!canViewFinance ? (
        <div className="gateway-empty-panel">Finance reporting is restricted to owner and admin roles.</div>
      ) : (
        <>
          {financeError ? (
            <div className="gateway-alert danger">
              <strong>Finance load failed:</strong> {financeError}
            </div>
          ) : null}

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
              gap: 12,
              marginBottom: 18,
            }}
          >
            {[
              ["Invoiced", financeSummary?.totalInvoiced],
              ["Outstanding", financeSummary?.totalOutstanding],
              ["Overdue", financeSummary?.overdueOutstanding],
              ["Credits", financeSummary?.unappliedCredits],
              ["Collected", financeSummary?.collectedCash],
              ["Refunded", financeSummary?.refundedCash],
            ].map(([label, value]) => (
              <div
                key={label}
                style={{
                  border: "1px solid rgba(148, 163, 184, 0.25)",
                  borderRadius: 14,
                  padding: "14px 16px",
                  background: "rgba(255,255,255,0.02)",
                }}
              >
                <div className="muted-inline">{label}</div>
                <div style={{ fontSize: "1.1rem", fontWeight: 700 }}>
                  KES {Number(value || 0).toFixed(2)}
                </div>
              </div>
            ))}
          </div>

          <h3>Invoice Aging</h3>
          <div className="table-wrapper" tabIndex={0} role="region" aria-label="Billing records">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Customer</th>
                  <th>Status</th>
                  <th>Bucket</th>
                  <th>Days</th>
                  <th>Balance</th>
                </tr>
              </thead>
              <tbody>
                {(financeAging.rows || []).slice(0, 12).map((row) => (
                  <tr key={row._id}>
                    <td>{row.invoiceNumber || row._id}</td>
                    <td>{row.customerName || "-"}</td>
                    <td>{row.status}</td>
                    <td>{row.bucket}</td>
                    <td>{row.daysOverdue}</td>
                    <td>KES {Number(row.balanceDue || 0).toFixed(2)}</td>
                  </tr>
                ))}
                {(financeAging.rows || []).length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ textAlign: "center" }}>
                      No open invoice aging items.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <h3>Customer Credits</h3>
          <div className="table-wrapper" tabIndex={0} role="region" aria-label="Billing records">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Credit Note</th>
                  <th>Customer</th>
                  <th>Reason</th>
                  <th>Amount</th>
                  <th>Remaining</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {financeCredits.map((note) => (
                  <tr key={note._id}>
                    <td>{note.creditNoteNumber || note._id}</td>
                    <td>{note.customerName || "-"}</td>
                    <td>{note.reason || "-"}</td>
                    <td>KES {Number(note.amount || 0).toFixed(2)}</td>
                    <td>KES {Number(note.remainingAmount || 0).toFixed(2)}</td>
                    <td>{note.status}</td>
                  </tr>
                ))}
                {financeCredits.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ textAlign: "center" }}>
                      No open customer credits.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <h3>Recent Ledger</h3>
          <div className="table-wrapper" tabIndex={0} role="region" aria-label="Billing records">
            <table className="data-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Batch</th>
                  <th>Source</th>
                  <th>Account</th>
                  <th>Direction</th>
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                {financeLedger.map((entry) => (
                  <tr key={entry._id}>
                    <td>{entry.effectiveAt ? new Date(entry.effectiveAt).toLocaleString() : "-"}</td>
                    <td title={entry.batchId}>{entry.batchId}</td>
                    <td>{entry.sourceType}</td>
                    <td>{entry.account}</td>
                    <td>{entry.direction}</td>
                    <td>KES {Number(entry.amount || 0).toFixed(2)}</td>
                  </tr>
                ))}
                {financeLedger.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ textAlign: "center" }}>
                      No ledger entries yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
