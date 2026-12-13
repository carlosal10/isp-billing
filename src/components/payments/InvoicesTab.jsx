import React, { useState } from "react";
import { api } from "../../lib/apiClient";
import { Field } from "../ui/Field";
import { InvoiceAuditPanel } from "./InvoiceAuditPanel";
import { getErrMsg } from "./paymentFormatters";
import { useCustomerSearch } from "./useCustomerSearch";

const EMPTY_INVOICE_FORM = {
  customerId: null,
  customerName: "",
  accountNumber: "",
  planId: "",
  amount: "",
  dueDate: "",
  servicePeriodStart: "",
  servicePeriodEnd: "",
  billingReason: "manual",
};

export function InvoicesTab({
  invoices,
  plans,
  selectedInvoiceAuditId,
  selectedInvoiceAudit,
  invoiceAuditLoading,
  invoiceAuditError,
  onInspectInvoice,
  onCloseInvoiceAudit,
  onInspectPayment,
  onShowToast,
  onInvoicesMutated,
}) {
  const customerSearch = useCustomerSearch();
  const [invoiceForm, setInvoiceForm] = useState(EMPTY_INVOICE_FORM);
  const [invoiceSaving, setInvoiceSaving] = useState(false);

  const handleInvoicePlanChange = (planId) => {
    const selectedPlan = plans.find((plan) => plan._id === planId);
    setInvoiceForm((prev) => ({
      ...prev,
      planId,
      amount:
        selectedPlan && selectedPlan.price !== undefined && selectedPlan.price !== null
          ? String(selectedPlan.price)
          : prev.amount,
    }));
  };

  const submitInvoiceIssue = async (e) => {
    e.preventDefault();
    if (!invoiceForm.customerId) {
      alert("Select a customer before issuing an invoice.");
      return;
    }
    if (!invoiceForm.planId) {
      alert("Choose a plan for the invoice.");
      return;
    }

    setInvoiceSaving(true);
    try {
      await api.post("/invoices/issue", {
        customerId: invoiceForm.customerId,
        planId: invoiceForm.planId,
        amount: invoiceForm.amount === "" ? undefined : Number(invoiceForm.amount),
        dueDate: invoiceForm.dueDate || undefined,
        servicePeriodStart: invoiceForm.servicePeriodStart || undefined,
        servicePeriodEnd: invoiceForm.servicePeriodEnd || undefined,
        billingReason: invoiceForm.billingReason || "manual",
      });

      setInvoiceForm(EMPTY_INVOICE_FORM);
      customerSearch.reset();
      await onInvoicesMutated({ includePayments: false });
    } catch (err) {
      alert(getErrMsg(err, "Failed to issue invoice"));
    } finally {
      setInvoiceSaving(false);
    }
  };

  const markInvoicePaid = async (id) => {
    try {
      await api.put(`/invoices/${id}/pay`);
      onShowToast({ type: "success", message: "Invoice settled and ledger updated." });
      await onInvoicesMutated({ includePayments: true });
    } catch (err) {
      console.error("Failed to mark paid:", err);
      alert(getErrMsg(err, "Error marking invoice as paid"));
    }
  };

  const generateInvoice = async (id) => {
    try {
      await api.post(`/invoices/${id}/generate`);
      alert("Invoice generated successfully!");
      await onInvoicesMutated({ includePayments: false });
    } catch (err) {
      console.error("Failed to generate invoice:", err);
      alert(getErrMsg(err, "Error generating invoice"));
    }
  };

  const viewInvoicePDF = async (id) => {
    try {
      const res = await api.get(`/invoices/${id}/pdf`, { responseType: "blob" });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      window.open(url, "_blank");
    } catch (err) {
      console.error("Failed to fetch PDF:", err);
      alert(getErrMsg(err, "Error fetching invoice PDF"));
    }
  };

  const hasNoSearchResults =
    !customerSearch.loading && customerSearch.searchTerm.trim() && customerSearch.results.length === 0;

  return (
    <>
      <h2>Invoices</h2>
      <h3>Issue Invoice</h3>
      <form onSubmit={submitInvoiceIssue} className="stacked-form" ref={customerSearch.containerRef}>
        <div className="field">
          <Field label="Search customer by name or account number">
            <input
              type="text"
              placeholder="Search customer by name or account number"
              value={customerSearch.searchTerm}
              onChange={(e) => customerSearch.setSearchTerm(e.target.value)}
              autoComplete="off"
            />
          </Field>
          {customerSearch.loading && <div className="help-text">Searching...</div>}
          {customerSearch.error && <div className="error-text">{customerSearch.error}</div>}

          {customerSearch.results.length > 0 && (
            <ul className="search-dropdown">
              {customerSearch.results.map((customer) => (
                <li
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      e.currentTarget.click();
                    }
                  }}
                  key={`invoice-${customer._id}`}
                  onClick={() => {
                    setInvoiceForm((prev) => ({
                      ...prev,
                      customerId: customer._id,
                      customerName: customer.name || "",
                      accountNumber: customer.accountNumber || "",
                      planId: customer.plan?._id || "",
                      amount:
                        customer.plan?.price !== undefined && customer.plan?.price !== null
                          ? String(customer.plan.price)
                          : prev.amount,
                    }));
                    customerSearch.setSearchTerm(`${customer.name} (${customer.accountNumber})`);
                    customerSearch.clearResults();
                  }}
                  title={`${customer.name} - ${customer.accountNumber}`}
                >
                  {customer.name} - {customer.accountNumber}
                </li>
              ))}
            </ul>
          )}

          {hasNoSearchResults && <div className="search-empty">No matching customers</div>}

          {invoiceForm.customerId && (
            <div className="selected-customer">
              <span>
                {invoiceForm.customerName || "Selected customer"} ({invoiceForm.accountNumber || "N/A"})
              </span>
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  setInvoiceForm(EMPTY_INVOICE_FORM);
                  customerSearch.reset();
                }}
              >
                Change
              </button>
            </div>
          )}
        </div>

        <div className="field">
          <Field label="Select plan">
            <select
              value={invoiceForm.planId}
              onChange={(e) => handleInvoicePlanChange(e.target.value)}
            >
              <option value="">Select plan</option>
              {plans.map((plan) => (
                <option key={plan._id} value={plan._id}>
                  {plan.name} - KES {Number(plan.price || 0).toFixed(2)}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="field">
          <Field label="Amount (optional override)">
            <input
              type="number"
              min="0"
              step="0.01"
              placeholder="Amount (optional override)"
              value={invoiceForm.amount}
              onChange={(e) => setInvoiceForm((prev) => ({ ...prev, amount: e.target.value }))}
            />
          </Field>
        </div>

        <div className="field">
          <Field label="Invoice due date">
            <input
              type="date"
              value={invoiceForm.dueDate}
              onChange={(e) => setInvoiceForm((prev) => ({ ...prev, dueDate: e.target.value }))}
            />
          </Field>
          <p className="help-text">Due date for collections and aging.</p>
        </div>

        <div className="field">
          <Field label="Service period start">
            <input
              type="date"
              value={invoiceForm.servicePeriodStart}
              onChange={(e) =>
                setInvoiceForm((prev) => ({ ...prev, servicePeriodStart: e.target.value }))
              }
            />
          </Field>
          <p className="help-text">Optional service period start.</p>
        </div>

        <div className="field">
          <Field label="Service period end">
            <input
              type="date"
              value={invoiceForm.servicePeriodEnd}
              onChange={(e) =>
                setInvoiceForm((prev) => ({ ...prev, servicePeriodEnd: e.target.value }))
              }
            />
          </Field>
          <p className="help-text">Optional service period end.</p>
        </div>

        <div className="field">
          <Field label="Billing reason">
            <select
              value={invoiceForm.billingReason}
              onChange={(e) =>
                setInvoiceForm((prev) => ({ ...prev, billingReason: e.target.value }))
              }
            >
              <option value="manual">Manual</option>
              <option value="renewal">Renewal</option>
              <option value="proration">Proration</option>
              <option value="adjustment">Adjustment</option>
              <option value="migration">Migration</option>
            </select>
          </Field>
        </div>

        <button type="submit" className="primary" disabled={invoiceSaving}>
          {invoiceSaving ? "Issuing..." : "Issue Invoice"}
        </button>
      </form>

      <div className="table-wrapper" tabIndex={0} role="region" aria-label="Billing records">
        <table className="data-table">
          <thead>
            <tr>
              <th>Invoice</th>
              <th>Customer</th>
              <th>Total</th>
              <th>Paid</th>
              <th>Credit</th>
              <th>Balance</th>
              <th>Status</th>
              <th>Dunning</th>
              <th>Due Date</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {invoices.map((inv) => (
              <tr key={inv._id} className={selectedInvoiceAuditId === inv._id ? "is-selected" : ""}>
                <td>{inv.invoiceNumber || inv._id}</td>
                <td>{inv.customerName || inv.customer?.name || "-"}</td>
                <td>{Number(inv.total ?? inv.amount ?? 0).toFixed(2)}</td>
                <td>{Number(inv.amountPaid ?? 0).toFixed(2)}</td>
                <td>{Number(inv.amountCredited ?? 0).toFixed(2)}</td>
                <td>{Number(inv.balanceDue ?? inv.amountDue ?? 0).toFixed(2)}</td>
                <td>{inv.status}</td>
                <td>{inv.dunningStage || "-"}</td>
                <td>{inv.dueDate ? new Date(inv.dueDate).toLocaleDateString() : "-"}</td>
                <td className="actions">
                  <button
                    type="button"
                    className="secondary table-action"
                    onClick={() => onInspectInvoice(inv._id)}
                  >
                    Inspect
                  </button>
                  {Number(inv.balanceDue ?? inv.amountDue ?? 0) > 0 && (
                    <button onClick={() => markInvoicePaid(inv._id)}>Settle</button>
                  )}
                  {!inv.generated && <button onClick={() => generateInvoice(inv._id)}>Generate</button>}
                  <button onClick={() => viewInvoicePDF(inv._id)}>View PDF</button>
                </td>
              </tr>
            ))}
            {invoices.length === 0 && (
              <tr>
                <td colSpan={10} style={{ textAlign: "center" }}>
                  No invoices yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <InvoiceAuditPanel
        audit={selectedInvoiceAudit}
        loading={invoiceAuditLoading}
        error={invoiceAuditError}
        onRefresh={onInspectInvoice}
        onClose={onCloseInvoiceAudit}
        onInspectPayment={onInspectPayment}
      />
    </>
  );
}
