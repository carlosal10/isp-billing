import "./PaymentsModal.css";
import React, { useEffect, useRef, useState } from "react";
import { FaTimes } from "react-icons/fa";
import { api } from "../lib/apiClient";
import { useAuth } from "../context/AuthContext";
import { FinanceTab } from "./payments/FinanceTab";
import { InvoicesTab } from "./payments/InvoicesTab";
import { PaymentDialogs } from "./payments/PaymentDialogs";
import { PaymentsTab } from "./payments/PaymentsTab";
import { ReconciliationTab } from "./payments/ReconciliationTab";
import { getErrMsg } from "./payments/paymentFormatters";

export default function PaymentsModal({ isOpen = false, onClose, standalone = false }) {
  const visible = standalone || isOpen;
  const { role } = useAuth();
  const canOperateGatewayEvents =
    role === "owner" || role === "admin" || role === "platform-admin";
  const canViewFinance =
    role === "owner" || role === "admin" || role === "platform-admin";

  const [activeTab, setActiveTab] = useState("payments"); // "payments" | "invoices" | "finance" | "reconciliation"
  const [payments, setPayments] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [plans, setPlans] = useState([]);

  const [financeSummary, setFinanceSummary] = useState(null);
  const [financeAging, setFinanceAging] = useState({ buckets: {}, rows: [] });
  const [financeCredits, setFinanceCredits] = useState([]);
  const [financeLedger, setFinanceLedger] = useState([]);
  const [financeLoading, setFinanceLoading] = useState(false);
  const [financeError, setFinanceError] = useState("");

  const [selectedPaymentAuditId, setSelectedPaymentAuditId] = useState(null);
  const [selectedPaymentAudit, setSelectedPaymentAudit] = useState(null);
  const [paymentAuditLoading, setPaymentAuditLoading] = useState(false);
  const [paymentAuditError, setPaymentAuditError] = useState("");

  const [selectedInvoiceAuditId, setSelectedInvoiceAuditId] = useState(null);
  const [selectedInvoiceAudit, setSelectedInvoiceAudit] = useState(null);
  const [invoiceAuditLoading, setInvoiceAuditLoading] = useState(false);
  const [invoiceAuditError, setInvoiceAuditError] = useState("");

  const [runningPaymentActionId, setRunningPaymentActionId] = useState(null);
  const [lifecycle, setLifecycle] = useState(null);
  const [lifecycleReason, setLifecycleReason] = useState("");
  const [lifecycleError, setLifecycleError] = useState("");

  const [adjustToast, setAdjustToast] = useState(null);
  const toastTimerRef = useRef(null);

  const [editOpen, setEditOpen] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editPayment, setEditPayment] = useState(null);
  const [confirm, setConfirm] = useState({ open: false, id: null, loading: false, message: "" });

  const fetchPayments = async () => {
    try {
      const { data } = await api.get("/payments");
      setPayments(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("Failed to load payments:", err);
    }
  };

  const fetchInvoices = async () => {
    try {
      const { data } = await api.get("/invoices");
      setInvoices(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("Failed to load invoices:", err);
    }
  };

  const fetchPlans = async () => {
    try {
      const { data } = await api.get("/plans");
      setPlans(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("Failed to load plans:", err);
      setPlans([]);
    }
  };

  const openPaymentAudit = async (paymentId) => {
    if (!paymentId) return;
    setSelectedPaymentAuditId(paymentId);
    setPaymentAuditLoading(true);
    setPaymentAuditError("");
    try {
      const { data } = await api.get(`/payments/${paymentId}`);
      setSelectedPaymentAudit(data || null);
    } catch (err) {
      console.error("Failed to load payment detail:", err);
      setSelectedPaymentAudit(null);
      setPaymentAuditError(getErrMsg(err, "Failed to load payment detail"));
    } finally {
      setPaymentAuditLoading(false);
    }
  };

  const closePaymentAudit = () => {
    setSelectedPaymentAuditId(null);
    setSelectedPaymentAudit(null);
    setPaymentAuditError("");
  };

  const openInvoiceAudit = async (invoiceId) => {
    if (!invoiceId) return;
    setSelectedInvoiceAuditId(invoiceId);
    setInvoiceAuditLoading(true);
    setInvoiceAuditError("");
    try {
      const { data } = await api.get(`/invoices/${invoiceId}`);
      setSelectedInvoiceAudit(data || null);
    } catch (err) {
      console.error("Failed to load invoice detail:", err);
      setSelectedInvoiceAudit(null);
      setInvoiceAuditError(getErrMsg(err, "Failed to load invoice detail"));
    } finally {
      setInvoiceAuditLoading(false);
    }
  };

  const closeInvoiceAudit = () => {
    setSelectedInvoiceAuditId(null);
    setSelectedInvoiceAudit(null);
    setInvoiceAuditError("");
  };

  const refreshSelectedAudits = async () => {
    const requests = [];
    if (selectedPaymentAuditId) requests.push(openPaymentAudit(selectedPaymentAuditId));
    if (selectedInvoiceAuditId) requests.push(openInvoiceAudit(selectedInvoiceAuditId));
    if (requests.length > 0) await Promise.all(requests);
  };

  const fetchFinanceReports = async () => {
    if (!canViewFinance) return;
    setFinanceLoading(true);
    setFinanceError("");
    try {
      const [summaryRes, agingRes, creditsRes, ledgerRes] = await Promise.all([
        api.get("/finance/summary"),
        api.get("/finance/invoice-aging"),
        api.get("/finance/credits", { params: { onlyOpen: true, limit: 20 } }),
        api.get("/finance/ledger", { params: { limit: 20 } }),
      ]);
      setFinanceSummary(summaryRes.data || null);
      setFinanceAging(agingRes.data || { buckets: {}, rows: [] });
      setFinanceCredits(Array.isArray(creditsRes.data) ? creditsRes.data : []);
      setFinanceLedger(Array.isArray(ledgerRes.data) ? ledgerRes.data : []);
    } catch (err) {
      console.error("Failed to load finance reports:", err);
      setFinanceError(getErrMsg(err, "Failed to load finance reports"));
      setFinanceSummary(null);
      setFinanceAging({ buckets: {}, rows: [] });
      setFinanceCredits([]);
      setFinanceLedger([]);
    } finally {
      setFinanceLoading(false);
    }
  };

  const refreshAfterMutation = async ({ includePayments = true, includeInvoices = true } = {}) => {
    if (includePayments) await fetchPayments();
    if (includeInvoices) await fetchInvoices();
    if (canViewFinance) await fetchFinanceReports();
    await refreshSelectedAudits();
  };

  useEffect(() => {
    if (!visible) return;
    fetchPayments();
    fetchInvoices();
    fetchPlans();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  useEffect(() => {
    if (!visible || activeTab !== "finance" || !canViewFinance) return;
    fetchFinanceReports();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, activeTab, canViewFinance]);

  useEffect(() => {
    if (!adjustToast) return undefined;
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setAdjustToast(null), 2500);
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, [adjustToast]);

  const openEdit = (p) => {
    setEditPayment({
      _id: p._id,
      transactionId: p.transactionId || "",
      amount: p.amount ?? "",
      method: p.method || "manual",
      notes: p.notes || "",
      status: p.status || "Validated",
      validatedAt: "",
      backdateTo: "",
      expiryDate: "",
      extendDays: "",
    });
    setEditOpen(true);
  };

  const saveEdit = async (e) => {
    e.preventDefault();
    if (!editPayment?._id) return;
    setEditSaving(true);
    try {
      await api.put(`/payments/${editPayment._id}`, {
        transactionId: String(editPayment.transactionId || "").trim(),
        amount: editPayment.amount === "" ? undefined : Number(editPayment.amount),
        method: editPayment.method || "manual",
        notes: editPayment.notes || undefined,
        status: editPayment.status || undefined,
        validatedAt: editPayment.validatedAt ? new Date(editPayment.validatedAt).toISOString() : undefined,
        backdateTo: editPayment.backdateTo || undefined,
        expiryDate: editPayment.expiryDate || undefined,
        extendDays: editPayment.extendDays !== "" ? Number(editPayment.extendDays) : undefined,
      });

      await refreshAfterMutation();
      setEditOpen(false);
      setEditPayment(null);
    } catch (err) {
      alert(getErrMsg(err, "Failed to save changes"));
    } finally {
      setEditSaving(false);
    }
  };

  const askDelete = (id) => {
    setConfirm({
      open: true,
      id,
      loading: false,
      message:
        "Deleting a validated payment may impact invoices, balances, and renewal history. Proceed?",
    });
  };

  const doDelete = async () => {
    if (!confirm.id) return;
    setConfirm((s) => ({ ...s, loading: true }));
    try {
      await api.delete(`/payments/${confirm.id}`);
      setPayments((list) => list.filter((p) => p._id !== confirm.id));
      if (selectedPaymentAuditId === confirm.id) {
        closePaymentAudit();
      }
      setConfirm({ open: false, id: null, loading: false, message: "" });
      await refreshAfterMutation({ includePayments: false, includeInvoices: true });
    } catch (err) {
      alert(getErrMsg(err, "Failed to delete payment"));
      setConfirm((s) => ({ ...s, loading: false }));
    }
  };

  const runPaymentLifecycleAction = (payment, action) => {
    setLifecycle({ payment, action });
    setLifecycleReason("");
    setLifecycleError("");
  };

  const confirmPaymentLifecycleAction = async (event) => {
    event.preventDefault();
    const { payment, action } = lifecycle;
    if (!payment?._id) return;
    const actionLabel =
      action === "refund" ? "refund" : action === "reverse" ? "reverse" : "chargeback";
    setRunningPaymentActionId(`${action}:${payment._id}`);
    try {
      await api.post(`/payments/${payment._id}/${action}`, {
        reason: lifecycleReason.trim() || undefined,
      });
      await refreshAfterMutation();
      setLifecycle(null);
    } catch (err) {
      setLifecycleError(getErrMsg(err, `Failed to ${actionLabel} payment`));
    } finally {
      setRunningPaymentActionId(null);
    }
  };

  const handleInspectInvoiceFromPayment = async (invoiceId) => {
    setActiveTab("invoices");
    await openInvoiceAudit(invoiceId);
  };

  const handleInspectPaymentFromInvoice = async (paymentId) => {
    setActiveTab("payments");
    await openPaymentAudit(paymentId);
  };

  if (!visible) return null;

  const content = (
    <div className={`modal-content large ${standalone ? "tool-page-card" : "dialog-surface"}`}>
      {!standalone ? (
        <span className="close" onClick={onClose} role="button" aria-label="Close">
          <FaTimes />
        </span>
      ) : null}

      {standalone && (
        <header className="workspace-header">
          <div>
            <span className="eyebrow">BILLING OPERATIONS</span>
            <h1>Billing workspace</h1>
            <p>Manage customer payments, issue invoices, and review financial activity.</p>
          </div>
        </header>
      )}

      <div className="tabs">
        <button className={activeTab === "payments" ? "active" : ""} onClick={() => setActiveTab("payments")}>
          Payments
        </button>
        <button className={activeTab === "invoices" ? "active" : ""} onClick={() => setActiveTab("invoices")}>
          Invoices
        </button>
        <button className={activeTab === "finance" ? "active" : ""} onClick={() => setActiveTab("finance")}>
          Finance
        </button>
        <button
          className={activeTab === "reconciliation" ? "active" : ""}
          onClick={() => setActiveTab("reconciliation")}
        >
          Reconciliation
        </button>
      </div>

      {activeTab === "payments" && (
        <PaymentsTab
          payments={payments}
          selectedPaymentAuditId={selectedPaymentAuditId}
          selectedPaymentAudit={selectedPaymentAudit}
          paymentAuditLoading={paymentAuditLoading}
          paymentAuditError={paymentAuditError}
          runningPaymentActionId={runningPaymentActionId}
          adjustToast={adjustToast}
          onShowToast={setAdjustToast}
          onInspectPayment={openPaymentAudit}
          onClosePaymentAudit={closePaymentAudit}
          onInspectInvoice={handleInspectInvoiceFromPayment}
          onLifecycleAction={runPaymentLifecycleAction}
          onEditPayment={openEdit}
          onDeletePayment={askDelete}
          onPaymentsMutated={({ includeInvoices = true } = {}) =>
            refreshAfterMutation({ includePayments: true, includeInvoices })
          }
        />
      )}

      {activeTab === "invoices" && (
        <InvoicesTab
          invoices={invoices}
          plans={plans}
          selectedInvoiceAuditId={selectedInvoiceAuditId}
          selectedInvoiceAudit={selectedInvoiceAudit}
          invoiceAuditLoading={invoiceAuditLoading}
          invoiceAuditError={invoiceAuditError}
          onInspectInvoice={openInvoiceAudit}
          onCloseInvoiceAudit={closeInvoiceAudit}
          onInspectPayment={handleInspectPaymentFromInvoice}
          onShowToast={setAdjustToast}
          onInvoicesMutated={({ includePayments = false } = {}) =>
            refreshAfterMutation({ includePayments, includeInvoices: true })
          }
        />
      )}

      {activeTab === "finance" && (
        <FinanceTab
          canViewFinance={canViewFinance}
          financeLoading={financeLoading}
          financeError={financeError}
          financeSummary={financeSummary}
          financeAging={financeAging}
          financeCredits={financeCredits}
          financeLedger={financeLedger}
          onRefresh={fetchFinanceReports}
        />
      )}

      {activeTab === "reconciliation" && (
        <ReconciliationTab canOperateGatewayEvents={canOperateGatewayEvents} />
      )}

      <PaymentDialogs
        editOpen={editOpen}
        editPayment={editPayment}
        editSaving={editSaving}
        onChangeEditPayment={setEditPayment}
        onCloseEdit={() => setEditOpen(false)}
        onSaveEdit={saveEdit}
        lifecycle={lifecycle}
        lifecycleReason={lifecycleReason}
        lifecycleError={lifecycleError}
        runningPaymentActionId={runningPaymentActionId}
        onChangeLifecycleReason={setLifecycleReason}
        onCloseLifecycle={() => setLifecycle(null)}
        onConfirmLifecycle={confirmPaymentLifecycleAction}
        confirm={confirm}
        onCloseConfirm={() => setConfirm({ open: false, id: null, loading: false, message: "" })}
        onConfirmDelete={doDelete}
      />
    </div>
  );

  return standalone ? (
    <section className="tool-page-shell">{content}</section>
  ) : (
    <div className="modal-overlay">{content}</div>
  );
}
