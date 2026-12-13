import React from "react";
import { Field } from "../ui/Field";
import { CustomerSearchResults, SectionCard } from "./ServiceOpsPrimitives";
import { formatToken, statusBadge } from "./serviceOpsUtils";

export function InventoryAssetsSection({
  assets,
  assetOptions,
  loading,
  busyAction,
  assetForm,
  onAssetChange,
  onSubmitAsset,
  onRefresh,
  assetAssignmentForm,
  onAssignmentChange,
  onSelectAssetForLink,
  onSubmitAssetAssignment,
  onUnassignAsset,
  assetCustomerLoading,
  assetCustomerResults,
  onSelectAssetCustomer,
}) {
  return (
    <>
      <SectionCard
        title="Inventory Assets"
        subtitle="Track customer CPE, routers, radios, and other field equipment."
        actions={
          <button type="button" className="secondary" onClick={onRefresh} disabled={loading}>
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        }
      >
        <form onSubmit={onSubmitAsset} className="stacked-form" style={{ padding: 0, marginBottom: 18 }}>
          <div className="field">
            <Field label="Asset tag">
              <input name="assetTag" value={assetForm.assetTag} onChange={onAssetChange} placeholder="Asset tag" required />
            </Field>
          </div>
          <div className="field">
            <Field label="Display name">
              <input name="name" value={assetForm.name} onChange={onAssetChange} placeholder="Display name" required />
            </Field>
          </div>
          <div className="field">
            <Field label="kind">
              <select name="kind" value={assetForm.kind} onChange={onAssetChange}>
                <option value="cpe">CPE</option>
                <option value="router">Router</option>
                <option value="switch">Switch</option>
                <option value="radio">Radio</option>
                <option value="onu">ONU</option>
                <option value="ap">Access Point</option>
                <option value="server">Server</option>
                <option value="other">Other</option>
              </select>
            </Field>
          </div>
          <div className="field">
            <Field label="status">
              <select name="status" value={assetForm.status} onChange={onAssetChange}>
                <option value="in_stock">In Stock</option>
                <option value="spare">Spare</option>
                <option value="maintenance">Maintenance</option>
                <option value="faulty">Faulty</option>
                <option value="retired">Retired</option>
              </select>
            </Field>
          </div>
          <div className="field">
            <Field label="Vendor">
              <input name="vendor" value={assetForm.vendor} onChange={onAssetChange} placeholder="Vendor" />
            </Field>
          </div>
          <div className="field">
            <Field label="Model">
              <input name="model" value={assetForm.model} onChange={onAssetChange} placeholder="Model" />
            </Field>
          </div>
          <div className="field">
            <Field label="Serial number">
              <input name="serialNumber" value={assetForm.serialNumber} onChange={onAssetChange} placeholder="Serial number" />
            </Field>
          </div>
          <div className="field">
            <Field label="MAC address">
              <input name="macAddress" value={assetForm.macAddress} onChange={onAssetChange} placeholder="MAC address" />
            </Field>
          </div>
          <div className="field">
            <Field label="Site">
              <input name="site" value={assetForm.site} onChange={onAssetChange} placeholder="Site" />
            </Field>
          </div>
          <div className="field">
            <Field label="Location / shelf / zone">
              <input name="location" value={assetForm.location} onChange={onAssetChange} placeholder="Location / shelf / zone" />
            </Field>
          </div>
          <div className="field" style={{ gridColumn: "span 3" }}>
            <Field label="Notes">
              <input name="notes" value={assetForm.notes} onChange={onAssetChange} placeholder="Notes" />
            </Field>
          </div>
          <button type="submit" className="primary" disabled={busyAction === "asset:create"}>
            {busyAction === "asset:create" ? "Saving..." : "Add Asset"}
          </button>
        </form>

        <div className="table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Asset</th>
                <th>Kind</th>
                <th>Status</th>
                <th>Customer</th>
                <th>Mgmt IP</th>
                <th>Site</th>
                <th>Live IPs</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {assets.length ? (
                assets.map((asset) => {
                  const badge = statusBadge(asset.status);
                  return (
                    <tr key={asset._id}>
                      <td>
                        <strong>{asset.assetTag}</strong>
                        <div style={{ marginTop: 4, color: "#64748b", fontSize: 13 }}>{asset.name}</div>
                      </td>
                      <td>{formatToken(asset.kind)}</td>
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
                          {formatToken(asset.status)}
                        </span>
                      </td>
                      <td>
                        {asset.assignedCustomer ? (
                          <>
                            <strong>{asset.assignedCustomer.name}</strong>
                            <div style={{ marginTop: 4, color: "#64748b", fontSize: 13 }}>
                              {asset.assignedCustomer.accountNumber || "-"}
                            </div>
                          </>
                        ) : (
                          "-"
                        )}
                      </td>
                      <td>{asset.managementIp || "-"}</td>
                      <td>{asset.site || asset.location || "-"}</td>
                      <td>{asset.activeAssignmentCount || 0}</td>
                      <td className="actions" style={{ textAlign: "right" }}>
                        <button
                          type="button"
                          className="secondary table-action"
                          onClick={() => onSelectAssetForLink(asset._id)}
                        >
                          Link Customer
                        </button>
                        {asset.assignedCustomer ? (
                          <button
                            type="button"
                            className="secondary table-action"
                            onClick={() => onUnassignAsset(asset)}
                            disabled={busyAction === `asset:unassign:${asset._id}`}
                          >
                            {busyAction === `asset:unassign:${asset._id}` ? "Working..." : "Unassign"}
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={8} style={{ textAlign: "center" }}>
                    No inventory assets yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </SectionCard>

      <SectionCard
        title="Asset Assignment"
        subtitle="Link field assets to customer accounts as they are installed."
      >
        <form onSubmit={onSubmitAssetAssignment} className="stacked-form" style={{ padding: 0 }}>
          <div className="field">
            <Field label="asset Id">
              <select
                name="assetId"
                value={assetAssignmentForm.assetId}
                onChange={onAssignmentChange}
              >
                <option value="">Choose asset</option>
                {assetOptions.map((asset) => (
                  <option key={asset._id} value={asset._id}>
                    {asset.assetTag} | {asset.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="field" style={{ position: "relative" }}>
            <Field label="Search customer by name or account number">
              <input
                name="customerQuery"
                value={assetAssignmentForm.customerQuery}
                onChange={onAssignmentChange}
                placeholder="Search customer by name or account number"
              />
            </Field>
            {assetCustomerLoading ? <div className="help-text">Searching...</div> : null}
            <CustomerSearchResults
              results={assetCustomerResults}
              onSelect={onSelectAssetCustomer}
            />
          </div>
          <div className="field">
            <Field label="installed At">
              <input
                type="date"
                name="installedAt"
                value={assetAssignmentForm.installedAt}
                onChange={onAssignmentChange}
              />
            </Field>
            <p className="help-text">Optional install date.</p>
          </div>
          <div className="field" style={{ gridColumn: "span 2" }}>
            <Field label="Install or handover notes">
              <input
                name="notes"
                value={assetAssignmentForm.notes}
                onChange={onAssignmentChange}
                placeholder="Install or handover notes"
              />
            </Field>
          </div>
          <button type="submit" className="primary" disabled={busyAction === "asset:assign"}>
            {busyAction === "asset:assign" ? "Linking..." : "Link Asset"}
          </button>
        </form>
      </SectionCard>
    </>
  );
}
