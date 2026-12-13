import React, { useEffect, useMemo, useState } from "react";
import { api } from "../lib/apiClient";
import { useAuth } from "../context/AuthContext";
import { InventoryAssetsSection } from "../components/service-ops/InventoryAssetsSection";
import { IpPoolsSection } from "../components/service-ops/IpPoolsSection";
import { SummaryCard } from "../components/service-ops/ServiceOpsPrimitives";
import {
  EMPTY_ASSET_FORM,
  EMPTY_ASSIGNMENT_FORM,
  EMPTY_IP_FORM,
  EMPTY_POOL_FORM,
  parseDnsServers,
} from "../components/service-ops/serviceOpsUtils";

async function fetchServiceOpsSnapshot() {
  const [summaryRes, assetsRes, poolsRes, assignmentsRes] = await Promise.all([
    api.get("/service-ops/summary"),
    api.get("/service-ops/assets"),
    api.get("/service-ops/ip-pools"),
    api.get("/service-ops/ip-assignments", { params: { limit: 200 } }),
  ]);

  return {
    summary: summaryRes.data || {},
    assets: Array.isArray(assetsRes.data) ? assetsRes.data : [],
    pools: Array.isArray(poolsRes.data) ? poolsRes.data : [],
    assignments: Array.isArray(assignmentsRes.data) ? assignmentsRes.data : [],
  };
}

