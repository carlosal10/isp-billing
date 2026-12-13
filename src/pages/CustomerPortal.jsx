import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { portalApi } from "../lib/apiClient";
import { SummaryCard } from "../components/service-ops/ServiceOpsPrimitives";
import { PortalAccountSection } from "../components/customer-portal/PortalAccountSection";
import { PortalBillingSection } from "../components/customer-portal/PortalBillingSection";
import { PortalSupportAndIncidents } from "../components/customer-portal/PortalSupportAndIncidents";
import {
  EMPTY_PAYMENT_FORM,
  EMPTY_PIN_FORM,
  EMPTY_TICKET_FORM,
  formatMoney,
  formatToken,
} from "../components/customer-portal/portalUtils";

async function fetchPortalSnapshot() {
  const [overviewRes, invoicesRes, paymentsRes, ticketsRes, incidentsRes] = await Promise.all([
    portalApi.get("/overview"),
    portalApi.get("/invoices", { params: { limit: 12 } }),
    portalApi.get("/payments", { params: { limit: 12 } }),
    portalApi.get("/tickets", { params: { limit: 12 } }),
    portalApi.get("/incidents", { params: { limit: 12 } }),
  ]);

  return {
    overview: overviewRes.data || {},
    invoices: Array.isArray(invoicesRes.data) ? invoicesRes.data : [],
    payments: Array.isArray(paymentsRes.data) ? paymentsRes.data : [],
    tickets: Array.isArray(ticketsRes.data) ? ticketsRes.data : [],
    incidents: Array.isArray(incidentsRes.data) ? incidentsRes.data : [],
  };
}

