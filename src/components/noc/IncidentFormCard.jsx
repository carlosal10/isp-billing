import React from "react";
import { Field } from "../ui/Field";
import { CustomerSearchResults, SectionCard } from "../service-ops/ServiceOpsPrimitives";

function SelectionChips({ items, onRemove, renderLabel }) {
  if (!items.length) return null;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
      {items.map((item) => (
        <button
          key={item._id}
          type="button"
          onClick={() => onRemove(item._id)}
          style={{
            border: "1px solid #cbd5e1",
            borderRadius: 999,
            background: "#f8fafc",
            padding: "6px 10px",
            cursor: "pointer",
            color: "#0f172a",
            fontSize: 13,
          }}
        >
          {renderLabel(item)} x
        </button>
      ))}
    </div>
  );
}

export function IncidentFormCard({
  editingIncidentId,
  incidentForm,
  onChange,
  onReset,
  onRefresh,
  onSubmit,
  loading,
  busyAction,
  customerLoading,
  customerResults,
  onAddCustomer,
  onRemoveCustomer,
  activeAssets,
  selectedAssets,
  onAddAsset,
  onRemoveAsset,
}) {
  return (
    <SectionCard
      title={editingIncidentId ? "Edit Incident" : "Declare Incident"}
      subtitle="Track outages, degradations, and maintenance windows with customer and asset impact attached."
      actions={
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {editingIncidentId ? (
            <button type="button" className="secondary" onClick={onReset}>
              Cancel Edit
            </button>
          ) : null}
          <button type="button" className="secondary" onClick={onRefresh} disabled={loading}>
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      }
    >
      <form onSubmit={onSubmit} className="stacked-form" style={{ padding: 0 }}>
        <div className="field">
          <Field label="Incident title">
            <input name="title" value={incidentForm.title} onChange={onChange} placeholder="Incident title" required />
          </Field>
        </div>
        <div className="field">
          <Field label="kind">
            <select name="kind" value={incidentForm.kind} onChange={onChange}>
              <option value="outage">Outage</option>
              <option value="degradation">Degradation</option>
              <option value="maintenance">Maintenance</option>
              <option value="security">Security</option>
              <option value="other">Other</option>
            </select>
          </Field>
        </div>
        <div className="field">
          <Field label="severity">
            <select name="severity" value={incidentForm.severity} onChange={onChange}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="critical">Critical</option>
            </select>
          </Field>
        </div>
        <div className="field">
          <Field label="status">
            <select name="status" value={incidentForm.status} onChange={onChange}>
              <option value="scheduled">Scheduled</option>
              <option value="open">Open</option>
              <option value="investigating">Investigating</option>
              <option value="monitoring">Monitoring</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
            </select>
          </Field>
        </div>
        <div className="field">
          <Field label="Site / tower / POP">
            <input name="site" value={incidentForm.site} onChange={onChange} placeholder="Site / tower / POP" />
          </Field>
        </div>
        <div className="field">
          <Field label="Router / node name">
            <input name="routerName" value={incidentForm.routerName} onChange={onChange} placeholder="Router / node name" />
          </Field>
        </div>
        <div className="field">
          <Field label="detected At">
            <input type="datetime-local" name="detectedAt" value={incidentForm.detectedAt} onChange={onChange} />
          </Field>
          <p className="help-text">Detection time.</p>
        </div>
        <div className="field">
          <Field label="started At">
            <input type="datetime-local" name="startedAt" value={incidentForm.startedAt} onChange={onChange} />
          </Field>
          <p className="help-text">Service impact start.</p>
        </div>
        <div className="field">
          <Field label="planned Start">
            <input type="datetime-local" name="plannedStart" value={incidentForm.plannedStart} onChange={onChange} />
          </Field>
          <p className="help-text">Planned start for maintenance.</p>
        </div>
        <div className="field">
          <Field label="planned End">
            <input type="datetime-local" name="plannedEnd" value={incidentForm.plannedEnd} onChange={onChange} />
          </Field>
          <p className="help-text">Planned end for maintenance.</p>
        </div>
        <div className="field">
          <Field label="notification State">
            <select name="notificationState" value={incidentForm.notificationState} onChange={onChange}>
              <option value="not_started">Notification Not Started</option>
              <option value="drafted">Notification Drafted</option>
              <option value="sent">Notification Sent</option>
            </select>
          </Field>
        </div>
        <div className="field" style={{ gridColumn: "span 3" }}>
          <Field label="What is happening, which sites are affected, and what operators should know">
            <textarea
              name="summary"
              value={incidentForm.summary}
              onChange={onChange}
              rows={3}
              placeholder="What is happening, which sites are affected, and what operators should know"
            />
          </Field>
        </div>
        <div className="field" style={{ position: "relative", gridColumn: "span 2" }}>
          <Field label="Search affected customers by name or account number">
            <input
              name="customerQuery"
              value={incidentForm.customerQuery}
              onChange={onChange}
              placeholder="Search affected customers by name or account number"
            />
          </Field>
          {customerLoading ? <div className="help-text">Searching...</div> : null}
          <CustomerSearchResults results={customerResults} onSelect={onAddCustomer} />
          <SelectionChips
            items={incidentForm.affectedCustomers}
            onRemove={onRemoveCustomer}
            renderLabel={(customer) => `${customer.name} (${customer.accountNumber || "N/A"})`}
          />
        </div>
        <div className="field">
          <Field label="asset Id To Add">
            <select name="assetIdToAdd" value={incidentForm.assetIdToAdd} onChange={onChange}>
              <option value="">Add affected asset</option>
              {activeAssets
                .filter((asset) => !incidentForm.affectedAssetIds.includes(asset._id))
                .map((asset) => (
                  <option key={asset._id} value={asset._id}>
                    {asset.assetTag} | {asset.name}
                  </option>
                ))}
            </select>
          </Field>
          <div style={{ marginTop: 8 }}>
            <button type="button" className="secondary" onClick={onAddAsset}>
              Add Asset
            </button>
          </div>
          <SelectionChips
            items={selectedAssets}
            onRemove={onRemoveAsset}
            renderLabel={(asset) => `${asset.assetTag} (${asset.name || asset.kind || "Asset"})`}
          />
        </div>
        <div className="field">
          <Field label="Tags (comma separated)">
            <input name="tags" value={incidentForm.tags} onChange={onChange} placeholder="Tags (comma separated)" />
          </Field>
        </div>
        <div className="field" style={{ gridColumn: "span 2" }}>
          <Field label="update">
            <textarea
              name="update"
              value={incidentForm.update}
              onChange={onChange}
              rows={2}
              placeholder={editingIncidentId ? "Add an incident timeline update" : "Opening incident note"}
            />
          </Field>
        </div>
        <button type="submit" className="primary" disabled={busyAction === "incident:save"}>
          {busyAction === "incident:save"
            ? "Saving..."
            : editingIncidentId
              ? "Update Incident"
              : "Create Incident"}
        </button>
      </form>
    </SectionCard>
  );
}
