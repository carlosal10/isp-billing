import React, { useEffect, useMemo, useState } from "react";
import { api } from "../lib/apiClient";
import { useAuth } from "../context/AuthContext";
import { SummaryCard } from "../components/service-ops/ServiceOpsPrimitives";
import { SupportTicketsSection } from "../components/support-ops/SupportTicketsSection";
import { WorkOrdersSection } from "../components/support-ops/WorkOrdersSection";
import {
  EMPTY_TICKET_FORM,
  EMPTY_WORK_ORDER_FORM,
  ticketPayloadFromForm,
  ticketToFormValues,
  workOrderPayloadFromForm,
  workOrderToFormValues,
} from "../components/support-ops/supportOpsUtils";

async function fetchSupportSnapshot() {
  const [summaryRes, ticketsRes, workOrdersRes, assetsRes] = await Promise.all([
    api.get("/support/summary"),
    api.get("/support/tickets", { params: { limit: 200 } }),
    api.get("/support/work-orders", { params: { limit: 200 } }),
    api.get("/service-ops/assets"),
  ]);

  return {
    summary: summaryRes.data || {},
    tickets: Array.isArray(ticketsRes.data) ? ticketsRes.data : [],
    workOrders: Array.isArray(workOrdersRes.data) ? workOrdersRes.data : [],
    assets: Array.isArray(assetsRes.data) ? assetsRes.data : [],
  };
}