export default function CustomerPortal() {
  const navigate = useNavigate();
  const { logout, status, user } = useAuth();

  const [overview, setOverview] = useState(null);
  const [invoices, setInvoices] = useState([]);
  const [payments, setPayments] = useState([]);
  const [tickets, setTickets] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [paymentForm, setPaymentForm] = useState(EMPTY_PAYMENT_FORM);
  const [pendingPayment, setPendingPayment] = useState(null);
  const [pinForm, setPinForm] = useState(EMPTY_PIN_FORM);
  const [ticketForm, setTicketForm] = useState(EMPTY_TICKET_FORM);

  const assets = useMemo(() => overview?.network?.assets || [], [overview]);
  const payableInvoices = useMemo(
    () => invoices.filter((invoice) => Number(invoice.balanceDue || 0) > 0),
    [invoices]
  );

  const loadSnapshot = async (showLoading = false) => {
    if (showLoading) setLoading(true);
    try {
      const snapshot = await fetchPortalSnapshot();
      setOverview(snapshot.overview);
      setInvoices(snapshot.invoices);
      setPayments(snapshot.payments);
      setTickets(snapshot.tickets);
      setIncidents(snapshot.incidents);
      setError("");
      setPaymentForm((current) => ({
        ...current,
        phone: current.phone || snapshot.overview?.customer?.phone || "",
        invoiceId:
          current.invoiceId ||
          snapshot.invoices.find((invoice) => Number(invoice.balanceDue || 0) > 0)?._id ||
          "",
      }));
    } catch (err) {
      console.error("Failed to load customer portal:", err);
      setError(err?.message || "Failed to load customer portal");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (status !== "auth") return;
    loadSnapshot(true);
  }, [status]);

  const handleLogout = async () => {
    await logout();
    navigate("/login?mode=customer", { replace: true });
  };

  const submitTicket = async (event) => {
    event.preventDefault();
    setBusyAction("ticket:create");
    setMessage("");
    setError("");
    try {
      await portalApi.post("/tickets", {
        title: ticketForm.title,
        category: ticketForm.category || undefined,
        priority: ticketForm.priority,
        assetId: ticketForm.assetId || undefined,
        description: ticketForm.description || undefined,
        note: ticketForm.note || undefined,
      });
      setTicketForm(EMPTY_TICKET_FORM);
      setMessage("Support request submitted.");
      await loadSnapshot(false);
    } catch (err) {
      setError(err?.message || "Failed to submit support request");
    } finally {
      setBusyAction("");
    }
  };

  const startInvoicePayment = (invoice) => {
    setPaymentForm((current) => ({
      ...current,
      invoiceId: invoice?._id || current.invoiceId,
      phone: current.phone || overview?.customer?.phone || "",
    }));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const submitMpesaPayment = async (event) => {
    event.preventDefault();
    if (!paymentForm.invoiceId) {
      setError("Choose an invoice before starting payment.");
      return;
    }
    setBusyAction("payment:stk");
    setMessage("");
    setError("");
    try {
      const { data } = await portalApi.post("/payments/mpesa/stk", {
        invoiceId: paymentForm.invoiceId,
        phone: paymentForm.phone || undefined,
      });
      setPendingPayment({
        paymentId: data.paymentId,
        invoiceId: data.invoiceId,
        amount: data.amount,
        status: "Pending",
      });
      setMessage(data.customerMessage || "STK push sent. Complete the prompt on your phone.");
      await loadSnapshot(false);
    } catch (err) {
      setError(err?.message || "Failed to start M-Pesa payment");
    } finally {
      setBusyAction("");
    }
  };

  const checkPendingPayment = async () => {
    if (!pendingPayment?.paymentId) return;
    setBusyAction("payment:status");
    setError("");
    try {
      const { data } = await portalApi.get(`/payments/${pendingPayment.paymentId}/status`);
      setPendingPayment((current) => ({
        ...(current || {}),
        status: data.status,
        transactionId: data.transactionId || null,
      }));
      setMessage(`Payment status: ${formatToken(data.status)}`);
      await loadSnapshot(false);
    } catch (err) {
      setError(err?.message || "Failed to check payment status");
    } finally {
      setBusyAction("");
    }
  };

  const submitPin = async (event) => {
    event.preventDefault();
    setBusyAction("security:pin");
    setMessage("");
    setError("");
    try {
      await portalApi.post("/security/pin", {
        currentPin: pinForm.currentPin || undefined,
        newPin: pinForm.newPin,
      });
      setPinForm(EMPTY_PIN_FORM);
      setMessage("Portal PIN updated.");
      await loadSnapshot(false);
    } catch (err) {
      setError(err?.message || "Failed to update portal PIN");
    } finally {
      setBusyAction("");
    }
  };

  if (status === "unknown") {
    return <div style={{ padding: 24 }}>Checking customer portal session...</div>;
  }
  if (status !== "auth") {
    return <div style={{ padding: 24 }}>Please sign in to access the customer portal.</div>;
  }

  return (
    <div
      style={{
        minHeight: "100vh",
        background:
          "radial-gradient(1000px 300px at 100% -10%, rgba(14,165,233,.12), transparent 60%)," +
          "radial-gradient(700px 260px at 0% 0%, rgba(16,185,129,.10), transparent 60%)," +
          "linear-gradient(180deg, #f8fafc 0%, #eef6ff 100%)",
        padding: 20,
      }}
    >
      <div style={{ maxWidth: 1180, margin: "0 auto", display: "grid", gap: 20 }}>
        <header
          style={{
            background: "#0f172a",
            color: "#fff",
            borderRadius: 24,
            padding: 24,
            boxShadow: "0 18px 40px rgba(15, 23, 42, 0.18)",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              gap: 20,
              flexWrap: "wrap",
            }}
          >
            <div>
              <div style={{ color: "#93c5fd", fontSize: 13, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase" }}>
                {overview?.tenant?.name || user?.tenantName || "Customer Portal"}
              </div>
              <h1 style={{ margin: "10px 0 6px", fontSize: 32 }}>
                {overview?.customer?.name || user?.displayName || "Customer"}
              </h1>
              <p style={{ margin: 0, color: "#cbd5e1", maxWidth: 720 }}>
                Account {overview?.customer?.accountNumber || user?.accountNumber || "-"} |{" "}
                {overview?.customer?.plan?.name || "No active plan"} | Service status{" "}
                {formatToken(overview?.customer?.status || "unknown")}
              </p>
            </div>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button type="button" className="secondary" onClick={() => loadSnapshot(false)} disabled={loading}>
                {loading ? "Refreshing..." : "Refresh"}
              </button>
              <button type="button" className="secondary" onClick={handleLogout}>
                Logout
              </button>
            </div>
          </div>
        </header>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
          <SummaryCard
            title="Outstanding Balance"
            value={overview ? formatMoney(overview.balances?.outstandingBalance || 0) : "-"}
            accent="#0f172a"
            hint={`${overview?.balances?.openInvoiceCount || 0} open invoices`}
          />
          <SummaryCard
            title="Open Tickets"
            value={overview?.support?.openTickets ?? "-"}
            accent="#1d4ed8"
            hint="Support requests awaiting closure"
          />
          <SummaryCard
            title="Active Incidents"
            value={overview?.network?.activeIncidents ?? "-"}
            accent="#b45309"
            hint="Current outages or maintenance affecting you"
          />
          <SummaryCard
            title="Assigned Equipment"
            value={overview?.network?.assignedAssets ?? "-"}
            accent="#166534"
            hint={overview?.customer?.connectionType ? formatToken(overview.customer.connectionType) : "Service assets"}
          />
        </div>

        {error ? (
          <div className="msg-err" role="alert">
            {error}
          </div>
        ) : null}
        {message ? (
          <div className="msg-ok" role="status">
            {message}
          </div>
        ) : null}

        <PortalAccountSection
          overview={overview}
          pinForm={pinForm}
          onChangePinForm={setPinForm}
          onSubmitPin={submitPin}
          busyAction={busyAction}
        />

        <PortalBillingSection
          payableInvoices={payableInvoices}
          invoices={invoices}
          payments={payments}
          paymentForm={paymentForm}
          onChangePaymentForm={setPaymentForm}
          pendingPayment={pendingPayment}
          busyAction={busyAction}
          onSubmitMpesaPayment={submitMpesaPayment}
          onCheckPendingPayment={checkPendingPayment}
          onStartInvoicePayment={startInvoicePayment}
        />

        <PortalSupportAndIncidents
          tickets={tickets}
          incidents={incidents}
          assets={assets}
          ticketForm={ticketForm}
          onChangeTicketForm={setTicketForm}
          onSubmitTicket={submitTicket}
          busyAction={busyAction}
        />
      </div>
    </div>
  );
}
