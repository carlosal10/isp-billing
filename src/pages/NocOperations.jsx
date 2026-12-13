import React, { useEffect, useMemo, useState } from "react";
import { api } from "../lib/apiClient";
import { useAuth } from "../context/AuthContext";
import { SummaryCard } from "../components/service-ops/ServiceOpsPrimitives";
import { IncidentFormCard } from "../components/noc/IncidentFormCard";
import { IncidentTimelineCard } from "../components/noc/IncidentTimelineCard";
import {
  EMPTY_INCIDENT_FORM,
  incidentPayloadFromForm,
  incidentToFormValues,
} from "../components/noc/nocUtils";

async function fetchNocSnapshot() {
  const [summaryRes, incidentsRes, assetsRes] = await Promise.all([
    api.get("/noc/summary"),
    api.get("/noc/incidents", { params: { limit: 200 } }),
    api.get("/service-ops/assets"),
  ]);

  return {
    summary: summaryRes.data || {},
    incidents: Array.isArray(incidentsRes.data) ? incidentsRes.data : [],
    assets: Array.isArray(assetsRes.data) ? assetsRes.data : [],
  };
}

export default function NocOperations() {
  const { role, status } = useAuth();
  const canManage = role === "owner" || role === "admin";

  const [summary, setSummary] = useState(null);
  const [incidents, setIncidents] = useState([]);
  const [assets, setAssets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busyAction, setBusyAction] = useState("");
  const [editingIncidentId, setEditingIncidentId] = useState("");
  const [incidentForm, setIncidentForm] = useState(EMPTY_INCIDENT_FORM);
  const [customerResults, setCustomerResults] = useState([]);
  const [customerLoading, setCustomerLoading] = useState(false);

  const activeAssets = useMemo(
    () => assets.filter((asset) => asset.status !== "retired"),
    [assets]
  );

  const loadSnapshot = async (showLoading = false) => {
    if (showLoading) setLoading(true);
    try {
      const snapshot = await fetchNocSnapshot();
      setSummary(snapshot.summary);
      setIncidents(snapshot.incidents);
      setAssets(snapshot.assets);
      setError("");
    } catch (err) {
      console.error("Failed to load NOC snapshot:", err);
      setError(err?.message || "Failed to load NOC data");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (status !== "auth" || !canManage) return;
    loadSnapshot(true);
  }, [status, canManage]);

  useEffect(() => {
    if (!incidentForm.customerQuery.trim()) {
      setCustomerResults([]);
      return undefined;
    }
    const timer = window.setTimeout(async () => {
      setCustomerLoading(true);
      try {
        const { data } = await api.get("/customers/search", {
          params: { query: incidentForm.customerQuery.trim() },
        });
        setCustomerResults(
          (Array.isArray(data) ? data : []).filter(
            (customer) => !incidentForm.affectedCustomers.some((item) => item._id === customer._id)
          )
        );
      } catch (err) {
        console.error("Incident customer search failed:", err);
      } finally {
        setCustomerLoading(false);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [incidentForm.affectedCustomers, incidentForm.customerQuery]);

  const handleChange = (event) => {
    const { name, value } = event.target;
    setIncidentForm((current) => ({
      ...current,
      [name]: value,
      ...(name === "kind" && !editingIncidentId
        ? { status: value === "maintenance" ? "scheduled" : "open" }
        : {}),
    }));
  };

  const resetForm = () => {
    setEditingIncidentId("");
    setIncidentForm(EMPTY_INCIDENT_FORM);
    setCustomerResults([]);
  };

  const addCustomer = (customer) => {
    setIncidentForm((current) => ({
      ...current,
      customerQuery: "",
      affectedCustomers: current.affectedCustomers.some((item) => item._id === customer._id)
        ? current.affectedCustomers
        : [
            ...current.affectedCustomers,
            {
              _id: customer._id,
              name: customer.name || "Customer",
              accountNumber: customer.accountNumber || "",
            },
          ],
    }));
    setCustomerResults([]);
  };

  const removeCustomer = (customerId) => {
    setIncidentForm((current) => ({
      ...current,
      affectedCustomers: current.affectedCustomers.filter((item) => item._id !== customerId),
    }));
  };

  const addAsset = () => {
    if (!incidentForm.assetIdToAdd) return;
    setIncidentForm((current) => ({
      ...current,
      assetIdToAdd: "",
      affectedAssetIds: current.affectedAssetIds.includes(current.assetIdToAdd)
        ? current.affectedAssetIds
        : [...current.affectedAssetIds, current.assetIdToAdd],
    }));
  };

  const removeAsset = (assetId) => {
    setIncidentForm((current) => ({
      ...current,
      affectedAssetIds: current.affectedAssetIds.filter((id) => id !== assetId),
    }));
  };

  const startEdit = (incident) => {
    setEditingIncidentId(incident._id);
    setIncidentForm(incidentToFormValues(incident));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const submitIncident = async (event) => {
    event.preventDefault();
    setBusyAction("incident:save");
    setMessage("");
    setError("");
    try {
      const payload = incidentPayloadFromForm(incidentForm);
      if (editingIncidentId) {
        await api.put(`/noc/incidents/${editingIncidentId}`, payload);
        setMessage("Incident updated.");
      } else {
        await api.post("/noc/incidents", payload);
        setMessage("Incident created.");
      }
      resetForm();
      await loadSnapshot(false);
    } catch (err) {
      setError(err?.message || "Failed to save incident");
    } finally {
      setBusyAction("");
    }
  };

  if (status === "unknown") {
    return <div style={{ padding: 20 }}>Checking session...</div>;
  }
  if (status !== "auth") {
    return <div style={{ padding: 20 }}>Please log in to manage NOC operations.</div>;
  }
  if (!canManage) {
    return <div style={{ padding: 20 }}>NOC operations are limited to tenant owners and admins.</div>;
  }

  const selectedAssets = incidentForm.affectedAssetIds
    .map((assetId) => activeAssets.find((asset) => asset._id === assetId))
    .filter(Boolean);

  return (
    <div
      style={{
        padding: 20,
        display: "grid",
        gap: 20,
        background: "linear-gradient(180deg, #f8fafc 0%, #fff7ed 100%)",
        minHeight: "100%",
      }}
    >
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
        <SummaryCard title="Active Incidents" value={summary?.activeIncidents ?? "-"} accent="#0f172a" hint={`${summary?.investigatingIncidents ?? 0} investigating`} />
        <SummaryCard title="Critical Incidents" value={summary?.criticalIncidents ?? "-"} accent="#b91c1c" hint={`${summary?.monitoringIncidents ?? 0} monitoring`} />
        <SummaryCard title="Scheduled Maintenance" value={summary?.scheduledMaintenance ?? "-"} accent="#92400e" hint="Planned network work" />
        <SummaryCard title="Resolved This Week" value={summary?.resolvedThisWeek ?? "-"} accent="#166534" hint="Recently closed issues" />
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

      <IncidentFormCard
        editingIncidentId={editingIncidentId}
        incidentForm={incidentForm}
        onChange={handleChange}
        onReset={resetForm}
        onRefresh={() => loadSnapshot(false)}
        onSubmit={submitIncident}
        loading={loading}
        busyAction={busyAction}
        customerLoading={customerLoading}
        customerResults={customerResults}
        onAddCustomer={addCustomer}
        onRemoveCustomer={removeCustomer}
        activeAssets={activeAssets}
        selectedAssets={selectedAssets}
        onAddAsset={addAsset}
        onRemoveAsset={removeAsset}
      />

      <IncidentTimelineCard incidents={incidents} onEditIncident={startEdit} />
    </div>
  );
}
