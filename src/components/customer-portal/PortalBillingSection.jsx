import React from "react";
import { Field } from "../ui/Field";
import { SectionCard } from "../service-ops/ServiceOpsPrimitives";
import { badge, formatDateTime, formatMoney, formatToken } from "./portalUtils";

export function PortalBillingSection({
  payableInvoices,
  invoices,
  payments,
  paymentForm,
  onChangePaymentForm,
  pendingPayment,
  busyAction,
  onSubmitMpesaPayment,
  onCheckPendingPayment,
  onStartInvoicePayment,
}) {
  return (
    <>
      <SectionCard
        title="Pay Balance"
        subtitle="Start an M-Pesa STK request for an open invoice."
        actions={
          pendingPayment ? (
            <button
              type="button"
              className="secondary"
              onClick={onCheckPendingPayment}
              disabled={busyAction === "payment:status"}
            >
              {busyAction === "payment:status" ? "Checking..." : "Check Payment"}
            </button>
          ) : null
        }
      >
        <form onSubmit={onSubmitMpesaPayment} className="stacked-form" style={{ padding: 0 }}>
          <div className="field">
            <Field label="Choose open invoice">
              <select
                value={paymentForm.invoiceId}
                onChange={(event) =>
                  onChangePaymentForm((current) => ({ ...current, invoiceId: event.target.value }))
                }
              >
                <option value="">Choose open invoice</option>
                {payableInvoices.map((invoice) => (
                  <option key={invoice._id} value={invoice._id}>
                    {invoice.invoiceNumber || "Draft invoice"} | {formatMoney(invoice.balanceDue, invoice.currency)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="field">
            <Field label="M-Pesa phone number">
              <input
                value={paymentForm.phone}
                onChange={(event) =>
                  onChangePaymentForm((current) => ({ ...current, phone: event.target.value }))
                }
                placeholder="M-Pesa phone number"
              />
            </Field>
          </div>
          <button
            type="submit"
            className="primary"
            disabled={busyAction === "payment:stk" || payableInvoices.length === 0 || (pendingPayment?.status === "Pending" && String(pendingPayment.invoiceId)===String(paymentForm.invoiceId))}
          >
            {busyAction === "payment:stk" ? "Sending STK..." : "Pay With M-Pesa"}
          </button>
        </form>
        {pendingPayment ? (
          <div style={{ marginTop: 12, color: "#475569", fontSize: 14 }}>
            Pending payment {pendingPayment.paymentId}: {formatToken(pendingPayment.status)}
            {pendingPayment.transactionId ? ` | ${pendingPayment.transactionId}` : ""}
          </div>
        ) : null}
        {!payableInvoices.length ? (
          <div style={{ marginTop: 12, color: "#475569", fontSize: 14 }}>
            You do not have an open invoice balance right now.
          </div>
        ) : null}
      </SectionCard>

      <SectionCard title="Invoices" subtitle="Review your recent invoices and outstanding balances.">
        <div className="table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Due Date</th>
                <th>Status</th>
                <th>Total</th>
                <th>Balance</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {invoices.length ? (
                invoices.map((invoice) => {
                  const pill = badge(invoice.status);
                  return (
                    <tr key={invoice._id}>
                      <td>
                        <strong>{invoice.invoiceNumber || "Draft invoice"}</strong>
                        <div style={{ marginTop: 4, color: "#64748b", fontSize: 13 }}>
                          {formatToken(invoice.billingReason)}
                        </div>
                      </td>
                      <td>{formatDateTime(invoice.dueDate)}</td>
                      <td>
                        <span style={{ display: "inline-flex", padding: "4px 10px", borderRadius: 999, fontSize: 12, fontWeight: 700, ...pill }}>
                          {formatToken(invoice.status)}
                        </span>
                      </td>
                      <td>{formatMoney(invoice.total, invoice.currency)}</td>
                      <td>{formatMoney(invoice.balanceDue, invoice.currency)}</td>
                      <td className="actions" style={{ textAlign: "right" }}>
                        {Number(invoice.balanceDue || 0) > 0 ? (
                          <button
                            type="button"
                            className="secondary table-action"
                            onClick={() => onStartInvoicePayment(invoice)}
                          >
                            Pay
                          </button>
                        ) : (
                          "-"
                        )}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={6} style={{ textAlign: "center" }}>
                    No invoices available.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </SectionCard>

      <SectionCard title="Payments" subtitle="Track recent payments and settlement history.">
        <div className="table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Method</th>
                <th>Status</th>
                <th>Amount</th>
                <th>Reference</th>
              </tr>
            </thead>
            <tbody>
              {payments.length ? (
                payments.map((payment) => {
                  const pill = badge(payment.status);
                  return (
                    <tr key={payment._id}>
                      <td>{formatDateTime(payment.createdAt)}</td>
                      <td>{formatToken(payment.method)}</td>
                      <td>
                        <span style={{ display: "inline-flex", padding: "4px 10px", borderRadius: 999, fontSize: 12, fontWeight: 700, ...pill }}>
                          {formatToken(payment.status)}
                        </span>
                      </td>
                      <td>{formatMoney(payment.amount)}</td>
                      <td>{payment.transactionId || payment.invoiceNumber || "-"}</td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={5} style={{ textAlign: "center" }}>
                    No payments recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </SectionCard>
    </>
  );
}
