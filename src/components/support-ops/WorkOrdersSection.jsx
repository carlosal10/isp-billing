import React from "react";
import { Field } from "../ui/Field";
import { CustomerSearchResults, SectionCard } from "../service-ops/ServiceOpsPrimitives";
import { formatDateTime, formatToken, statusBadge } from "./supportOpsUtils";

export function WorkOrdersSection({
  editingWorkOrderId,
  workOrderForm,
  onWorkOrderChange,
  onResetWorkOrderForm,
  onSubmitWorkOrder,
  loading,
  busyAction,
  assetOptions,
  ticketOptions,
  workOrderCustomerLoading,
  workOrderCustomerResults,
  onSelectWorkOrderCustomer,
  workOrders,
  onEditWorkOrder,
}) {
  return (
    <>
      <SectionCard
        title={editingWorkOrderId ? "Edit Work Order" : "Create Work Order"}
        subtitle="Dispatch installs, repairs, and maintenance jobs while keeping them tied back to support tickets."
        actions={
          editingWorkOrderId ? (
            <button type="button" className="secondary" onClick={onResetWorkOrderForm}>
              Cancel Edit
            </button>
          ) : null
        }
      >
        <form onSubmit={onSubmitWorkOrder} className="stacked-form" style={{ padding: 0 }}>
          <div className="field">
            <Field label="Work order summary">
              <input name="summary" value={workOrderForm.summary} onChange={onWorkOrderChange} placeholder="Work order summary" required />
            </Field>
          </div>
          <div className="field">
            <Field label="type">
              <select name="type" value={workOrderForm.type} onChange={onWorkOrderChange}>
                <option value="install">Install</option>
                <option value="repair">Repair</option>
                <option value="maintenance">Maintenance</option>
                <option value="pickup">Pickup</option>
                <option value="survey">Survey</option>
                <option value="other">Other</option>
              </select>
            </Field>
          </div>
          <div className="field">
            <Field label="priority">
              <select name="priority" value={workOrderForm.priority} onChange={onWorkOrderChange}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </Field>
          </div>
          <div className="field">
            <Field label="status">
              <select name="status" value={workOrderForm.status} onChange={onWorkOrderChange}>
                <option value="open">Open</option>
                <option value="scheduled">Scheduled</option>
                <option value="dispatched">Dispatched</option>
                <option value="in_progress">In Progress</option>
                <option value="completed">Completed</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </Field>
          </div>
          <div className="field" style={{ position: "relative", gridColumn: "span 2" }}>
            <Field label="Search customer by name or account number">
              <input
                name="customerQuery"
                value={workOrderForm.customerQuery}
                onChange={onWorkOrderChange}
                placeholder="Search customer by name or account number"
              />
            </Field>
            {workOrderCustomerLoading ? <div className="help-text">Searching...</div> : null}
            <CustomerSearchResults
              results={workOrderCustomerResults}
              onSelect={onSelectWorkOrderCustomer}
            />
          </div>
          <div className="field">
            <Field label="asset Id">
              <select name="assetId" value={workOrderForm.assetId} onChange={onWorkOrderChange}>
                <option value="">No asset linked</option>
                {assetOptions.map((asset) => (
                  <option key={asset._id} value={asset._id}>
                    {asset.assetTag} | {asset.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="field">
            <Field label="ticket Id">
              <select name="ticketId" value={workOrderForm.ticketId} onChange={onWorkOrderChange}>
                <option value="">No ticket linked</option>
                {ticketOptions.map((ticket) => (
                  <option key={ticket._id} value={ticket._id}>
                    {ticket.ticketNumber} | {ticket.title}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="field">
            <Field label="Technician name">
              <input name="technicianName" value={workOrderForm.technicianName} onChange={onWorkOrderChange} placeholder="Technician name" />
            </Field>
          </div>
          <div className="field">
            <Field label="Technician phone">
              <input name="technicianPhone" value={workOrderForm.technicianPhone} onChange={onWorkOrderChange} placeholder="Technician phone" />
            </Field>
          </div>
          <div className="field">
            <Field label="Site or area">
              <input name="site" value={workOrderForm.site} onChange={onWorkOrderChange} placeholder="Site or area" />
            </Field>
          </div>
          <div className="field">
            <Field label="scheduled For">
              <input type="datetime-local" name="scheduledFor" value={workOrderForm.scheduledFor} onChange={onWorkOrderChange} />
            </Field>
            <p className="help-text">Optional dispatch or appointment time.</p>
          </div>
          <div className="field" style={{ gridColumn: "span 3" }}>
            <Field label="Dispatch notes, parts used, or resolution details">
              <textarea
                name="resolutionNotes"
                value={workOrderForm.resolutionNotes}
                onChange={onWorkOrderChange}
                rows={3}
                placeholder="Dispatch notes, parts used, or resolution details"
              />
            </Field>
          </div>
          <button type="submit" className="primary" disabled={busyAction === "work-order:save"}>
            {busyAction === "work-order:save"
              ? "Saving..."
              : editingWorkOrderId
                ? "Update Work Order"
                : "Create Work Order"}
          </button>
        </form>
      </SectionCard>

      <SectionCard title="Work Orders" subtitle="Coordinate field dispatch, installs, repairs, and maintenance tasks.">
        <div className="table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Type</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Customer</th>
                <th>Schedule</th>
                <th>Linked Ticket</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {workOrders.length ? (
                workOrders.map((order) => {
                  const priorityBadge = statusBadge(order.priority);
                  const statusPill = statusBadge(order.status);
                  return (
                    <tr key={order._id}>
                      <td>
                        <strong>{order.orderNumber}</strong>
                        <div style={{ marginTop: 4, color: "#0f172a", fontSize: 13 }}>{order.summary}</div>
                        <div style={{ marginTop: 4, color: "#64748b", fontSize: 12 }}>
                          {order.technicianName || "No technician"} {order.site ? `| ${order.site}` : ""}
                        </div>
                      </td>
                      <td>{formatToken(order.type)}</td>
                      <td>
                        <span style={{ display: "inline-flex", padding: "4px 10px", borderRadius: 999, fontSize: 12, fontWeight: 700, ...priorityBadge }}>
                          {formatToken(order.priority)}
                        </span>
                      </td>
                      <td>
                        <span style={{ display: "inline-flex", padding: "4px 10px", borderRadius: 999, fontSize: 12, fontWeight: 700, ...statusPill }}>
                          {formatToken(order.status)}
                        </span>
                      </td>
                      <td>
                        {order.customer ? (
                          <>
                            <strong>{order.customer.name}</strong>
                            <div style={{ marginTop: 4, color: "#64748b", fontSize: 13 }}>{order.customer.accountNumber || "-"}</div>
                          </>
                        ) : (
                          "-"
                        )}
                      </td>
                      <td>{formatDateTime(order.scheduledFor)}</td>
                      <td>{order.ticket ? `${order.ticket.ticketNumber} | ${formatToken(order.ticket.status)}` : "-"}</td>
                      <td className="actions" style={{ textAlign: "right" }}>
                        <button type="button" className="secondary table-action" onClick={() => onEditWorkOrder(order)}>
                          Edit
                        </button>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={8} style={{ textAlign: "center" }}>
                    No work orders yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {loading ? (
          <div style={{ marginTop: 12, color: "#64748b", fontSize: 14 }}>
            Loading support operations data...
          </div>
        ) : null}
      </SectionCard>
    </>
  );
}