export default function ServiceOperations() {
  const { status, role } = useAuth();
  const canManage = role === "owner" || role === "admin" || role === "platform-admin";

  const [summary, setSummary] = useState(null);
  const [assets, setAssets] = useState([]);
  const [pools, setPools] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busyAction, setBusyAction] = useState("");

  const [assetForm, setAssetForm] = useState(EMPTY_ASSET_FORM);
  const [assetAssignmentForm, setAssetAssignmentForm] = useState(EMPTY_ASSIGNMENT_FORM);
  const [poolForm, setPoolForm] = useState(EMPTY_POOL_FORM);
  const [ipForm, setIpForm] = useState(EMPTY_IP_FORM);

  const [assetCustomerResults, setAssetCustomerResults] = useState([]);
  const [assetCustomerLoading, setAssetCustomerLoading] = useState(false);
  const [ipCustomerResults, setIpCustomerResults] = useState([]);
  const [ipCustomerLoading, setIpCustomerLoading] = useState(false);

  const assetOptions = useMemo(
    () => assets.filter((asset) => asset.status !== "retired"),
    [assets]
  );
  const activePoolOptions = useMemo(
    () => pools.filter((pool) => pool.status === "active"),
    [pools]
  );
  const activeAssignments = useMemo(
    () => assignments.filter((assignment) => assignment.releasedAt == null),
    [assignments]
  );

  const loadSnapshot = async (showLoading = false) => {
    if (showLoading) setLoading(true);
    try {
      const snapshot = await fetchServiceOpsSnapshot();
      setSummary(snapshot.summary);
      setAssets(snapshot.assets);
      setPools(snapshot.pools);
      setAssignments(snapshot.assignments);
      setError("");
    } catch (err) {
      console.error("Failed to load service ops snapshot:", err);
      setError(err?.message || "Failed to load service operations data");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (status !== "auth" || !canManage) return;
    loadSnapshot(true);
  }, [status, canManage]);

  useEffect(() => {
    if (!assetAssignmentForm.customerQuery.trim() || assetAssignmentForm.customerId) {
      setAssetCustomerResults([]);
      return undefined;
    }
    const timer = window.setTimeout(async () => {
      setAssetCustomerLoading(true);
      try {
        const { data } = await api.get("/customers/search", {
          params: { query: assetAssignmentForm.customerQuery.trim() },
        });
        setAssetCustomerResults(Array.isArray(data) ? data : []);
      } catch (err) {
        console.error("Asset customer search failed:", err);
      } finally {
        setAssetCustomerLoading(false);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [assetAssignmentForm.customerQuery, assetAssignmentForm.customerId]);

  useEffect(() => {
    if (!ipForm.customerQuery.trim() || ipForm.customerId) {
      setIpCustomerResults([]);
      return undefined;
    }
    const timer = window.setTimeout(async () => {
      setIpCustomerLoading(true);
      try {
        const { data } = await api.get("/customers/search", {
          params: { query: ipForm.customerQuery.trim() },
        });
        setIpCustomerResults(Array.isArray(data) ? data : []);
      } catch (err) {
        console.error("IP allocation customer search failed:", err);
      } finally {
        setIpCustomerLoading(false);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [ipForm.customerQuery, ipForm.customerId]);

  const handleAssetChange = (event) => {
    const { name, value } = event.target;
    setAssetForm((current) => ({ ...current, [name]: value }));
  };

  const handlePoolChange = (event) => {
    const { name, value } = event.target;
    setPoolForm((current) => ({ ...current, [name]: value }));
  };

  const handleAssignmentChange = (event) => {
    const { name, value } = event.target;
    setAssetAssignmentForm((current) => ({
      ...current,
      [name]: value,
      ...(name === "customerQuery" ? { customerId: "", customerLabel: "" } : {}),
    }));
  };

  const handleIpFormChange = (event) => {
    const { name, value } = event.target;
    setIpForm((current) => ({
      ...current,
      [name]: value,
      ...(name === "customerQuery" ? { customerId: "", customerLabel: "" } : {}),
    }));
  };

  const submitAsset = async (event) => {
    event.preventDefault();
    setBusyAction("asset:create");
    setMessage("");
    try {
      await api.post("/service-ops/assets", assetForm);
      setAssetForm(EMPTY_ASSET_FORM);
      setMessage("Inventory asset created.");
      await loadSnapshot(false);
    } catch (err) {
      setError(err?.message || "Failed to create asset");
    } finally {
      setBusyAction("");
    }
  };

  const submitAssetAssignment = async (event) => {
    event.preventDefault();
    if (!assetAssignmentForm.assetId) {
      setError("Choose an asset before linking a customer.");
      return;
    }
    if (!assetAssignmentForm.customerId) {
      setError("Choose a customer before linking an asset.");
      return;
    }
    setBusyAction("asset:assign");
    setMessage("");
    try {
      await api.post(`/service-ops/assets/${assetAssignmentForm.assetId}/assign-customer`, {
        customerId: assetAssignmentForm.customerId,
        installedAt: assetAssignmentForm.installedAt || undefined,
        notes: assetAssignmentForm.notes || undefined,
      });
      setAssetAssignmentForm(EMPTY_ASSIGNMENT_FORM);
      setAssetCustomerResults([]);
      setMessage("Asset linked to customer.");
      await loadSnapshot(false);
    } catch (err) {
      setError(err?.message || "Failed to link asset");
    } finally {
      setBusyAction("");
    }
  };

  const unassignAsset = async (asset) => {
    if (!asset?._id) return;
    if (!window.confirm(`Unassign ${asset.assetTag} from ${asset.assignedCustomer?.name || "this customer"}?`)) {
      return;
    }
    setBusyAction(`asset:unassign:${asset._id}`);
    setMessage("");
    try {
      await api.post(`/service-ops/assets/${asset._id}/unassign-customer`, {});
      setMessage("Asset unassigned.");
      await loadSnapshot(false);
    } catch (err) {
      setError(err?.message || "Failed to unassign asset");
    } finally {
      setBusyAction("");
    }
  };

  const submitPool = async (event) => {
    event.preventDefault();
    setBusyAction("pool:create");
    setMessage("");
    try {
      await api.post("/service-ops/ip-pools", {
        ...poolForm,
        dnsServers: parseDnsServers(poolForm.dnsServers),
      });
      setPoolForm(EMPTY_POOL_FORM);
      setMessage("IP pool created.");
      await loadSnapshot(false);
    } catch (err) {
      setError(err?.message || "Failed to create IP pool");
    } finally {
      setBusyAction("");
    }
  };

  const submitIpAllocation = async (event) => {
    event.preventDefault();
    if (!ipForm.poolId) {
      setError("Choose a pool before allocating an address.");
      return;
    }
    if (ipForm.purpose === "customer-wan" && !ipForm.customerId) {
      setError("Choose a customer for customer WAN allocations.");
      return;
    }
    if (ipForm.purpose === "device-management" && !ipForm.assetId) {
      setError("Choose an asset for device management allocations.");
      return;
    }

    setBusyAction("ip:allocate");
    setMessage("");
    try {
      await api.post(`/service-ops/ip-pools/${ipForm.poolId}/allocate`, {
        purpose: ipForm.purpose,
        customerId: ipForm.customerId || undefined,
        assetId: ipForm.assetId || undefined,
        ipAddress: ipForm.ipAddress || undefined,
        note: ipForm.note || undefined,
      });
      setIpForm(EMPTY_IP_FORM);
      setIpCustomerResults([]);
      setMessage("IP address allocated.");
      await loadSnapshot(false);
    } catch (err) {
      setError(err?.message || "Failed to allocate IP address");
    } finally {
      setBusyAction("");
    }
  };

  const releaseAssignment = async (assignment) => {
    if (!assignment?._id) return;
    const reason = window.prompt("Release reason", "Released by operator");
    if (reason === null) return;
    setBusyAction(`ip:release:${assignment._id}`);
    setMessage("");
    try {
      await api.post(`/service-ops/ip-assignments/${assignment._id}/release`, {
        reason: reason.trim() || "Released by operator",
      });
      setMessage(`Released ${assignment.ipAddress}.`);
      await loadSnapshot(false);
    } catch (err) {
      setError(err?.message || "Failed to release IP assignment");
    } finally {
      setBusyAction("");
    }
  };

  if (status === "unknown") {
    return <div style={{ padding: 20 }}>Checking session...</div>;
  }
  if (status !== "auth") {
    return <div style={{ padding: 20 }}>Please log in to manage inventory and IPAM.</div>;
  }
  if (!canManage) {
    return <div style={{ padding: 20 }}>Service operations are limited to tenant owners and admins.</div>;
  }

  return (
    <div
      style={{
        padding: 20,
        display: "grid",
        gap: 20,
        background: "linear-gradient(180deg, #f8fafc 0%, #eef2ff 100%)",
        minHeight: "100%",
      }}
    >
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
        <SummaryCard title="Inventory Assets" value={summary?.totalAssets ?? "-"} accent="#0f172a" hint={`${summary?.assignedAssets ?? 0} assigned`} />
        <SummaryCard title="Active Pools" value={summary?.activePools ?? "-"} accent="#1d4ed8" hint={`${summary?.totalPools ?? 0} total pools`} />
        <SummaryCard title="Free Addresses" value={summary?.freeHosts ?? "-"} accent="#166534" hint={`${summary?.allocatedHosts ?? 0} allocated`} />
        <SummaryCard title="Live Assignments" value={summary?.activeAssignments ?? "-"} accent="#92400e" hint={`${summary?.reservedHosts ?? 0} reserved`} />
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

      <InventoryAssetsSection
        assets={assets}
        assetOptions={assetOptions}
        loading={loading}
        busyAction={busyAction}
        assetForm={assetForm}
        onAssetChange={handleAssetChange}
        onSubmitAsset={submitAsset}
        onRefresh={() => loadSnapshot(false)}
        assetAssignmentForm={assetAssignmentForm}
        onAssignmentChange={handleAssignmentChange}
        onSelectAssetForLink={(assetId) =>
          setAssetAssignmentForm((current) => ({ ...current, assetId }))
        }
        onSubmitAssetAssignment={submitAssetAssignment}
        onUnassignAsset={unassignAsset}
        assetCustomerLoading={assetCustomerLoading}
        assetCustomerResults={assetCustomerResults}
        onSelectAssetCustomer={(customer) => {
          setAssetAssignmentForm((current) => ({
            ...current,
            customerId: customer._id,
            customerQuery: `${customer.name} (${customer.accountNumber || "N/A"})`,
            customerLabel: customer.name || "",
          }));
          setAssetCustomerResults([]);
        }}
      />

      <IpPoolsSection
        pools={pools}
        activePoolOptions={activePoolOptions}
        assetOptions={assetOptions}
        assignments={assignments}
        activeAssignments={activeAssignments}
        loading={loading}
        busyAction={busyAction}
        poolForm={poolForm}
        onPoolChange={handlePoolChange}
        onSubmitPool={submitPool}
        ipForm={ipForm}
        onIpFormChange={handleIpFormChange}
        onSelectPoolForAllocation={(poolId) =>
          setIpForm((current) => ({ ...current, poolId }))
        }
        onSubmitIpAllocation={submitIpAllocation}
        onReleaseAssignment={releaseAssignment}
        ipCustomerLoading={ipCustomerLoading}
        ipCustomerResults={ipCustomerResults}
        onSelectIpCustomer={(customer) => {
          setIpForm((current) => ({
            ...current,
            customerId: customer._id,
            customerQuery: `${customer.name} (${customer.accountNumber || "N/A"})`,
            customerLabel: customer.name || "",
          }));
          setIpCustomerResults([]);
        }}
      />
    </div>
  );
}
