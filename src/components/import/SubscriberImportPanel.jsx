import React, { useEffect, useState } from "react";
import { api } from "../../lib/apiClient";
import { Field } from "../ui/Field";

export default function SubscriberImportPanel({ routers = [] }) {
  const [mode, setMode] = useState("mikrotik");
  const [plans, setPlans] = useState([]);
  const [routerId, setRouterId] = useState("");
  const [defaultPlanId, setDefaultPlanId] = useState("");
  const [defaultExpiryDays, setDefaultExpiryDays] = useState("30");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  // MikroTik preview state
  const [mtPreview, setMtPreview] = useState(null);
  const [selectedKeys, setSelectedKeys] = useState(new Set());

  // CSV state
  const [csvText, setCsvText] = useState("");
  const [csvPreview, setCsvPreview] = useState(null);

  useEffect(() => {
    if (routers.length && !routerId) {
      setRouterId(String(routers[0]._id || routers[0].id || ""));
    }
  }, [routers, routerId]);

  useEffect(() => {
    let active = true;
    api
      .get("/plans")
      .then((res) => {
        if (!active) return;
        const list = Array.isArray(res.data) ? res.data : res.data?.plans || [];
        setPlans(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function handleScanRouter() {
    if (!routerId) return;
    setBusy(true);
    setError("");
    setMessage("");
    setMtPreview(null);
    try {
      const { data } = await api.post("/import/mikrotik/preview", { routerId });
      setMtPreview(data);
      const initial = new Set();
      (data.pppoe || []).forEach((item) => {
        if (!item.duplicate) initial.add(`pppoe:${item.username}`);
      });
      // Static queues are inspection-only until exact verified reconciliation.
      setSelectedKeys(initial);
      setMessage(
        `Scanned ${data.router?.name}: found ${data.summary?.pppoeTotal || 0} PPPoE secrets (${
          data.summary?.pppoeNew || 0
        } new) and ${data.summary?.staticTotal || 0} static queues (${
          data.summary?.staticNew || 0
        } new).`
      );
    } catch (err) {
      setError(err?.response?.data?.error || "Could not scan router.");
    } finally {
      setBusy(false);
    }
  }

  function toggleKey(key) {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function handleCommitMikrotik() {
    if (!mtPreview) return;
    const allItems = [
      ...(mtPreview.pppoe || []).map((i) => ({ key: `pppoe:${i.username}`, item: i })),

    ];
    const items = allItems.filter((x) => selectedKeys.has(x.key)).map((x) => x.item);
    if (!items.length) {
      setError("Select at least one subscriber to import.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const { data } = await api.post("/import/mikrotik/commit", {
        routerId,
        items,
        defaultPlanId: defaultPlanId || undefined,
        defaultExpiryDays: Number(defaultExpiryDays) || 30,
      });
      setMessage(
        `Zero-downtime import complete: ${data.importedCount} imported, ${data.skippedCount} skipped, ${data.errorCount} errors.`
      );
      await handleScanRouter();
    } catch (err) {
      setError(err?.response?.data?.error || "MikroTik import failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewCsv() {
    if (!csvText.trim()) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const { data } = await api.post("/import/csv/preview", { csvText });
      setCsvPreview(data);
      setMessage(
        `Validated ${data.summary?.total || 0} rows: ${data.summary?.valid || 0} valid, ${
          data.summary?.duplicates || 0
        } duplicates, ${data.summary?.invalid || 0} invalid.`
      );
    } catch (err) {
      setError(err?.response?.data?.error || "CSV validation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCommitCsv() {
    if (!csvText.trim()) return;
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post("/import/csv/commit", {
        csvText,
        routerId: routerId || undefined,
        defaultPlanId: defaultPlanId || undefined,
        defaultExpiryDays: Number(defaultExpiryDays) || 30,
      });
      setMessage(
        `CSV import complete: ${data.importedCount} imported, ${data.skippedCount} skipped, ${data.errorCount} errors.`
      );
      setCsvPreview(null);
    } catch (err) {
      setError(err?.response?.data?.error || "CSV import failed.");
    } finally {
      setBusy(false);
    }
  }

  function handleCsvFileUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setCsvText(String(reader.result || ""));
    reader.readAsText(file);
  }

  async function handleDownloadTemplate() {
    try {
      const res = await api.get("/import/csv/template", { responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = "swiftbridge-subscribers-template.csv";
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("Could not download CSV template.");
    }
  }

  return (
    <section className="network-panel" aria-label="Subscriber Importer">
      <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
        <button
          type="button"
          className={mode === "mikrotik" ? "btn-primary" : "btn-secondary"}
          onClick={() => setMode("mikrotik")}
        >
          1-Click MikroTik Importer
        </button>
        <button
          type="button"
          className={mode === "csv" ? "btn-primary" : "btn-secondary"}
          onClick={() => setMode("csv")}
        >
          Bulk CSV Import
        </button>
      </div>

      {error ? <div className="network-alert error" role="alert">{error}</div> : null}
      {message ? <div className="network-alert success" role="status">{message}</div> : null}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12, marginBottom: 14 }}>
        <Field label="Target Router">
          <select value={routerId} onChange={(e) => setRouterId(e.target.value)}>
            <option value="">Select router</option>
            {routers.map((r) => (
              <option key={r._id || r.id} value={r._id || r.id}>
                {r.name || r.host} ({r.host})
              </option>
            ))}
          </select>
        </Field>
        <Field label="Default Billing Plan">
          <select value={defaultPlanId} onChange={(e) => setDefaultPlanId(e.target.value)}>
            <option value="">Auto-match by profile/name</option>
            {plans.map((p) => (
              <option key={p._id} value={p._id}>
                {p.name} — KES {p.price}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Default Expiry (Days)">
          <input
            type="number"
            min="1"
            max="365"
            value={defaultExpiryDays}
            onChange={(e) => setDefaultExpiryDays(e.target.value)}
          />
        </Field>
      </div>

      {mode === "mikrotik" ? (
        <div>
          <p style={{ fontSize: 13, marginBottom: 10 }}>
            Scans <code>/ppp/secret</code>, <code>/ppp/profile</code>, and <code>/queue/simple</code>{" "}
            read-only and links existing subscribers with <strong>zero downtime</strong> (no router writes).
          </p>
          <div style={{ display: "flex", gap: 10, marginBottom: 16 }}>
            <button type="button" className="btn-primary" disabled={busy || !routerId} onClick={handleScanRouter}>
              {busy ? "Scanning Router…" : "Scan Router Subscribers"}
            </button>
            {mtPreview ? (
              <button
                type="button"
                className="btn-secondary"
                disabled={busy || selectedKeys.size === 0}
                onClick={handleCommitMikrotik}
              >
                Import Selected ({selectedKeys.size})
              </button>
            ) : null}
          </div>

          {mtPreview ? (
            <table className="network-table" style={{ width: "100%" }}>
              <thead>
                <tr>
                  <th>Import</th>
                  <th>Type</th>
                  <th>Account / Username / IP</th>
                  <th>Name</th>
                  <th>Profile / Rate</th>
                  <th>Suggested Plan</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {[...(mtPreview.pppoe || []), ...(mtPreview.staticQueues || [])].map((item) => {
                  const key =
                    item.accessType === "pppoe"
                      ? `pppoe:${item.username}`
                      : `static:${item.ipAddress}`;
                  return (
                    <tr key={key}>
                      <td>
                        <input
                          type="checkbox"
                          disabled={item.duplicate || item.accessType === "static"}
                          checked={selectedKeys.has(key)}
                          onChange={() => toggleKey(key)}
                        />
                      </td>
                      <td>{item.accessType.toUpperCase()}</td>
                      <td><code>{item.username || item.ipAddress}</code></td>
                      <td>{item.name}</td>
                      <td>{item.pppProfile || item.rateLimit || "—"}</td>
                      <td>{item.suggestedPlanName || "Default"}</td>
                      <td>{item.accessType==="static" ? "Preview only; exact review required" : item.duplicate ? "Already Linked" : item.disabled ? "Disabled" : "Ready"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : null}
        </div>
      ) : (
        <div>
          <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 12, flexWrap: "wrap" }}>
            <p>Static rows remain preview-only; reserve and review exact existing static services instead of importing paid or confirmed state.</p><input type="file" accept=".csv,text/csv" onChange={handleCsvFileUpload} />
            <button type="button" className="btn-secondary" onClick={handleDownloadTemplate}>
              Download CSV Template
            </button>
          </div>
          <Field label="CSV Content">
            <textarea
              rows={7}
              style={{ width: "100%", fontFamily: "monospace", fontSize: 12 }}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder="name,phone,accountNumber,connectionType,username,ipAddress,plan,status"
            />
          </Field>
          <div style={{ display: "flex", gap: 10, marginTop: 10 }}>
            <button type="button" className="btn-secondary" disabled={busy || !csvText.trim()} onClick={handlePreviewCsv}>
              Validate CSV
            </button>
            <button type="button" className="btn-primary" disabled={busy || !csvText.trim()} onClick={handleCommitCsv}>
              Import Valid Rows
            </button>
          </div>

          {csvPreview?.rows?.length ? (
            <table className="network-table" style={{ width: "100%", marginTop: 14 }}>
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Name</th>
                  <th>Account</th>
                  <th>Type</th>
                  <th>Plan</th>
                  <th>Validation</th>
                </tr>
              </thead>
              <tbody>
                {csvPreview.rows.map((r) => (
                  <tr key={`${r.rowNumber}-${r.accountNumber}`}>
                    <td>{r.rowNumber}</td>
                    <td>{r.name || "—"}</td>
                    <td><code>{r.accountNumber}</code></td>
                    <td>{r.connectionType}</td>
                    <td>{r.matchedPlanName || r.planName || "Default"}</td>
                    <td>
                      {r.errors.length
                        ? r.errors.join("; ")
                        : r.duplicate
                        ? "Duplicate (will skip)"
                        : "Ready"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
      )}
    </section>
  );
}
