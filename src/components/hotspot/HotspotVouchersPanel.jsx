import React, { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/apiClient";
import { pendingHotspotRequest, confirmHotspotRequest } from "../../lib/hotspotRequestId";
import { Field } from "../ui/Field";

export default function HotspotVouchersPanel({ plans = [] }) {
  const [subTab, setSubTab] = useState("batches");
  const [batches, setBatches] = useState([]);
  const [promos, setPromos] = useState([]);
  const [captiveKit, setCaptiveKit] = useState(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  const [batchForm, setBatchForm] = useState({
    name: "",
    planId: "",
    quantity: "25",
    prefix: "SB",
    expiresAt: "",
  });

  const [promoForm, setPromoForm] = useState({
    code: "",
    discountType: "percent",
    discountValue: "10",
    maxUses: "0",
    minAmount: "0",
    description: "",
  });

  useEffect(() => {
    if (plans.length && !batchForm.planId) {
      setBatchForm((f) => ({ ...f, planId: String(plans[0]._id) }));
    }
  }, [plans, batchForm.planId]);

  const loadAll = useCallback(async () => {
    try {
      const [bRes, pRes, kRes] = await Promise.all([
        api.get("/hotspot/vouchers/batches"),
        api.get("/hotspot/vouchers/promos"),
        api.get("/hotspot/vouchers/captive-kit").catch(()=>({data:null})),
      ]);
      setBatches(Array.isArray(bRes.data?.batches) ? bRes.data.batches : []);
      setPromos(Array.isArray(pRes.data?.promos) ? pRes.data.promos : []);
      setCaptiveKit(kRes.data || null);
    } catch (err) {
      setStatus(`Failed to load hotspot tools: ${err?.response?.data?.error || err.message}`);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function handleCreateBatch(e) {
    e.preventDefault();
    setBusy(true);
    setStatus("");
    try {
      const ticket=await pendingHotspotRequest("batch",{...batchForm});
      const { data } = await api.post("/hotspot/vouchers/batches", {
        requestId:ticket.requestId,
        name: batchForm.name.trim(),
        planId: batchForm.planId,
        quantity: Number(batchForm.quantity),
        prefix: batchForm.prefix.trim() || "SB",
        expiresAt: batchForm.expiresAt || undefined,
      });
      confirmHotspotRequest(ticket);
      setStatus(`Created batch "${data.batch?.name}" with ${data.vouchers?.length || 0} vouchers.`);
      setBatchForm((f) => ({ ...f, name: "", expiresAt: "" }));
      await loadAll();
    } catch (err) {
      setStatus(err?.response?.data?.error || err.message || "Failed to generate voucher batch.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeBatch(batchId) {
    if (!window.confirm("Revoke all unused vouchers in this batch?")) return;
    setBusy(true);
    try {
      const { data } = await api.post(`/hotspot/vouchers/batches/${batchId}/revoke`);
      setStatus(`Revoked ${data.revokedCount} unused voucher(s).`);
      await loadAll();
    } catch (err) {
      setStatus(err?.response?.data?.error || "Failed to revoke batch.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDownloadCsv(batchId, name) {
    try {
      const res = await api.get(`/hotspot/vouchers/batches/${batchId}/export.csv`, {
        responseType: "blob",
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(name || "vouchers").replace(/\s+/g, "-").toLowerCase()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setStatus(err?.response?.data?.error || "CSV export failed.");
    }
  }

  async function handlePrintCards(batchId) {
    try {
      const res = await api.get(`/hotspot/vouchers/batches/${batchId}/cards`, {
        responseType: "text",
      });
      const win = window.open("", "_blank");
      if (win) {
        win.document.open();
        win.document.write(res.data);
        win.document.close();
      }
    } catch (err) {
      setStatus(err?.response?.data?.error || "Could not open printable voucher cards.");
    }
  }

  async function handleCreatePromo(e) {
    e.preventDefault();
    setBusy(true);
    setStatus("");
    try {
      await api.post("/hotspot/vouchers/promos", {
        code: promoForm.code.trim().toUpperCase(),
        discountType: promoForm.discountType,
        discountValue: Number(promoForm.discountValue),
        maxUses: Number(promoForm.maxUses || 0),
        minAmount: Number(promoForm.minAmount || 0),
        description: promoForm.description.trim(),
      });
      setStatus(`Promo code ${promoForm.code.trim().toUpperCase()} created.`);
      setPromoForm({
        code: "",
        discountType: "percent",
        discountValue: "10",
        maxUses: "0",
        minAmount: "0",
        description: "",
      });
      await loadAll();
    } catch (err) {
      setStatus(err?.response?.data?.error || "Failed to create promo code.");
    } finally {
      setBusy(false);
    }
  }

  async function handleTogglePromo(promo) {
    try {
      await api.patch(`/hotspot/vouchers/promos/${promo._id}`, {
        isActive: !promo.isActive,
      });
      await loadAll();
    } catch (err) {
      setStatus(err?.response?.data?.error || "Failed to update promo code.");
    }
  }

  async function handleDeletePromo(promoId) {
    if (!window.confirm("Delete this promo code?")) return;
    try {
      await api.delete(`/hotspot/vouchers/promos/${promoId}`);
      await loadAll();
    } catch (err) {
      setStatus(err?.response?.data?.error || "Failed to delete promo code.");
    }
  }

  function copyText(text, label) {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text);
      setStatus(`${label} copied to clipboard.`);
    }
  }

  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
        <button
          type="button"
          className={subTab === "batches" ? "btn-primary" : "btn-secondary"}
          onClick={() => setSubTab("batches")}
        >
          Voucher Batches ({batches.length})
        </button>
        <button
          type="button"
          className={subTab === "promos" ? "btn-primary" : "btn-secondary"}
          onClick={() => setSubTab("promos")}
        >
          Promo Codes ({promos.length})
        </button>
        <button
          type="button"
          className={subTab === "captive" ? "btn-primary" : "btn-secondary"}
          onClick={() => setSubTab("captive")}
        >
          MikroTik Captive Kit
        </button>
      </div>

      {status ? <p className="status-msg">{status}</p> : null}

      {subTab === "batches" ? (
        <div>
          <form onSubmit={handleCreateBatch} style={{ marginBottom: 18 }}>
            <fieldset>
              <legend>Generate Prepaid Voucher Batch</legend>
              <Field label="Batch Name">
                <input
                  type="text"
                  value={batchForm.name}
                  onChange={(e) => setBatchForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="e.g. Kiosk Batch A"
                  required
                />
              </Field>
              <Field label="Hotspot Plan">
                <select
                  value={batchForm.planId}
                  onChange={(e) => setBatchForm((f) => ({ ...f, planId: e.target.value }))}
                  required
                >
                  <option value="">Select plan</option>
                  {plans.map((p) => (
                    <option key={p._id} value={p._id}>
                      {p.name} — KES {p.price} ({p.duration})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Quantity (1-1000)">
                <input
                  type="number"
                  min="1"
                  max="1000"
                  value={batchForm.quantity}
                  onChange={(e) => setBatchForm((f) => ({ ...f, quantity: e.target.value }))}
                  required
                />
              </Field>
              <Field label="Code Prefix">
                <input
                  type="text"
                  maxLength={6}
                  value={batchForm.prefix}
                  onChange={(e) => setBatchForm((f) => ({ ...f, prefix: e.target.value.toUpperCase() }))}
                  placeholder="SB"
                />
              </Field>
              <Field label="Batch Expiry (optional)">
                <input
                  type="date"
                  value={batchForm.expiresAt}
                  onChange={(e) => setBatchForm((f) => ({ ...f, expiresAt: e.target.value }))}
                />
              </Field>
              <button type="submit" disabled={busy || !plans.length}>
                {busy ? "Generating…" : "Generate Vouchers"}
              </button>
            </fieldset>
          </form>

          {batches.length === 0 ? (
            <p>No voucher batches created yet.</p>
          ) : (
            <table className="table" style={{ width: "100%" }}>
              <thead>
                <tr>
                  <th>Batch</th>
                  <th>Plan</th>
                  <th>Unused / Active / Revoked</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b._id}>
                    <td>
                      <strong>{b.name}</strong>
                      <div style={{ fontSize: 12, opacity: 0.75 }}>Prefix: {b.prefix}</div>
                    </td>
                    <td>
                      {b.plan?.name} (KES {b.unitPrice})
                    </td>
                    <td>
                      {b.stats?.unused ?? 0} / {b.stats?.active ?? 0} / {b.stats?.revoked ?? 0}{b.stats?.provisioning>0? ` · ${b.stats.provisioning} pending review`:""}
                    </td>
                    <td style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button type="button" onClick={() => handlePrintCards(b._id)}>
                        Print Cards
                      </button>
                      <button type="button" onClick={() => handleDownloadCsv(b._id, b.name)}>
                        CSV
                      </button>
                      {b.status === "active" ? (
                        <button type="button" onClick={() => handleRevokeBatch(b._id)}>
                          Revoke
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : null}

      {subTab === "promos" ? (
        <div>
          <form onSubmit={handleCreatePromo} style={{ marginBottom: 18 }}>
            <fieldset>
              <legend>Create Promo Code</legend>
              <Field label="Code">
                <input
                  type="text"
                  value={promoForm.code}
                  onChange={(e) => setPromoForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
                  placeholder="WELCOME20"
                  required
                />
              </Field>
              <Field label="Discount Type">
                <select
                  value={promoForm.discountType}
                  onChange={(e) => setPromoForm((f) => ({ ...f, discountType: e.target.value }))}
                >
                  <option value="percent">Percent (%)</option>
                  <option value="fixed">Fixed (KES)</option>
                </select>
              </Field>
              <Field label="Discount Value">
                <input
                  type="number"
                  min="1"
                  value={promoForm.discountValue}
                  onChange={(e) => setPromoForm((f) => ({ ...f, discountValue: e.target.value }))}
                  required
                />
              </Field>
              <Field label="Max Uses (0 = unlimited)">
                <input
                  type="number"
                  min="0"
                  value={promoForm.maxUses}
                  onChange={(e) => setPromoForm((f) => ({ ...f, maxUses: e.target.value }))}
                />
              </Field>
              <Field label="Min Order Amount (KES)">
                <input
                  type="number"
                  min="0"
                  value={promoForm.minAmount}
                  onChange={(e) => setPromoForm((f) => ({ ...f, minAmount: e.target.value }))}
                />
              </Field>
              <button type="submit" disabled={busy}>
                Create Promo
              </button>
            </fieldset>
          </form>

          {promos.length === 0 ? (
            <p>No promo codes configured.</p>
          ) : (
            <table className="table" style={{ width: "100%" }}>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Discount</th>
                  <th>Uses</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {promos.map((p) => (
                  <tr key={p._id}>
                    <td><code>{p.code}</code></td>
                    <td>
                      {p.discountType === "percent"
                        ? `${p.discountValue}%`
                        : `KES ${p.discountValue}`}
                    </td>
                    <td>
                      {p.usedCount} / {p.maxUses || "∞"}
                    </td>
                    <td>{p.isActive ? "Active" : "Paused"}</td>
                    <td style={{ display: "flex", gap: 6 }}>
                      <button type="button" onClick={() => handleTogglePromo(p)}>
                        {p.isActive ? "Pause" : "Activate"}
                      </button>
                      <button type="button" onClick={() => handleDeletePromo(p._id)}>
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : null}

      {subTab === "captive" && captiveKit ? (
        <div>
          <p>
            <strong>Public Captive Portal URL:</strong>{" "}
            <a href={captiveKit.portalUrl} target="_blank" rel="noreferrer">
              {captiveKit.portalUrl}
            </a>
          </p>
          <h4>1. MikroTik Hotspot <code>login.html</code></h4>
          <p style={{ fontSize: 13 }}>
            Upload this file to your router&apos;s <code>flash/hotspot/login.html</code> directory.
          </p>
          <textarea
            readOnly
            rows={8}
            style={{ width: "100%", fontFamily: "monospace", fontSize: 12 }}
            value={captiveKit.loginHtml}
          />
          <button
            type="button"
            style={{ marginTop: 6, marginBottom: 14 }}
            onClick={() => copyText(captiveKit.loginHtml, "login.html")}
          >
            Copy login.html
          </button>

          <h4>2. RouterOS Walled Garden Script</h4>
          <textarea
            readOnly
            rows={6}
            style={{ width: "100%", fontFamily: "monospace", fontSize: 12 }}
            value={captiveKit.walledGardenScript}
          />
          <button
            type="button"
            style={{ marginTop: 6 }}
            onClick={() => copyText(captiveKit.walledGardenScript, "Walled-garden script")}
          >
            Copy Walled-Garden Script
          </button>
        </div>
      ) : null}
    </div>
  );
}
