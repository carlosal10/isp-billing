import { Field } from "./ui/Field";
// src/components/CustomersBrowserModal.jsx
import React, { useEffect, useMemo, useState, useRef } from "react";
import { Modal } from "./ui/Modal";
import { api } from "../lib/apiClient";
import { useAuth } from "../context/AuthContext";
import { useCustomerBrowser, CUSTOMER_SEARCH_MAX_LENGTH } from "../hooks/useCustomerBrowser";
import { exportRows } from "../lib/exporters"; // <-- XLSX (fallback CSV)

function resolveCreatedAt(doc = {}) {
  if (doc?.createdAt) {
    const dt = new Date(doc.createdAt);
    if (Number.isFinite(dt.getTime())) return dt;
  }
  const rawId = doc?._id ? String(doc._id) : "";
  if (rawId.length === 24) {
    const ts = parseInt(rawId.slice(0, 8), 16);
    if (Number.isFinite(ts)) return new Date(ts * 1000);
  }
  return null;
}

export default function CustomersBrowserModal({ open, onClose, onSelect }) {
  const [tab, setTab] = useState("all"); // "all" | "disabled"
  const [disabled, setDisabled] = useState({ pppoe: [], static: [] });
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const selection = useRef(null);
  const { ispId } = useAuth() || {};
  const browser = useCustomerBrowser(open && tab === "all", q.trim(), ispId);
  const filteredAll = browser.items;
  const [error, setError] = useState(null);

  const formatCreated = (record) => {
    const dt = resolveCreatedAt(record);
    return dt ? dt.toLocaleString() : "-";
  };

  // -------- Export mapping (current view only) --------
  const mapAllRow = (c) => ({
    "Account #": c.accountNumber ?? "-",
    "Name": c.name ?? "-",
    "Phone": c.phone ?? "-",
    "Email": c.email ?? "-",
    "Address": c.address ?? "-",
    "Plan": c?.plan?.name ?? "-",
    "Portal": c?.portalProfile?.isEnabled === false ? "Disabled" : "Enabled",
    "Created": formatCreated(c),
  });

  const mapDisabledRow = (r) => ({
    "Type": r.kind ?? "-",
    "Account #": r.accountNumber ?? "-",
    "Name": r.customer?.name ?? "-",
    "Phone": r.customer?.phone ?? "-",
    "Email": r.customer?.email ?? "-",
    "Address": r.customer?.address ?? "-",
    "Created": formatCreated(r.customer ?? {}),
  });

  const getCurrentRowsAndHeaders = () => {
    const date = new Date().toISOString().slice(0, 10);
    if (tab === "all") {
      const rows = filteredAll.map(mapAllRow);
      const headers = ["Account #", "Name", "Phone", "Email", "Address", "Plan", "Portal", "Created"];
      return { rows, headers, filename: `customers-all-${date}`, sheetName: "All" };
    } else {
      const rows = disabledCombined.map(mapDisabledRow);
      const headers = ["Type", "Account #", "Name", "Phone", "Email", "Address", "Created"];
      return { rows, headers, filename: `customers-disabled-${date}`, sheetName: "Disabled" };
    }
  };
  // ---------------------------------------------------

  useEffect(() => {
    if (!open) return;
    setError(null);
    setQ("");
    setTab("all");
    setDisabled({ pppoe: [], static: [] });
  }, [open]);

  useEffect(() => {
    if (!open || tab !== "disabled") return;
    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setDisabled({ pppoe: [], static: [] });
    api.get("/customers/disabled", { signal: controller.signal })
      .then(({ data }) => {
        if (!cancelled) setDisabled({ pppoe: data?.pppoe || [], static: data?.static || [] });
      })
      .catch(e => { if (!cancelled) setError(e.message || "Failed to load"); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; controller.abort(); };
  }, [open, tab, ispId]);

  useEffect(() => {
    setSelecting(false);
    setError(null);
    return () => { selection.current?.abort(); selection.current = null; };
  }, [open, tab, q, ispId]);

  async function selectCustomer(customer) {
    selection.current?.abort();
    const controller = new AbortController();
    selection.current = controller;
    setSelecting(true);
    setError(null);
    try {
      const { data } = await api.get(`/customers/by-id/${encodeURIComponent(customer._id)}`, { signal: controller.signal });
      if (String(data?._id) !== String(customer._id)) throw new Error("Invalid customer details.");
      if (!controller.signal.aborted) onSelect?.(data);
    } catch (e) {
      if (!controller.signal.aborted) setError(e?.response?.data?.message || e.message || "Failed to load customer details.");
    } finally {
      if (selection.current === controller) {
        selection.current = null;
        setSelecting(false);
      }
    }
  }

  const disabledCombined = useMemo(() => {
    const rows = [];
    for (const r of disabled.pppoe) rows.push({ kind: "PPPoE", ...r });
    for (const r of disabled.static) rows.push({ kind: "Static", ...r });
    const s = (q || "").toLowerCase().trim();
    return rows.filter((r) => {
      const c = r.customer || {};
      const bag = [r.accountNumber, c.name, c.phone, c.email, c.address]
        .filter(Boolean)
        .map(String);
      return !s || bag.some((v) => v.toLowerCase().includes(s));
    });
  }, [disabled, q]);

  const enableAccount = async (acct) => {
    try {
      await api.post(`/pppoe/${encodeURIComponent(acct)}/enable`);
      const { data } = await api.get("/customers/disabled");
      setDisabled({ pppoe: data?.pppoe || [], static: data?.static || [] });
    } catch (e) {
      setError(e.message || "Enable failed");
    }
  };

  if (!open) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Customers"
      minWidth={720}
      minHeight={560}
      defaultSize={{ width: 960, height: 680 }}
    >
      <div style={{ display: "flex", gap: 8, marginBottom: 8, alignItems: "center" }}>
        <button
          className="btn"
          style={{ background: tab === "all" ? "#16a34a" : "#94a3b8" }}
          onClick={() => setTab("all")}
        >
          All
        </button>
        <button
          className="btn"
          style={{ background: tab === "disabled" ? "#16a34a" : "#94a3b8" }}
          onClick={() => setTab("disabled")}
        >
          Disabled/Inactive
        </button>

        <Field label="Filter"><input
          placeholder="Filter..."
          value={q}
          maxLength={CUSTOMER_SEARCH_MAX_LENGTH}
          onChange={(e) => { browser.reset(); setQ(e.target.value); }}
          style={{ flex: 1, padding: "10px 12px", border: "1px solid #e6eaf2", borderRadius: 12 }}
        /></Field>

        <button
          className="btn"
          onClick={async () => {
            try {
              const conf = getCurrentRowsAndHeaders();
              await exportRows(conf); // XLSX if available; CSV fallback
            } catch (e) {
              setError(e?.message || "Export failed");
            }
          }}
          disabled={tab === "all" && (browser.loading || !!browser.error || !filteredAll.length)}
          title={tab === "all" ? "Export this page only" : "Export current view to Excel (falls back to CSV)"}
        >
          {tab === "all" ? "Export this page" : "Export"}
        </button>
      </div>

      {(error || (tab === "all" && browser.error)) && <div role="alert" style={{ color: "#b91c1c", marginBottom: 8 }}>{error || browser.error} {tab === "all" && browser.error && <button onClick={browser.reload}>Retry</button>}</div>}

      {tab === "all" ? (
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Account #</th>
                <th>Name</th>
                <th>Phone</th>
                <th>Email</th>
                <th>Address</th>
                <th>Plan</th>
                <th>Portal</th>
                <th>Created</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filteredAll.map((c) => (
                <tr key={c._id}>
                  <td>{c.accountNumber}</td>
                  <td>{c.name}</td>
                  <td>{c.phone}</td>
                  <td>{c.email}</td>
                  <td>{c.address}</td>
                  <td>{c.plan?.name || "-"}</td>
                  <td>
                    <span
                      style={{
                        borderRadius: 999,
                        padding: "4px 8px",
                        background: c.portalProfile?.isEnabled === false ? "#fee2e2" : "#eafaf1",
                        color: c.portalProfile?.isEnabled === false ? "#991b1b" : "#166534",
                        fontWeight: 800,
                      }}
                    >
                      {c.portalProfile?.isEnabled === false ? "Disabled" : "Enabled"}
                    </span>
                  </td>
                  <td>{formatCreated(c)}</td>
                  <td>
                    <button className="btn" disabled={selecting} onClick={() => selectCustomer(c)}>
                      View
                    </button>
                  </td>
                </tr>
              ))}
              {filteredAll.length === 0 && (
                <tr>
                  <td colSpan={9} style={{ textAlign: "center" }}>
                    {browser.loading ? "Loading…" : browser.error ? "Customer page unavailable" : "No customers found"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <div aria-label="Customer pages" className="network-actions">
            <button disabled={browser.loading || browser.page === 1 || selecting} onClick={browser.previous}>Previous</button>
            <span role="status">Page {browser.page} · {filteredAll.length} customers on this page</span>
            <button disabled={browser.loading || !browser.hasNext || selecting} onClick={browser.next}>Next</button>
          </div>
        </div>
      ) : (
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Type</th>
                <th>Account #</th>
                <th>Name</th>
                <th>Phone</th>
                <th>Email</th>
                <th>Address</th>
                <th>Created</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {disabledCombined.map((r, i) => (
                <tr key={`${r.kind}-${r.accountNumber}-${i}`}>
                  <td>{r.kind}</td>
                  <td>{r.accountNumber}</td>
                  <td>{r.customer?.name || "-"}</td>
                  <td>{r.customer?.phone || "-"}</td>
                  <td>{r.customer?.email || "-"}</td>
                  <td>{r.customer?.address || "-"}</td>
                  <td>{formatCreated(r.customer)}</td>
                  <td>
                    {r.kind === "PPPoE" ? (
                      <button className="btn" onClick={() => enableAccount(r.accountNumber)}>
                        Enable
                      </button>
                    ) : (
                      <span style={{ opacity: 0.6 }}>—</span>
                    )}
                  </td>
                </tr>
              ))}
              {disabledCombined.length === 0 && (
                <tr>
                  <td colSpan={8} style={{ textAlign: "center" }}>
                    {loading ? "Loading…" : "No disabled accounts"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
