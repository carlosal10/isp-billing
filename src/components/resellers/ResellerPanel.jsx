import React, { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/apiClient";
import { pendingHotspotRequest, confirmHotspotRequest } from "../../lib/hotspotRequestId";
import { Field } from "../ui/Field";

export default function ResellerPanel({ plans = [] }) {
  const [resellers, setResellers] = useState([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [form, setForm] = useState({
    name: "",
    code: "",
    phone: "",
    commissionPercent: "10",
  });
  const [selectedId, setSelectedId] = useState("");
  const [topupAmount, setTopupAmount] = useState("1000");
  const [topupRef, setTopupRef] = useState("");
  const [issuePlanId, setIssuePlanId] = useState("");
  const [issueQty, setIssueQty] = useState("10");

  useEffect(() => {
    if (plans.length && !issuePlanId) {
      setIssuePlanId(String(plans[0]._id));
    }
  }, [plans, issuePlanId]);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get("/resellers");
      const list = Array.isArray(data?.resellers) ? data.resellers : [];
      setResellers(list);
      if (list.length && !selectedId) setSelectedId(String(list[0]._id));
    } catch (err) {
      setStatus(err?.response?.data?.error || "Failed to load resellers.");
    }
  }, [selectedId]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreate(e) {
    e.preventDefault();
    setBusy(true);
    setStatus("");
    try {
      await api.post("/resellers", {
        name: form.name.trim(),
        code: form.code.trim(),
        phone: form.phone.trim(),
        commissionPercent: Number(form.commissionPercent || 10),
      });
      setStatus(`Reseller "${form.name.trim()}" created.`);
      setForm({ name: "", code: "", phone: "", commissionPercent: "10" });
      await load();
    } catch (err) {
      setStatus(err?.response?.data?.error || "Failed to create reseller.");
    } finally {
      setBusy(false);
    }
  }

  async function handleTopup(e) {
    e.preventDefault();
    if (!selectedId) return;
    setBusy(true);
    setStatus("");
    try {
      const ticket=await pendingHotspotRequest("topup",{selectedId,topupAmount,topupRef});
      const { data } = await api.post(`/resellers/${selectedId}/topup`, {
        requestId:ticket.requestId,
        amount: Number(topupAmount),
        reference: topupRef.trim(),
      });
      confirmHotspotRequest(ticket);
      setStatus(`Credited KES ${topupAmount}. New balance: KES ${data.reseller?.floatBalance}.`);
      setTopupRef("");
      await load();
    } catch (err) {
      setStatus(err?.response?.data?.error || err.message || "Top-up failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleIssueBatch(e) {
    e.preventDefault();
    if (!selectedId || !issuePlanId) return;
    setBusy(true);
    setStatus("");
    try {
      const ticket=await pendingHotspotRequest("purchase",{selectedId,issuePlanId,issueQty});
      const { data } = await api.post(`/resellers/${selectedId}/vouchers/purchase`, {
        requestId:ticket.requestId,
        planId: issuePlanId,
        quantity: Number(issueQty),
      });
      confirmHotspotRequest(ticket);
      setStatus(
        `Issued ${data.vouchersCount} vouchers (Net debit KES ${data.pricing?.netDebit}, Commission KES ${data.pricing?.commissionAmount}). Remaining float: KES ${data.reseller?.floatBalance}.`
      );
      await load();
    } catch (err) {
      setStatus(err?.response?.data?.error || err.message || "Voucher issuance failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: 12 }}>
      {status ? <p className="status-msg">{status}</p> : null}

      <form onSubmit={handleCreate} style={{ marginBottom: 16 }}>
        <fieldset>
          <legend>Add Reseller / Hotspot Agent</legend>
          <Field label="Agent Name">
            <input
              type="text"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="e.g. Kiosk Westlands"
              required
            />
          </Field>
          <Field label="Agent Code">
            <input
              type="text"
              value={form.code}
              onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
              placeholder="e.g. KW01"
            />
          </Field>
          <Field label="Phone">
            <input
              type="tel"
              value={form.phone}
              onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
              placeholder="07XXXXXXXX"
            />
          </Field>
          <Field label="Commission (%)">
            <input
              type="number"
              min="0"
              max="80"
              value={form.commissionPercent}
              onChange={(e) => setForm((f) => ({ ...f, commissionPercent: e.target.value }))}
            />
          </Field>
          <button type="submit" disabled={busy}>
            Create Agent
          </button>
        </fieldset>
      </form>

      {resellers.length > 0 ? (
        <>
          <table className="table" style={{ width: "100%", marginBottom: 16 }}>
            <thead>
              <tr>
                <th>Agent</th>
                <th>Code</th>
                <th>Commission</th>
                <th>Float Balance</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {resellers.map((r) => (
                <tr key={r._id}>
                  <td>{r.name}</td>
                  <td><code>{r.code}</code></td>
                  <td>{r.commissionPercent}%</td>
                  <td><strong>KES {r.floatBalance}</strong></td>
                  <td>{r.status}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 14 }}>
            <form onSubmit={handleTopup}>
              <fieldset>
                <legend>Top Up Agent Float</legend>
                <Field label="Agent">
                  <select value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
                    {resellers.map((r) => (
                      <option key={r._id} value={r._id}>
                        {r.name} (KES {r.floatBalance})
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Amount (KES)">
                  <input
                    type="number"
                    min="1"
                    value={topupAmount}
                    onChange={(e) => setTopupAmount(e.target.value)}
                    required
                  />
                </Field>
                <Field label="M-Pesa / Receipt Ref">
                  <input
                    type="text"
                    value={topupRef}
                    onChange={(e) => setTopupRef(e.target.value)}
                    placeholder="e.g. QWE123ABC"
                  />
                </Field>
                <button type="submit" disabled={busy}>
                  Credit Float
                </button>
              </fieldset>
            </form>

            <form onSubmit={handleIssueBatch}>
              <fieldset>
                <legend>Sell Voucher Batch from Float</legend>
                <Field label="Plan">
                  <select value={issuePlanId} onChange={(e) => setIssuePlanId(e.target.value)}>
                    {plans.map((p) => (
                      <option key={p._id} value={p._id}>
                        {p.name} — KES {p.price}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Quantity">
                  <input
                    type="number"
                    min="1"
                    max="1000"
                    value={issueQty}
                    onChange={(e) => setIssueQty(e.target.value)}
                    required
                  />
                </Field>
                <button type="submit" disabled={busy || !plans.length}>
                  Issue Agent Vouchers
                </button>
              </fieldset>
            </form>
          </div>
        </>
      ) : (
        <p>No resellers added yet.</p>
      )}
    </div>
  );
}
