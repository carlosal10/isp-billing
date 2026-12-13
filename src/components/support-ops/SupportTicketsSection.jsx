import React from "react";
import { Field } from "../ui/Field";
import { CustomerSearchResults, SectionCard } from "../service-ops/ServiceOpsPrimitives";
import { formatDateTime, formatToken, statusBadge } from "./supportOpsUtils";

export function SupportTicketsSection({
  editingTicketId,
  ticketForm,
  onTicketChange,
  onResetTicketForm,
  onSubmitTicket,
  onRefresh,
  loading,
  busyAction,
  assetOptions,
  ticketCustomerLoading,
  ticketCustomerResults,
  onSelectTicketCustomer,
  tickets,
  onEditTicket,
}) {
  return (
    <>
      <SectionCard
        title={editingTicketId ? "Edit Support Ticket" : "Create Support Ticket"}
        subtitle="Capture customer issues, assign owners, and keep an SLA-backed record of support activity."
        actions={
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            {editingTicketId ? (
              <button type="button" className="secondary" onClick={onResetTicketForm}>
                Cancel Edit
              </button>
            ) : null}
            <button type="button" className="secondary" onClick={onRefresh} disabled={loading}>
              {loading ? "Refreshing..." : "Refresh"}
            </button>
          </div>
        }
      >
        <form onSubmit={onSubmitTicket} className="stacked-form" style={{ padding: 0 }}>
          <div className="field">
            <Field label="Ticket title">
              <input name="title" value={ticketForm.title} onChange={onTicketChange} placeholder="Ticket title" required />
            </Field>
          </div>
          <div className="field">
            <Field label="priority">
              <select name="priority" value={ticketForm.priority} onChange={onTicketChange}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </Field>
          </div>
          <div className="field">
            <Field label="status">
              <select name="status" value={ticketForm.status} onChange={onTicketChange}>
                <option value="open">Open</option>
                <option value="in_progress">In Progress</option>
                <option value="waiting">Waiting</option>
                <option value="resolved">Resolved</option>
                <option value="closed">Closed</option>
              </select>
            </Field>
          </div>
          <div className="field">
            <Field label="channel">
              <select name="channel" value={ticketForm.channel} onChange={onTicketChange}>
                <option value="internal">Internal</option>
                <option value="phone">Phone</option>
                <option value="email">Email</option>
                <option value="walk-in">Walk-In</option>
                <option value="portal">Portal</option>
              </select>
            </Field>
          </div>
          <div className="field">
            <Field label="Category">
              <input name="category" value={ticketForm.category} onChange={onTicketChange} placeholder="Category" />
            </Field>
          </div>
          <div className="field">
            <Field label="Assignee name">
              <input name="assigneeName" value={ticketForm.assigneeName} onChange={onTicketChange} placeholder="Assignee name" />
            </Field>
          </div>
          <div className="field">
            <Field label="Assignee email">
              <input name="assigneeEmail" value={ticketForm.assigneeEmail} onChange={onTicketChange} placeholder="Assignee email" />
            </Field>
          </div>
          <div className="field">
            <Field label="Tags (comma separated)">
              <input name="tags" value={ticketForm.tags} onChange={onTicketChange} placeholder="Tags (comma separated)" />
            </Field>
          </div>
          <div className="field" style={{ position: "relative", gridColumn: "span 2" }}>
            <Field label="Search customer by name or account number">
              <input
                name="customerQuery"
                value={ticketForm.customerQuery}
                onChange={onTicketChange}
                placeholder="Search customer by name or account number"
              />
            </Field>
            {ticketCustomerLoading ? <div className="help-text">Searching...</div> : null}
            <CustomerSearchResults
              results={ticketCustomerResults}
              onSelect={onSelectTicketCustomer}
            />
          </div>
          <div className="field">
            <Field label="asset Id">
              <select name="assetId" value={ticketForm.assetId} onChange={onTicketChange}>
                <option value="">No asset linked</option>
                {assetOptions.map((asset) => (
                  <option key={asset._id} value={asset._id}>
                    {asset.assetTag} | {asset.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="field" style={{ gridColumn: "span 3" }}>
            <Field label="Describe the issue, symptoms, or customer request">
              <textarea
                name="description"
                value={ticketForm.description}
                onChange={onTicketChange}
                rows={3}
                placeholder="Describe the issue, symptoms, or customer request"
              />
            </Field>
          </div>
          <div className="field" style={{ gridColumn: "span 2" }}>
            <Field label="note">
              <textarea
                name="note"
                value={ticketForm.note}
                onChange={onTicketChange}
                rows={2}
                placeholder={editingTicketId ? "Add an internal note for this update" : "Optional opening note"}
              />
            </Field>
          </div>
          <button type="submit" className="primary" disabled={busyAction === "ticket:save"}>
            {busyAction === "ticket:save"
              ? "Saving..."
              : editingTicketId
                ? "Update Ticket"
                : "Create Ticket"}
          </button>
        </form>
      </SectionCard>

      <SectionCard title="Support Tickets" subtitle="Track customer-facing issues, SLA deadlines, and linked work orders.">
        <div className="table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Ticket</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Customer</th>
                <th>Asset</th>
                <th>SLA</th>
                <th>Work Order</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {tickets.length ? (
                tickets.map((ticket) => {
                  const priorityBadge = statusBadge(ticket.priority);
                  const statusPill = statusBadge(ticket.status);
                  return (
                    <tr key={ticket._id}>
                      <td>
                        <strong>{ticket.ticketNumber}</strong>
                        <div style={{ marginTop: 4, color: "#0f172a", fontSize: 13 }}>{ticket.title}</div>
                        <div style={{ marginTop: 4, color: "#64748b", fontSize: 12 }}>{formatToken(ticket.channel)}</div>
                      </td>
                      <td>
                        <span style={{ display: "inline-flex", padding: "4px 10px", borderRadius: 999, fontSize: 12, fontWeight: 700, ...priorityBadge }}>
                          {formatToken(ticket.priority)}
                        </span>
                      </td>
                      <td>
                        <span style={{ display: "inline-flex", padding: "4px 10px", borderRadius: 999, fontSize: 12, fontWeight: 700, ...statusPill }}>
                          {formatToken(ticket.status)}
                        </span>
                      </td>
                      <td>
                        {ticket.customer ? (
                          <>
                            <strong>{ticket.customer.name}</strong>
                            <div style={{ marginTop: 4, color: "#64748b", fontSize: 13 }}>{ticket.customer.accountNumber || "-"}</div>
                          </>
                        ) : (
                          "-"
                        )}
                      </td>
                      <td>{ticket.asset ? `${ticket.asset.assetTag} | ${ticket.asset.name || "-"}` : "-"}</td>
                      <td>
                        <div style={{ color: "#0f172a", fontSize: 13 }}>
                          Response: {formatDateTime(ticket.firstResponseDueAt)}
                        </div>
                        <div style={{ marginTop: 4, color: "#64748b", fontSize: 13 }}>
                          Resolve: {formatDateTime(ticket.resolutionDueAt)}
                        </div>
                      </td>
                      <td>{ticket.workOrder ? `${ticket.workOrder.orderNumber} | ${formatToken(ticket.workOrder.status)}` : "-"}</td>
                      <td className="actions" style={{ textAlign: "right" }}>
                        <button type="button" className="secondary table-action" onClick={() => onEditTicket(ticket)}>
                          Edit
                        </button>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={8} style={{ textAlign: "center" }}>
                    No support tickets yet.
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
