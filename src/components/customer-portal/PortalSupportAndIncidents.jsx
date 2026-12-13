import React from "react";
import { Field } from "../ui/Field";
import { SectionCard } from "../service-ops/ServiceOpsPrimitives";
import { badge, formatDateTime, formatToken } from "./portalUtils";

export function PortalSupportAndIncidents({
  tickets,
  incidents,
  assets,
  ticketForm,
  onChangeTicketForm,
  onSubmitTicket,
  busyAction,
}) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 20 }}>
      <SectionCard title="Support Tickets" subtitle="Review open requests and create a new support ticket.">
        <div className="table-wrapper" style={{ marginBottom: 16 }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Ticket</th>
                <th>Status</th>
                <th>Priority</th>
                <th>Opened</th>
              </tr>
            </thead>
            <tbody>
              {tickets.length ? (
                tickets.map((ticket) => (
                  <tr key={ticket._id}>
                    <td>
                      <strong>{ticket.ticketNumber}</strong>
                      <div style={{ marginTop: 4, color: "#0f172a", fontSize: 13 }}>{ticket.title}</div>
                    </td>
                    <td>
                      <span style={{ display: "inline-flex", padding: "4px 10px", borderRadius: 999, fontSize: 12, fontWeight: 700, ...badge(ticket.status) }}>
                        {formatToken(ticket.status)}
                      </span>
                    </td>
                    <td>{formatToken(ticket.priority)}</td>
                    <td>{formatDateTime(ticket.openedAt)}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={4} style={{ textAlign: "center" }}>
                    No support tickets yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <form onSubmit={onSubmitTicket} className="stacked-form" style={{ padding: 0 }}>
          <div className="field">
            <Field label="What do you need help with?">
              <input
                value={ticketForm.title}
                onChange={(event) => onChangeTicketForm((current) => ({ ...current, title: event.target.value }))}
                placeholder="What do you need help with?"
                required
              />
            </Field>
          </div>
          <div className="field">
            <Field label="Category (billing, outage, install, etc.)">
              <input
                value={ticketForm.category}
                onChange={(event) => onChangeTicketForm((current) => ({ ...current, category: event.target.value }))}
                placeholder="Category (billing, outage, install, etc.)"
              />
            </Field>
          </div>
          <div className="field">
            <Field label="Low">
              <select
                value={ticketForm.priority}
                onChange={(event) => onChangeTicketForm((current) => ({ ...current, priority: event.target.value }))}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </Field>
          </div>
          <div className="field">
            <Field label="No equipment selected">
              <select
                value={ticketForm.assetId}
                onChange={(event) => onChangeTicketForm((current) => ({ ...current, assetId: event.target.value }))}
              >
                <option value="">No equipment selected</option>
                {assets.map((asset) => (
                  <option key={asset._id} value={asset._id}>
                    {asset.assetTag} | {asset.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="field" style={{ gridColumn: "span 3" }}>
            <Field label="Describe the issue, what you have noticed, and when it started.">
              <textarea
                value={ticketForm.description}
                onChange={(event) => onChangeTicketForm((current) => ({ ...current, description: event.target.value }))}
                rows={3}
                placeholder="Describe the issue, what you have noticed, and when it started."
              />
            </Field>
          </div>
          <div className="field" style={{ gridColumn: "span 2" }}>
            <Field label="Optional extra note for the support team">
              <textarea
                value={ticketForm.note}
                onChange={(event) => onChangeTicketForm((current) => ({ ...current, note: event.target.value }))}
                rows={2}
                placeholder="Optional extra note for the support team"
              />
            </Field>
          </div>
          <button type="submit" className="primary" disabled={busyAction === "ticket:create"}>
            {busyAction === "ticket:create" ? "Submitting..." : "Submit Support Request"}
          </button>
        </form>
      </SectionCard>

      <SectionCard title="Network Incidents" subtitle="See active outages or maintenance affecting your service.">
        <div style={{ display: "grid", gap: 12 }}>
          {incidents.length ? (
            incidents.map((incident) => (
              <article
                key={incident._id}
                style={{
                  border: "1px solid #e2e8f0",
                  borderRadius: 16,
                  padding: 16,
                  background: "#f8fafc",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                  <div>
                    <strong>{incident.incidentNumber}</strong>
                    <div style={{ marginTop: 6, fontSize: 16, fontWeight: 700 }}>{incident.title}</div>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <span style={{ display: "inline-flex", padding: "4px 10px", borderRadius: 999, fontSize: 12, fontWeight: 700, ...badge(incident.severity) }}>
                      {formatToken(incident.severity)}
                    </span>
                    <span style={{ display: "inline-flex", padding: "4px 10px", borderRadius: 999, fontSize: 12, fontWeight: 700, ...badge(incident.status) }}>
                      {formatToken(incident.status)}
                    </span>
                  </div>
                </div>
                <p style={{ margin: "10px 0 0", color: "#475569", fontSize: 14 }}>
                  {incident.summary || "The network team is tracking this incident."}
                </p>
                <div style={{ marginTop: 10, color: "#64748b", fontSize: 13 }}>
                  {incident.site || "Unknown site"} | Started {formatDateTime(incident.startedAt)}
                </div>
              </article>
            ))
          ) : (
            <div style={{ color: "#475569", fontSize: 14 }}>
              No active incidents are currently affecting your account.
            </div>
          )}
        </div>
      </SectionCard>
    </div>
  );
}