export default function SupportOperations() {
  const { role, status } = useAuth();
  const canManage = role === "owner" || role === "admin";

  const [summary, setSummary] = useState(null);
  const [tickets, setTickets] = useState([]);
  const [workOrders, setWorkOrders] = useState([]);
  const [assets, setAssets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busyAction, setBusyAction] = useState("");
  const [editingTicketId, setEditingTicketId] = useState("");
  const [editingWorkOrderId, setEditingWorkOrderId] = useState("");

  const [ticketForm, setTicketForm] = useState(EMPTY_TICKET_FORM);
  const [workOrderForm, setWorkOrderForm] = useState(EMPTY_WORK_ORDER_FORM);

  const [ticketCustomerResults, setTicketCustomerResults] = useState([]);
  const [ticketCustomerLoading, setTicketCustomerLoading] = useState(false);
  const [workOrderCustomerResults, setWorkOrderCustomerResults] = useState([]);
  const [workOrderCustomerLoading, setWorkOrderCustomerLoading] = useState(false);

  const assetOptions = useMemo(
    () => assets.filter((asset) => asset.status !== "retired"),
    [assets]
  );
  const ticketOptions = useMemo(
    () => tickets.filter((ticket) => ticket.status !== "closed"),
    [tickets]
  );

  const loadSnapshot = async (showLoading = false) => {
    if (showLoading) setLoading(true);
    try {
      const snapshot = await fetchSupportSnapshot();
      setSummary(snapshot.summary);
      setTickets(snapshot.tickets);
      setWorkOrders(snapshot.workOrders);
      setAssets(snapshot.assets);
      setError("");
    } catch (err) {
      console.error("Failed to load support operations snapshot:", err);
      setError(err?.message || "Failed to load support operations data");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (status !== "auth" || !canManage) return;
    loadSnapshot(true);
  }, [status, canManage]);

  useEffect(() => {
    if (!ticketForm.customerQuery.trim() || ticketForm.customerId) {
      setTicketCustomerResults([]);
      return undefined;
    }
    const timer = window.setTimeout(async () => {
      setTicketCustomerLoading(true);
      try {
        const { data } = await api.get("/customers/search", {
          params: { query: ticketForm.customerQuery.trim() },
        });
        setTicketCustomerResults(Array.isArray(data) ? data : []);
      } catch (err) {
        console.error("Ticket customer search failed:", err);
      } finally {
        setTicketCustomerLoading(false);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [ticketForm.customerId, ticketForm.customerQuery]);

  useEffect(() => {
    if (!workOrderForm.customerQuery.trim() || workOrderForm.customerId) {
      setWorkOrderCustomerResults([]);
      return undefined;
    }
    const timer = window.setTimeout(async () => {
      setWorkOrderCustomerLoading(true);
      try {
        const { data } = await api.get("/customers/search", {
          params: { query: workOrderForm.customerQuery.trim() },
        });
        setWorkOrderCustomerResults(Array.isArray(data) ? data : []);
      } catch (err) {
        console.error("Work order customer search failed:", err);
      } finally {
        setWorkOrderCustomerLoading(false);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [workOrderForm.customerId, workOrderForm.customerQuery]);

  const handleTicketChange = (event) => {
    const { name, value } = event.target;
    setTicketForm((current) => ({
      ...current,
      [name]: value,
      ...(name === "customerQuery" ? { customerId: "" } : {}),
    }));
  };

  const handleWorkOrderChange = (event) => {
    const { name, value } = event.target;
    setWorkOrderForm((current) => ({
      ...current,
      [name]: value,
      ...(name === "customerQuery" ? { customerId: "" } : {}),
    }));
  };

  const resetTicketForm = () => {
    setEditingTicketId("");
    setTicketForm(EMPTY_TICKET_FORM);
    setTicketCustomerResults([]);
  };

  const resetWorkOrderForm = () => {
    setEditingWorkOrderId("");
    setWorkOrderForm(EMPTY_WORK_ORDER_FORM);
    setWorkOrderCustomerResults([]);
  };

  const startTicketEdit = (ticket) => {
    setEditingTicketId(ticket._id);
    setTicketForm(ticketToFormValues(ticket));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const startWorkOrderEdit = (order) => {
    setEditingWorkOrderId(order._id);
    setWorkOrderForm(workOrderToFormValues(order));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const submitTicket = async (event) => {
    event.preventDefault();
    setBusyAction("ticket:save");
    setMessage("");
    setError("");
    try {
      const payload = ticketPayloadFromForm(ticketForm, Boolean(editingTicketId));
      if (editingTicketId) {
        await api.put(`/support/tickets/${editingTicketId}`, payload);
        setMessage("Support ticket updated.");
      } else {
        await api.post("/support/tickets", payload);
        setMessage("Support ticket created.");
      }
      resetTicketForm();
      await loadSnapshot(false);
    } catch (err) {
      setError(err?.message || "Failed to save support ticket");
    } finally {
      setBusyAction("");
    }
  };

  const submitWorkOrder = async (event) => {
    event.preventDefault();
    setBusyAction("work-order:save");
    setMessage("");
    setError("");
    try {
      const payload = workOrderPayloadFromForm(workOrderForm);
      if (editingWorkOrderId) {
        await api.put(`/support/work-orders/${editingWorkOrderId}`, payload);
        setMessage("Work order updated.");
      } else {
        await api.post("/support/work-orders", payload);
        setMessage("Work order created.");
      }
      resetWorkOrderForm();
      await loadSnapshot(false);
    } catch (err) {
      setError(err?.message || "Failed to save work order");
    } finally {
      setBusyAction("");
    }
  };

  if (status === "unknown") {
    return <div style={{ padding: 20 }}>Checking session...</div>;
  }
  if (status !== "auth") {
    return <div style={{ padding: 20 }}>Please log in to manage support and field operations.</div>;
  }
  if (!canManage) {
    return <div style={{ padding: 20 }}>Support operations are limited to tenant owners and admins.</div>;
  }

  return (
    <div
      style={{
        padding: 20,
        display: "grid",
        gap: 20,
        background: "linear-gradient(180deg, #f8fafc 0%, #eefbf6 100%)",
        minHeight: "100%",
      }}
    >
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
        <SummaryCard title="Open Tickets" value={summary?.openTickets ?? "-"} accent="#0f172a" hint={`${summary?.inProgressTickets ?? 0} in progress`} />
        <SummaryCard title="Overdue Tickets" value={summary?.overdueTickets ?? "-"} accent="#b91c1c" hint={`${summary?.waitingTickets ?? 0} waiting`} />
        <SummaryCard title="Active Work Orders" value={summary?.activeWorkOrders ?? "-"} accent="#1d4ed8" hint={`${summary?.scheduledWorkOrders ?? 0} scheduled`} />
        <SummaryCard title="Completed Today" value={summary?.completedWorkOrders ?? "-"} accent="#166534" hint={`${summary?.openWorkOrders ?? 0} still open`} />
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

      <SupportTicketsSection
        editingTicketId={editingTicketId}
        ticketForm={ticketForm}
        onTicketChange={handleTicketChange}
        onResetTicketForm={resetTicketForm}
        onSubmitTicket={submitTicket}
        onRefresh={() => loadSnapshot(false)}
        loading={loading}
        busyAction={busyAction}
        assetOptions={assetOptions}
        ticketCustomerLoading={ticketCustomerLoading}
        ticketCustomerResults={ticketCustomerResults}
        onSelectTicketCustomer={(customer) => {
          setTicketForm((current) => ({
            ...current,
            customerId: customer._id,
            customerQuery: `${customer.name} (${customer.accountNumber || "N/A"})`,
          }));
          setTicketCustomerResults([]);
        }}
        tickets={tickets}
        onEditTicket={startTicketEdit}
      />

      <WorkOrdersSection
        editingWorkOrderId={editingWorkOrderId}
        workOrderForm={workOrderForm}
        onWorkOrderChange={handleWorkOrderChange}
        onResetWorkOrderForm={resetWorkOrderForm}
        onSubmitWorkOrder={submitWorkOrder}
        loading={loading}
        busyAction={busyAction}
        assetOptions={assetOptions}
        ticketOptions={ticketOptions}
        workOrderCustomerLoading={workOrderCustomerLoading}
        workOrderCustomerResults={workOrderCustomerResults}
        onSelectWorkOrderCustomer={(customer) => {
          setWorkOrderForm((current) => ({
            ...current,
            customerId: customer._id,
            customerQuery: `${customer.name} (${customer.accountNumber || "N/A"})`,
          }));
          setWorkOrderCustomerResults([]);
        }}
        workOrders={workOrders}
        onEditWorkOrder={startWorkOrderEdit}
      />
    </div>
  );
}
