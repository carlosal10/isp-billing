import { Field } from "./ui/Field";
// src/components/HotspotModal.jsx
import React, { useEffect, useState } from "react";
import { FaTimes } from "react-icons/fa";
import { MdAdd } from "react-icons/md";
import { AiOutlineEdit } from "react-icons/ai";
import { RiDeleteBinLine } from "react-icons/ri";
import "./HotspotModal.css";
import { api } from "../lib/apiClient";
import HotspotVouchersPanel from "./hotspot/HotspotVouchersPanel";
import ResellerPanel from "./resellers/ResellerPanel";


export default function HotspotModal({ isOpen = false, onClose, standalone = false }) {
  const visible = standalone || isOpen;
  const [activeTab, setActiveTab] = useState("plans");
  const [plans, setPlans] = useState([]);
  const [routers,setRouters]=useState([]);
  const [editing,setEditing]=useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const [form, setForm] = useState({
    name: "",
    price: "",
    duration: "",
    speed: "",
    server: "",
    profile: "",
    secret: "",
    routerId:"",
    deviceLimit: "1",
  });





  useEffect(() => {
    if (!visible) return;
    setMsg("");
    loadPlans();
    api.get("/mikrotik/servers").then(({data})=>setRouters(Array.isArray(data?.servers)?data.servers:[])).catch(()=>setRouters([]));
  }, [visible]);

  async function loadPlans() {
    try {
      const { data } = await api.get("/hotspot-plans");
      setPlans(Array.isArray(data) ? data : []);
      setMsg("");
    } catch (e) {
      console.error("Load hotspot plans failed:", e?.__debug || e);
      setMsg(`❌ Failed to load plans${e?.message ? `: ${e.message}` : ""}`);
    }
  }

  function onChange(e) {
    const { name, value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    try {
      const payload = {
        name: form.name.trim(),
        price: Number(form.price),
        duration: form.duration.trim(), // e.g. "1h", "1d", "30d"
        speed: form.speed.trim(),       // e.g. "2M/1M"
        server: form.server.trim(),
        profile: form.profile.trim(),
        routerId:form.routerId,
        ...(form.secret.trim()?{secret:form.secret.trim()}:{}),
        deviceLimit: Number(form.deviceLimit || 1),
      };

      const { data } = await (editing?api.put(`/hotspot-plans/${editing}`,payload):api.post("/hotspot-plans", payload, {
        headers: { "Content-Type": "application/json" },
      }));

      setMsg(data?.message || "✅ Plan saved");
      setEditing(null);
      setForm({
        name: "",
        price: "",
        duration: "",
        speed: "",
        server: "",
        profile: "",
        secret: "",
        routerId:"",
        deviceLimit: "1",
      });
      await loadPlans();
    } catch (e) {
      console.error("Add hotspot plan failed:", e?.__debug || e);
      setMsg(`❌ Failed to add plan${e?.message ? `: ${e.message}` : ""}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id) {
    if (!id) return;
    if (!window.confirm("Delete this plan?")) return;

    setBusy(true);
    setMsg("");
    try {
      const { data } = await api.delete(`/hotspot-plans/${id}`);
      setMsg(data?.message || "✅ Plan deleted");
      await loadPlans();
    } catch (e) {
      console.error("Delete hotspot plan failed:", e?.__debug || e);
      setMsg(`❌ Failed to delete plan${e?.message ? `: ${e.message}` : ""}`);
    } finally {
      setBusy(false);
    }
  }

  if (!visible) return null;

  const content = (
      <div  className={`modal-content ${standalone ? "tool-page-card" : "dialog-surface"}`}>
        {!standalone ? (
          <span className="close" onClick={onClose} >
            <FaTimes />
          </span>
        ) : null}

        <h2>Configure Hotspot Plan</h2>
        <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
          <button
            type="button"
            className={activeTab === "plans" ? "btn-primary" : "btn-secondary"}
            onClick={() => setActiveTab("plans")}
          >
            Hotspot Plans
          </button>
          <button
            type="button"
            className={activeTab === "vouchers" ? "btn-primary" : "btn-secondary"}
            onClick={() => setActiveTab("vouchers")}
          >
            Vouchers, Promos &amp; Captive Kit
          </button>
          <button
            type="button"
            className={activeTab === "resellers" ? "btn-primary" : "btn-secondary"}
            onClick={() => setActiveTab("resellers")}
          >
            Resellers &amp; Agents
          </button>
        </div>

        {activeTab === "vouchers" ? (
          <HotspotVouchersPanel plans={plans} />
        ) : activeTab === "resellers" ? (
          <ResellerPanel plans={plans} />
        ) : (
        <>
        {msg && <p className="status-msg">{msg}</p>}

        <form id="hotspotPlanForm" onSubmit={handleSubmit}>
          <fieldset>
            <legend>Plan Details</legend>
            <Field label="Plan Name"><input
              type="text"
              name="name"
              value={form.name}
              onChange={onChange}
              placeholder="Plan Name"
              required
            /></Field>
            <Field label="Price (KES)"><input
              type="number"
              name="price"
              value={form.price}
              onChange={onChange}
              placeholder="Price (KES)"
              min="0"
              step="1"
              required
            /></Field>
            <Field label="Duration (e.g., 1h, 1d, 30d)"><input
              type="text"
              name="duration"
              value={form.duration}
              onChange={onChange}
              placeholder="Duration (e.g., 1h, 1d, 30d)"
              required
            /></Field>
            <Field label="Speed (e.g., 2M/1M)"><input
              type="text"
              name="speed"
              value={form.speed}
              onChange={onChange}
              placeholder="Speed (e.g., 2M/1M)"
              required
            /></Field>
          </fieldset>

          <fieldset>
            <legend>MikroTik Hotspot Settings</legend>
            <Field label="Router"><select name="routerId" value={form.routerId} onChange={onChange} required><option value="">Choose a saved router</option>{routers.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
            <Field label="Hotspot Server"><input
              type="text"
              name="server"
              value={form.server}
              onChange={onChange}
              placeholder="Hotspot Server"
              required
            /></Field>
            <Field label="Hotspot Profile"><input
              type="text"
              name="profile"
              value={form.profile}
              onChange={onChange}
              placeholder="Hotspot Profile"
              required
            /></Field>
            <Field label="Shared Secret (optional)"><input
              type="password"
              autoComplete="new-password"
              name="secret"
              value={form.secret}
              onChange={onChange}
              placeholder="Shared Secret (optional)"
            /></Field>
          </fieldset>

          <button type="submit" disabled={busy}>
            <MdAdd className="inline-icon" /> {busy ? "Saving…" : editing?"Update Plan":"Save Plan"}
          </button>
          {editing&&<button type="button" onClick={()=>{setEditing(null);setForm({name:"",price:"",duration:"",speed:"",server:"",profile:"",secret:"",routerId:"",deviceLimit:"1"});}}>Cancel edit</button>}
        </form>

        <div className="table-container">
          <h3>Available Hotspot Plans</h3>
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Price</th>
                <th>Duration</th>
                <th>Speed</th>
                <th>Server</th>
                <th>Profile</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {Array.isArray(plans) && plans.length > 0 ? (
                plans.map((plan) => (
                  <tr key={plan._id}>
                    <td>{plan.name}</td>
                    <td>{plan.price}</td>
                    <td>{plan.duration}</td>
                    <td>{plan.speed}</td>
                    <td>{plan.server}</td>
                    <td>{plan.profile}</td>
                    <td>
                      <button type="button" className="action-btn edit" title="Edit plan" onClick={()=>{setEditing(plan._id);setForm({name:plan.name||"",price:String(plan.price??""),duration:plan.duration||"",speed:plan.speed||"",server:plan.server||"",profile:plan.profile||"",secret:"",routerId:plan.routerId||"",deviceLimit:String(plan.deviceLimit||1)});}}>
                        <AiOutlineEdit />
                      </button>
                      <button
                        className="action-btn delete"
                        onClick={() => handleDelete(plan._id)}
                        title="Delete"
                      >
                        <RiDeleteBinLine />
                      </button>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan="7" style={{ textAlign: "center" }}>
                    No plans found
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        </>
        )}
      </div>
  );

  return standalone ? <section className="tool-page-shell">{content}</section> : <div className="modal-overlay">{content}</div>;
}
