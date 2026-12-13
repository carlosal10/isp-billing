import React, { useState } from "react";
import { MdAdd, MdDelete, MdEdit } from "react-icons/md";
import { api } from "../../lib/apiClient";
import { exportRows } from "../../lib/exporters";
import { Field } from "../ui/Field";
import { PaymentAuditPanel } from "./PaymentAuditPanel";
import {
  PAYMENT_EXPORT_HEADERS,
  buildPaymentExportRows,
  getErrMsg,
} from "./paymentFormatters";
import { useCustomerSearch } from "./useCustomerSearch";

const EMPTY_MANUAL_PAYMENT = {
  customerId: null,
  accountNumber: "",
  transactionId: "",
  amount: "",
  method: "",
  paidAt: "",
  backdateTo: "",
  expiryDate: "",
  extendDays: "",
};

const EMPTY_ADJUST_FORM = {
  customerId: null,
  accountNumber: "",
  customerName: "",
  backdateTo: "",
  extendDays: "",
  notes: "",
};

export function PaymentsTab({
  payments,
  selectedPaymentAuditId,
  selectedPaymentAudit,
  paymentAuditLoading,
  paymentAuditError,
  runningPaymentActionId,
  adjustToast,
  onShowToast,
  onInspectPayment,
  onClosePaymentAudit,
  onInspectInvoice,
  onLifecycleAction,
  onEditPayment,
  onDeletePayment,
  onPaymentsMutated,
}) {
  const manualSearch = useCustomerSearch();
  const adjustSearch = useCustomerSearch();

  const [manualPayment, setManualPayment] = useState(EMPTY_MANUAL_PAYMENT);
  const [adjustForm, setAdjustForm] = useState(EMPTY_ADJUST_FORM);
  const [adjustSaving, setAdjustSaving] = useState(false);

  const handleExportPayments = async () => {
    if (!Array.isArray(payments) || payments.length === 0) return;
    try {
      await exportRows({
        rows: buildPaymentExportRows(payments),
        headers: PAYMENT_EXPORT_HEADERS,
        filename: `payments-${new Date().toISOString().slice(0, 10)}`,
        sheetName: "Payments",
      });
    } catch (err) {
      console.error("Payments export failed:", err);
    }
  };

  const handleManualValidation = async (e) => {
    e.preventDefault();
    if (!manualPayment.customerId) {
      alert("Please select a customer from the search results first.");
      return;
    }
    if (!manualPayment.transactionId.trim()) {
      alert("Transaction ID is required.");
      return;
    }

    try {
      await api.post("/payments/manual", {
        customerId: manualPayment.customerId,
        accountNumber: manualPayment.accountNumber,
        transactionId: manualPayment.transactionId,
        amount: manualPayment.amount !== "" ? Number(manualPayment.amount) : undefined,
        method: manualPayment.method || "manual",
        paidAt: manualPayment.paidAt ? new Date(manualPayment.paidAt).toISOString() : undefined,
        backdateTo: manualPayment.backdateTo || undefined,
        expiryDate: manualPayment.expiryDate || undefined,
        extendDays: manualPayment.extendDays !== "" ? Number(manualPayment.extendDays) : undefined,
        validatedBy: "Admin Panel",
        notes: "Manual validation from PaymentsModal",
      });

      alert("Payment validated successfully!");
      setManualPayment(EMPTY_MANUAL_PAYMENT);
      manualSearch.reset();
      await onPaymentsMutated({ includeInvoices: true });
    } catch (err) {
      console.error("Validation failed:", err);
      alert(getErrMsg(err, "Error validating payment"));
    }
  };

  const handleAdjustment = async (e) => {
    e.preventDefault();
    if (!adjustForm.customerId) {
      onShowToast({ type: "error", message: "Select a customer to adjust." });
      return;
    }

    const payload = {
      customerId: adjustForm.customerId,
      validatedBy: "Adjustment Tool",
    };

    const backdateTrim = adjustForm.backdateTo ? adjustForm.backdateTo.trim() : "";
    if (backdateTrim) {
      payload.backdateTo = backdateTrim;
    }

    const extendTrim =
      adjustForm.extendDays !== undefined && adjustForm.extendDays !== null
        ? String(adjustForm.extendDays).trim()
        : "";
    if (extendTrim) {
      const extendNumber = Number(extendTrim);
      if (!Number.isFinite(extendNumber)) {
        onShowToast({ type: "error", message: "Goodwill days must be a number." });
        return;
      }
      payload.extendDays = extendNumber;
    }

    if (!payload.backdateTo && payload.extendDays === undefined) {
      onShowToast({ type: "error", message: "Provide a backdate or goodwill days." });
      return;
    }

    if (adjustForm.notes.trim()) {
      payload.notes = adjustForm.notes.trim();
    }

    setAdjustSaving(true);
    try {
      const { data } = await api.post("/payments/adjust", payload);
      onShowToast({ type: "success", message: data?.message || "Adjustment applied." });
      setAdjustForm(EMPTY_ADJUST_FORM);
      adjustSearch.reset();
      await onPaymentsMutated({ includeInvoices: false });
    } catch (err) {
      onShowToast({ type: "error", message: getErrMsg(err, "Adjustment failed") });
    } finally {
      setAdjustSaving(false);
    }
  };

  const hasNoManualSearchResults =
    !manualSearch.loading && manualSearch.searchTerm.trim() && manualSearch.results.length === 0;

  return (
    <>
      <div className="payments-header">
        <h2>Payments</h2>
        <button
          type="button"
          className="secondary"
          onClick={handleExportPayments}
          disabled={!payments.length}
        >
          Export
        </button>
      </div>
      <div className="table-wrapper" tabIndex={0} role="region" aria-label="Billing records">
        <table className="data-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Customer</th>
              <th>Invoice</th>
              <th>Amount</th>
              <th>Method</th>
              <th>Status</th>
              <th>Date</th>
              <th style={{ textAlign: "right" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {payments.map((p) => (
              <tr key={p._id} className={selectedPaymentAuditId === p._id ? "is-selected" : ""}>
                <td title={p._id}>{p._id}</td>
                <td>{p.customerName || p.customer?.name || "-"}</td>
                <td>{p.invoiceNumber || p.invoice?.invoiceNumber || "-"}</td>
                <td>{p.amount}</td>
                <td>{p.method}</td>
                <td>{p.status}</td>
                <td>{p.createdAt ? new Date(p.createdAt).toLocaleString() : "-"}</td>
                <td className="actions" style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <button
                    className="secondary table-action"
                    type="button"
                    onClick={() => onInspectPayment(p._id)}
                  >
                    Inspect
                  </button>
                  {(p.status === "Success" || p.status === "Validated") && (
                    <>
                      <button
                        className="secondary table-action"
                        type="button"
                        onClick={() => onLifecycleAction(p, "refund")}
                        disabled={runningPaymentActionId === `refund:${p._id}`}
                      >
                        {runningPaymentActionId === `refund:${p._id}` ? "Refunding..." : "Refund"}
                      </button>
                      <button
                        className="secondary table-action"
                        type="button"
                        onClick={() => onLifecycleAction(p, "reverse")}
                        disabled={runningPaymentActionId === `reverse:${p._id}`}
                      >
                        {runningPaymentActionId === `reverse:${p._id}` ? "Reversing..." : "Reverse"}
                      </button>
                      <button
                        className="secondary table-action"
                        type="button"
                        onClick={() => onLifecycleAction(p, "chargeback")}
                        disabled={runningPaymentActionId === `chargeback:${p._id}`}
                      >
                        {runningPaymentActionId === `chargeback:${p._id}` ? "Posting..." : "Chargeback"}
                      </button>
                    </>
                  )}
                  <button className="btn-icon" title="Edit" onClick={() => onEditPayment(p)}>
                    <MdEdit />
                  </button>
                  <button
                    className="btn-icon danger"
                    title="Delete"
                    onClick={() => onDeletePayment(p._id)}
                  >
                    <MdDelete />
                  </button>
                </td>
              </tr>
            ))}
            {payments.length === 0 && (
              <tr>
                <td colSpan={8} style={{ textAlign: "center" }}>
                  No payments yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <PaymentAuditPanel
        audit={selectedPaymentAudit}
        loading={paymentAuditLoading}
        error={paymentAuditError}
        onRefresh={onInspectPayment}
        onClose={onClosePaymentAudit}
        onInspectInvoice={onInspectInvoice}
      />

      {!!adjustToast && (
        <div className={`payments-toast ${adjustToast.type}`} role="status" aria-live="polite">
          {adjustToast.message}
        </div>
      )}

      <h3>Manual Payment Validation</h3>
      <form onSubmit={handleManualValidation} className="stacked-form" ref={manualSearch.containerRef}>
        <div className="field">
          <Field label="Search customer by name or account number">
            <input
              type="text"
              placeholder="Search customer by name or account number"
              value={manualSearch.searchTerm}
              onChange={(e) => manualSearch.setSearchTerm(e.target.value)}
              autoComplete="off"
            />
          </Field>
          {manualSearch.loading && <div className="help-text">Searching…</div>}
          {manualSearch.error && <div className="error-text">{manualSearch.error}</div>}

          {manualSearch.results.length > 0 && (
            <ul className="search-dropdown">
              {manualSearch.results.map((c) => (
                <li
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      e.currentTarget.click();
                    }
                  }}
                  key={c._id}
                  onClick={() => {
                    setManualPayment((prev) => ({
                      ...prev,
                      customerId: c._id,
                      accountNumber: c.accountNumber || "",
                    }));
                    manualSearch.setSearchTerm(`${c.name} (${c.accountNumber})`);
                    manualSearch.clearResults();
                  }}
                  title={`${c.name} — ${c.accountNumber}`}
                >
                  {c.name} — {c.accountNumber}
                </li>
              ))}
            </ul>
          )}

          {hasNoManualSearchResults && <div className="search-empty">No matching customers</div>}
        </div>

        <div className="field">
          <Field label="Transaction ID">
            <input
              type="text"
              placeholder="Transaction ID"
              value={manualPayment.transactionId}
              onChange={(e) => setManualPayment((p) => ({ ...p, transactionId: e.target.value }))}
              required
            />
          </Field>
        </div>

        <div className="field">
          <Field label="Amount (KES)" hint="Optional; defaults to the customer's plan price.">
            <input
              type="number"
              min="0"
              step="0.01"
              placeholder="0.00"
              value={manualPayment.amount}
              onChange={(e) => setManualPayment((p) => ({ ...p, amount: e.target.value }))}
            />
          </Field>
        </div>

        <div className="field">
          <Field label="Payment method">
            <select
              value={manualPayment.method}
              onChange={(e) => setManualPayment((p) => ({ ...p, method: e.target.value }))}
            >
              <option value="">Manual (default)</option>
              <option value="manual">Manual (Cash/Bank)</option>
              <option value="mpesa">M-Pesa</option>
              <option value="stripe">Stripe</option>
              <option value="paypal">PayPal</option>
            </select>
          </Field>
        </div>

        <button type="submit" className="primary">
          <MdAdd className="inline-icon" /> Validate Payment
        </button>
      </form>

      <h3>Backdate & Goodwill Adjustment</h3>
      <form onSubmit={handleAdjustment} className="stacked-form" ref={adjustSearch.containerRef}>
        <div className="field">
          <Field label="Search customer by name or account number">
            <input
              type="text"
              placeholder="Search customer by name or account number"
              value={adjustSearch.searchTerm}
              onChange={(e) => adjustSearch.setSearchTerm(e.target.value)}
              autoComplete="off"
            />
          </Field>
          {adjustSearch.loading && <div className="help-text">Searching...</div>}
          {adjustSearch.error && <div className="error-text">{adjustSearch.error}</div>}

          {adjustSearch.results.length > 0 && (
            <ul className="search-dropdown">
              {adjustSearch.results.map((c) => (
                <li
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      e.currentTarget.click();
                    }
                  }}
                  key={`adjust-${c._id}`}
                  onClick={() => {
                    setAdjustForm((prev) => ({
                      ...prev,
                      customerId: c._id,
                      accountNumber: c.accountNumber || "",
                      customerName: c.name || "",
                    }));
                    adjustSearch.setSearchTerm(`${c.name} (${c.accountNumber})`);
                    adjustSearch.clearResults();
                  }}
                  title={`${c.name} - ${c.accountNumber}`}
                >
                  {c.name} - {c.accountNumber}
                </li>
              ))}
            </ul>
          )}

          {adjustSearch.results.length === 0 &&
            adjustSearch.searchTerm.trim() &&
            !adjustSearch.loading &&
            !adjustSearch.error &&
            !adjustForm.customerId && <div className="search-empty">No matching customers</div>}

          {adjustForm.customerId && (
            <div className="selected-customer">
              <span>
                {adjustForm.customerName || "Selected customer"} ({adjustForm.accountNumber || "N/A"})
              </span>
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  setAdjustForm(EMPTY_ADJUST_FORM);
                  adjustSearch.reset();
                }}
              >
                Change
              </button>
            </div>
          )}
        </div>

        <div className="field">
          <Field label="Backdate to (optional)">
            <input
              type="date"
              value={adjustForm.backdateTo}
              onChange={(e) => setAdjustForm((p) => ({ ...p, backdateTo: e.target.value }))}
            />
          </Field>
          <p className="help-text">Sets the billing cycle anchor; expiry = backdate + plan duration.</p>
        </div>

        <div className="field">
          <Field label="Goodwill days (optional)">
            <input
              type="number"
              step="1"
              value={adjustForm.extendDays}
              onChange={(e) => setAdjustForm((p) => ({ ...p, extendDays: e.target.value }))}
            />
          </Field>
          <p className="help-text">Adds (or subtracts) days to the computed expiry after backdating.</p>
        </div>

        <div className="field">
          <Field label="Reason for adjustment">
            <input
              type="text"
              value={adjustForm.notes}
              onChange={(e) => setAdjustForm((p) => ({ ...p, notes: e.target.value }))}
              placeholder="Reason for adjustment"
            />
          </Field>
        </div>

        <button type="submit" className="primary" disabled={adjustSaving}>
          {adjustSaving ? "Applying..." : "Apply Adjustment"}
        </button>
      </form>
    </>
  );
}
