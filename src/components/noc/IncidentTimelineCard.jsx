import React from "react";
import { SectionCard } from "../service-ops/ServiceOpsPrimitives";
import { formatDateTime, formatToken, statusBadge } from "./nocUtils";

export function IncidentTimelineCard({ incidents, onEditIncident }) {
  return (
    <SectionCard
      title="Incident Timeline"
      subtitle="Review outage response, maintenance schedules, and affected scope in one place."
    >
      <div className="table-wrapper">
        <table className="data-table">
          <thead>
            <tr>
              <th>Incident</th>
              <th>Kind</th>
              <th>Severity</th>
              <th>Status</th>
              <th>Site</th>
              <th>Impact</th>
              <th>Window</th>
              <th style={{ textAlign: "right" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {incidents.length ? (
              incidents.map((incident) => {
                const severityBadge = statusBadge(incident.severity);
                const statusPill = statusBadge(incident.status);
                return (
                  <tr key={incident._id}>
                    <td>
                      <strong>{incident.incidentNumber}</strong>
                      <div style={{ marginTop: 4, color: "#0f172a", fontSize: 13 }}>{incident.title}</div>
                      <div style={{ marginTop: 4, color: "#64748b", fontSize: 12 }}>
                        {incident.routerName || "No router named"}
                      </div>
                    </td>
                    <td>{formatToken(incident.kind)}</td>
                    <td>
                      <span
                        style={{
                          display: "inline-flex",
                          padding: "4px 10px",
                          borderRadius: 999,
                          fontSize: 12,
                          fontWeight: 700,
                          ...severityBadge,
                        }}
                      >
                        {formatToken(incident.severity)}
                      </span>
                    </td>
                    <td>
                      <span
                        style={{
                          display: "inline-flex",
                          padding: "4px 10px",
                          borderRadius: 999,
                          fontSize: 12,
                          fontWeight: 700,
                          ...statusPill,
                        }}
                      >
                        {formatToken(incident.status)}
                      </span>
                    </td>
                    <td>{incident.site || "-"}</td>
                    <td>
                      {incident.affectedCustomerCount || 0} customers
                      <div style={{ marginTop: 4, color: "#64748b", fontSize: 13 }}>
                        {incident.affectedAssetCount || 0} assets
                      </div>
                    </td>
                    <td>
                      <div style={{ color: "#0f172a", fontSize: 13 }}>
                        Start: {formatDateTime(incident.startedAt)}
                      </div>
                      <div style={{ marginTop: 4, color: "#64748b", fontSize: 13 }}>
                        End: {formatDateTime(incident.plannedEnd || incident.resolvedAt)}
                      </div>
                    </td>
                    <td className="actions" style={{ textAlign: "right" }}>
                      <button
                        type="button"
                        className="secondary table-action"
                        onClick={() => onEditIncident(incident)}
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={8} style={{ textAlign: "center" }}>
                  No incidents or maintenance windows yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}
