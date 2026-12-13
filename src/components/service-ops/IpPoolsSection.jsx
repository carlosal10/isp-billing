import React from "react";
import { Field } from "../ui/Field";
import { CustomerSearchResults, SectionCard } from "./ServiceOpsPrimitives";
import { formatDateTime, formatToken, poolDescriptor, statusBadge } from "./serviceOpsUtils";

export function IpPoolsSection({
  pools,
  activePoolOptions,
  assetOptions,
  assignments,
  activeAssignments,
  loading,
  busyAction,
  poolForm,
  onPoolChange,
  onSubmitPool,
  ipForm,
  onIpFormChange,
  onSelectPoolForAllocation,
  onSubmitIpAllocation,
  onReleaseAssignment,
  ipCustomerLoading,
  ipCustomerResults,
  onSelectIpCustomer,
}) {
  return (
    <>
      <SectionCard
        title="IP Pools"
        subtitle="Manage static, management, and infrastructure address pools."
      >
        <form onSubmit={onSubmitPool} className="stacked-form" style={{ padding: 0, marginBottom: 18 }}>
          <div className="field">
            <Field label="Pool name">
              <input name="name" value={poolForm.name} onChange={onPoolChange} placeholder="Pool name" required />
            </Field>
          </div>
          <div className="field">
            <Field label="CIDR (e.g. 192.168.20.0/24)">
              <input name="cidr" value={poolForm.cidr} onChange={onPoolChange} placeholder="CIDR (e.g. 192.168.20.0/24)" required />
            </Field>
          </div>
          <div className="field">
            <Field label="kind">
              <select name="kind" value={poolForm.kind} onChange={onPoolChange}>
                <option value="static">Static WAN</option>
                <option value="management">Management</option>
                <option value="infrastructure">Infrastructure</option>
                <option value="pppoe">PPPoE</option>
                <option value="hotspot">Hotspot</option>
                <option value="loopback">Loopback</option>
                <option value="other">Other</option>
              </select>
            </Field>
          </div>
          <div className="field">
            <Field label="Gateway IP">
              <input name="gateway" value={poolForm.gateway} onChange={onPoolChange} placeholder="Gateway IP" />
            </Field>
          </div>
          <div className="field">
            <Field label="DNS servers (comma separated)">
              <input name="dnsServers" value={poolForm.dnsServers} onChange={onPoolChange} placeholder="DNS servers (comma separated)" />
            </Field>
          </div>
          <div className="field">
            <Field label="VLAN ID">
              <input name="vlanId" type="number" value={poolForm.vlanId} onChange={onPoolChange} placeholder="VLAN ID" />
            </Field>
          </div>
          <div className="field">
            <Field label="Site">
              <input name="site" value={poolForm.site} onChange={onPoolChange} placeholder="Site" />
            </Field>
          </div>
          <div className="field">
            <Field label="status">
              <select name="status" value={poolForm.status} onChange={onPoolChange}>
                <option value="active">Active</option>
                <option value="disabled">Disabled</option>
              </select>
            </Field>
          </div>
          <div className="field" style={{ gridColumn: "span 2" }}>
            <Field label="Notes">
              <input name="notes" value={poolForm.notes} onChange={onPoolChange} placeholder="Notes" />
            </Field>
          </div>
          <button type="submit" className="primary" disabled={busyAction === "pool:create"}>
            {busyAction === "pool:create" ? "Saving..." : "Add Pool"}
          </button>
        </form>

        <div className="table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Pool</th>
                <th>Kind</th>
                <th>Gateway</th>
                <th>Status</th>
                <th>Usage</th>
                <th>Site</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {pools.length ? (
                pools.map((pool) => {
                  const badge = statusBadge(pool.status);
                  return (
                    <tr key={pool._id}>
                      <td>
                        <strong>{pool.name}</strong>
                        <div style={{ marginTop: 4, color: "#64748b", fontSize: 13 }}>{poolDescriptor(pool)}</div>
                      </td>
                      <td>{formatToken(pool.kind)}</td>
                      <td>{pool.gateway || "-"}</td>
                      <td>
                        <span
                          style={{
                            display: "inline-flex",
                            padding: "4px 10px",
                            borderRadius: 999,
                            fontSize: 12,
                            fontWeight: 700,
                            ...badge,
                          }}
                        >
                          {formatToken(pool.status)}
                        </span>
                      </td>
                      <td>
                        {pool.usage
                          ? `${pool.usage.allocatedCount + pool.usage.reservedCount}/${pool.usage.usableHostCount} used | ${pool.usage.freeCount} free`
                          : "-"}
                      </td>
                      <td>{pool.site || "-"}</td>
                      <td className="actions" style={{ textAlign: "right" }}>
                        <button
                          type="button"
                          className="secondary table-action"
                          onClick={() => onSelectPoolForAllocation(pool._id)}
                        >
                          Allocate
                        </button>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center" }}>
                    No IP pools yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </SectionCard>

      <SectionCard
        title="IP Allocation"
        subtitle="Allocate addresses to customer WANs, device management interfaces, or reserve them for infrastructure."
      >
        <form onSubmit={onSubmitIpAllocation} className="stacked-form" style={{ padding: 0 }}>
          <div className="field">
            <Field label="pool Id">
              <select name="poolId" value={ipForm.poolId} onChange={onIpFormChange}>
                <option value="">Choose pool</option>
                {activePoolOptions.map((pool) => (
                  <option key={pool._id} value={pool._id}>
                    {pool.name} | {poolDescriptor(pool)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="field">
            <Field label="purpose">
              <select name="purpose" value={ipForm.purpose} onChange={onIpFormChange}>
                <option value="customer-wan">Customer WAN</option>
                <option value="device-management">Device Management</option>
                <option value="gateway">Gateway</option>
                <option value="infrastructure">Infrastructure</option>
                <option value="hotspot">Hotspot</option>
                <option value="reserved">Reserved</option>
              </select>
            </Field>
          </div>
          <div className="field">
            <Field label="Preferred IP (optional)">
              <input name="ipAddress" value={ipForm.ipAddress} onChange={onIpFormChange} placeholder="Preferred IP (optional)" />
            </Field>
            <p className="help-text">Leave empty to auto-assign the next free host.</p>
          </div>

          <div className="field" style={{ position: "relative" }}>
            <Field label="Customer search (for WAN allocation)">
              <input
                name="customerQuery"
                value={ipForm.customerQuery}
                onChange={onIpFormChange}
                placeholder="Customer search (for WAN allocation)"
              />
            </Field>
            {ipCustomerLoading ? <div className="help-text">Searching...</div> : null}
            <CustomerSearchResults results={ipCustomerResults} onSelect={onSelectIpCustomer} />
          </div>

          <div className="field">
            <Field label="asset Id">
              <select name="assetId" value={ipForm.assetId} onChange={onIpFormChange}>
                <option value="">No asset selected</option>
                {assetOptions.map((asset) => (
                  <option key={asset._id} value={asset._id}>
                    {asset.assetTag} | {asset.name}
                  </option>
                ))}
              </select>
            </Field>
            <p className="help-text">Required for device management allocations.</p>
          </div>

          <div className="field" style={{ gridColumn: "span 2" }}>
            <Field label="Purpose / reservation note">
              <input name="note" value={ipForm.note} onChange={onIpFormChange} placeholder="Purpose / reservation note" />
            </Field>
          </div>
          <button type="submit" className="primary" disabled={busyAction === "ip:allocate"}>
            {busyAction === "ip:allocate" ? "Allocating..." : "Allocate IP"}
          </button>
        </form>
      </SectionCard>

      <SectionCard
        title="IP Assignments"
        subtitle="Review active and recently released address assignments across customers and field assets."
      >
        <div className="table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>IP Address</th>
                <th>Pool</th>
                <th>Purpose</th>
                <th>Customer</th>
                <th>Asset</th>
                <th>Status</th>
                <th>Allocated</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {assignments.length ? (
                assignments.map((assignment) => {
                  const badge = statusBadge(assignment.status);
                  return (
                    <tr key={assignment._id}>
                      <td>
                        <strong>{assignment.ipAddress}</strong>
                        {assignment.note ? (
                          <div style={{ marginTop: 4, color: "#64748b", fontSize: 13 }}>{assignment.note}</div>
                        ) : null}
                      </td>
                      <td>
                        {assignment.pool?.name || "-"}
                        <div style={{ marginTop: 4, color: "#64748b", fontSize: 13 }}>{assignment.pool?.cidr || "-"}</div>
                      </td>
                      <td>{formatToken(assignment.purpose)}</td>
                      <td>
                        {assignment.customer ? (
                          <>
                            <strong>{assignment.customer.name}</strong>
                            <div style={{ marginTop: 4, color: "#64748b", fontSize: 13 }}>
                              {assignment.customer.accountNumber || "-"}
                            </div>
                          </>
                        ) : (
                          "-"
                        )}
                      </td>
                      <td>
                        {assignment.asset ? (
                          <>
                            <strong>{assignment.asset.assetTag}</strong>
                            <div style={{ marginTop: 4, color: "#64748b", fontSize: 13 }}>
                              {assignment.asset.name || "-"}
                            </div>
                          </>
                        ) : (
                          "-"
                        )}
                      </td>
                      <td>
                        <span
                          style={{
                            display: "inline-flex",
                            padding: "4px 10px",
                            borderRadius: 999,
                            fontSize: 12,
                            fontWeight: 700,
                            ...badge,
                          }}
                        >
                          {formatToken(assignment.status)}
                        </span>
                      </td>
                      <td>{formatDateTime(assignment.allocatedAt)}</td>
                      <td className="actions" style={{ textAlign: "right" }}>
                        {assignment.releasedAt == null ? (
                          <button
                            type="button"
                            className="secondary table-action"
                            onClick={() => onReleaseAssignment(assignment)}
                            disabled={busyAction === `ip:release:${assignment._id}`}
                          >
                            {busyAction === `ip:release:${assignment._id}` ? "Releasing..." : "Release"}
                          </button>
                        ) : (
                          <span style={{ color: "#64748b", fontSize: 13 }}>
                            Released {formatDateTime(assignment.releasedAt)}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={8} style={{ textAlign: "center" }}>
                    No IP assignments yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {loading ? (
          <div style={{ marginTop: 12, color: "#64748b", fontSize: 14 }}>
            Loading service operations data...
          </div>
        ) : null}
        {!loading && !activeAssignments.length ? (
          <div style={{ marginTop: 12, color: "#64748b", fontSize: 14 }}>
            No active address assignments yet. Start by creating a pool and allocating your first IP.
          </div>
        ) : null}
      </SectionCard>
    </>
  );
}
