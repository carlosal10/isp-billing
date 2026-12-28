import { Field } from "../components/ui/Field";
import React, { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/apiClient";
import "./Login.css";
import TenantAdministrationLinks from "./TenantAdministrationLinks";

export default function AccountSettings() {
  const { user,logout,role } = useAuth();
  const [email, setEmail] = useState(user?.email || "");
  const [emailPassword,setEmailPassword]=useState("");
  const emailChanged=email.trim().toLowerCase()!==String(user?.email||"").toLowerCase();
  const [displayName, setDisplayName] = useState(user?.displayName || "");
  const [busyEmail, setBusyEmail] = useState(false);
  const [busyPw, setBusyPw] = useState(false);
  const [msgEmail, setMsgEmail] = useState("");
  const [msgPw, setMsgPw] = useState("");
  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [newPw2, setNewPw2] = useState("");

  // Tenant subdomain management (moved from Payment Integration)
  const [subdomain, setSubdomain] = useState("");
  const [subMsg, setSubMsg] = useState("");
  const [savingSub, setSavingSub] = useState(false);

  // Tenant account number prefix
  const [prefix, setPrefix] = useState("");
  const [prefixMsg, setPrefixMsg] = useState("");

  // Tenant static IP pool
  const [poolText, setPoolText] = useState("");
  const [poolMsg, setPoolMsg] = useState("");
  const [savingPool, setSavingPool] = useState(false);

  // White-label branding
  const [branding, setBranding] = useState({
    logoUrl: "",
    primaryColor: "#0f766e",
    accentColor: "#0284c7",
    supportPhone: "",
    supportWhatsapp: "",
    supportEmail: "",
    customDomain: "",
    portalWelcome: "",
    receiptFooter: "",
  });
  const [brandingMsg, setBrandingMsg] = useState("");
  const [savingBranding, setSavingBranding] = useState(false);

  async function saveProfile(e) {
    e.preventDefault();
    setMsgEmail("");
    setBusyEmail(true);
    try {
      const {data}=await api.put("/account/email",{email,displayName,...(emailChanged?{currentPassword:emailPassword}:{})});
      setEmailPassword("");
      setMsgEmail("Profile updated successfully.");
      if(data.reauthenticate)await logout();
    } catch (e) {
      setMsgEmail(e?.message || "Failed to update profile");
    } finally {
      setBusyEmail(false);
    }
  }

  async function changePassword(e) {
    e.preventDefault();
    setMsgPw("");
    if (newPw !== newPw2 || newPw.length < 8) {
      setMsgPw("Passwords do not match or too short.");
      return;
    }
    setBusyPw(true);
    try {
      const {data}=await api.put("/account/password", { currentPassword: currentPw, newPassword: newPw });
      setMsgPw("Password changed successfully.");
      if(data.reauthenticate)await logout();
      setCurrentPw("");
      setNewPw("");
      setNewPw2("");
    } catch (e) {
      setMsgPw(e?.message || "Failed to change password");
    } finally {
      setBusyPw(false);
    }
  }

  useEffect(() => {
    async function loadTenant() {
      try {
        const { data } = await api.get("/tenant/me");
        setSubdomain(data?.subdomain || "");
        setPrefix(data?.accountPrefix || "");
        const list = Array.isArray(data?.staticIpPool) ? data.staticIpPool : [];
        setPoolText(list.join("\n"));
        if (data?.branding) {
          setBranding((prev) => ({ ...prev, ...data.branding }));
        }
        setSubMsg("");
      } catch (e) {
        setSubMsg(e?.message || "Failed to load tenant");
      }
    }
    loadTenant();
  }, []);

  async function saveBranding(e) {
    e.preventDefault();
    setSavingBranding(true);
    setBrandingMsg("");
    try {
      await api.put("/tenant/branding", branding);
      setBrandingMsg("Branding saved.");
    } catch (e) {
      setBrandingMsg(`Failed: ${e?.response?.data?.error || e?.message || "Save error"}`);
    } finally {
      setSavingBranding(false);
    }
  }

  async function saveSubdomain(e) {
    e.preventDefault();
    setSavingSub(true);
    setSubMsg("");
    try {
      const { data } = await api.put("/tenant/subdomain", { subdomain });
      setSubMsg(data?.url ? `Saved. URL: ${data.url}` : "Saved");
    } catch (e) {
      setSubMsg(`Failed: ${e?.message || "Save error"}`);
    } finally {
      setSavingSub(false);
    }
  }

  return (
    <div className="settings-page" style={{ maxWidth: 720, margin: '24px auto', padding: '0 16px' }}>
      <h2 style={{ marginTop: 0 }}>Account Settings</h2>
      <TenantAdministrationLinks role={role} />

      <form onSubmit={saveSubdomain} className="space-y-3" aria-label="Tenant Subdomain">
        <h3 style={{ margin: 0 }}>Tenant Subdomain</h3>
        <p className="helper-text">Set your subdomain (e.g., "acme" → acme.your-root-domain)</p>
        <Field label="subdomain"><input
          type="text"
          value={subdomain}
          onChange={(e) => setSubdomain(e.target.value.toLowerCase())}
          placeholder="subdomain"
          required
        /></Field>
        <button type="submit" disabled={savingSub}>{savingSub ? 'Saving…' : 'Save subdomain'}</button>
        {subMsg && (
          <div className="helper-text" style={{ color: subMsg.startsWith('Failed') ? '#ef4444' : '#16a34a' }}>{subMsg}</div>
        )}
      </form>

      <form onSubmit={async (e) => {
        e.preventDefault();
        setPoolMsg("");
        setSavingPool(true);
        try {
          const payload = { pool: poolText };
          const { data } = await api.put('/tenant/static/ip-pool', payload);
          const saved = Array.isArray(data?.staticIpPool) ? data.staticIpPool : [];
          setPoolText(saved.join('\n'));
          setPoolMsg(`Saved ${saved.length} IPv4 addresses`);
        } catch (e) {
          setPoolMsg(e?.message || 'Failed to save static IP pool');
        } finally {
          setSavingPool(false);
        }
      }} className="space-y-3" aria-label="Static IP Pool">
        <h3 style={{ margin: 0 }}>Static IP Pool</h3>
        <p className="helper-text">
          Provide a list of IPv4 addresses (one per line). When creating a static customer and leaving the IP empty,
          the system auto-assigns the first unused IP from this pool.
        </p>
        <textarea
          value={poolText}
          onChange={(e) => setPoolText(e.target.value)}
          placeholder={"e.g.\n192.168.10.10\n192.168.10.11\n192.168.10.12"}
          rows={8}
          style={{ width: '100%', fontFamily: 'monospace' }}
        />
        <button type="submit" disabled={savingPool}>{savingPool ? 'Saving…' : 'Save pool'}</button>
        {poolMsg && (
          <div className="helper-text" style={{ color: poolMsg.startsWith('Failed') ? '#ef4444' : '#16a34a' }}>{poolMsg}</div>
        )}
      </form>

      <form onSubmit={async (e) => {
        e.preventDefault();
        setPrefixMsg("");
        try {
          await api.put('/tenant/account/prefix', { prefix });
          setPrefixMsg('Prefix saved');
        } catch (e) {
          setPrefixMsg(e?.message || 'Failed to save prefix');
        }
      }} className="space-y-3" aria-label="Account Number Prefix">
        <h3 style={{ margin: 0 }}>Account Number Prefix</h3>
        <p className="helper-text">Optional prefix prepended to generated account numbers (e.g., FML- or FUNNET-)</p>
        <Field label="Account number prefix"><input
          type="text"
          value={prefix}
          onChange={(e) => setPrefix(e.target.value.toUpperCase())}
          placeholder="e.g., FML-"
        /></Field>
        <button type="submit">Save prefix</button>
        {prefixMsg && (
          <div className="helper-text" style={{ color: prefixMsg.startsWith('Failed') ? '#ef4444' : '#16a34a' }}>{prefixMsg}</div>
        )}
      </form>

      <form onSubmit={saveBranding} className="space-y-3" aria-label="White-Label Branding">
        <h3 style={{ margin: 0 }}>White-Label Branding</h3>
        <p className="helper-text">
          Customize how your ISP appears on the Hotspot Captive Portal, Customer Portal, PayLinks, and printed vouchers/receipts.
        </p>
        <Field label="Logo URL">
          <input
            type="url"
            value={branding.logoUrl}
            onChange={(e) => setBranding((b) => ({ ...b, logoUrl: e.target.value }))}
            placeholder="https://cdn.example.com/logo.png"
          />
        </Field>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Field label="Primary Color">
            <input
              type="color"
              value={branding.primaryColor}
              onChange={(e) => setBranding((b) => ({ ...b, primaryColor: e.target.value }))}
            />
          </Field>
          <Field label="Accent Color">
            <input
              type="color"
              value={branding.accentColor}
              onChange={(e) => setBranding((b) => ({ ...b, accentColor: e.target.value }))}
            />
          </Field>
        </div>
        <Field label="Support Phone">
          <input
            type="tel"
            value={branding.supportPhone}
            onChange={(e) => setBranding((b) => ({ ...b, supportPhone: e.target.value }))}
            placeholder="+254700123456"
          />
        </Field>
        <Field label="Support WhatsApp">
          <input
            type="tel"
            value={branding.supportWhatsapp}
            onChange={(e) => setBranding((b) => ({ ...b, supportWhatsapp: e.target.value }))}
            placeholder="+254700123456"
          />
        </Field>
        <Field label="Support Email">
          <input
            type="email"
            value={branding.supportEmail}
            onChange={(e) => setBranding((b) => ({ ...b, supportEmail: e.target.value }))}
            placeholder="support@yourisp.co.ke"
          />
        </Field>
        <Field label="Custom Domain (optional)">
          <input
            type="text"
            value={branding.customDomain}
            onChange={(e) => setBranding((b) => ({ ...b, customDomain: e.target.value.toLowerCase() }))}
            placeholder="portal.yourisp.co.ke"
          />
        </Field>
        <Field label="Portal Welcome Message">
          <input
            type="text"
            value={branding.portalWelcome}
            onChange={(e) => setBranding((b) => ({ ...b, portalWelcome: e.target.value }))}
            placeholder="Fast, reliable fiber & Wi-Fi."
          />
        </Field>
        <Field label="Receipt / Invoice Footer">
          <input
            type="text"
            value={branding.receiptFooter}
            onChange={(e) => setBranding((b) => ({ ...b, receiptFooter: e.target.value }))}
            placeholder="Thank you for choosing our network."
          />
        </Field>
        <button type="submit" disabled={savingBranding}>
          {savingBranding ? "Saving…" : "Save branding"}
        </button>
        {brandingMsg && (
          <div className="helper-text" style={{ color: brandingMsg.startsWith("Failed") ? "#ef4444" : "#16a34a" }}>
            {brandingMsg}
          </div>
        )}
      </form>

      <form onSubmit={saveProfile} className="space-y-3" aria-label="Profile">
        <h3 style={{ margin: 0 }}>Profile</h3>
        <Field label="Display name"><input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Display name" /></Field>
        <Field label="Email"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" /></Field>
        {emailChanged&&<Field label="Confirm current password to change email" hint="Changing your sign-in email signs out existing sessions."><input type="password" autoComplete="current-password" value={emailPassword} onChange={e=>setEmailPassword(e.target.value)} required /></Field>}
        <button type="submit" disabled={busyEmail||(emailChanged&&!emailPassword)}>{busyEmail ? 'Saving…' : 'Save profile'}</button>
        {msgEmail && (
          <div className="helper-text" style={{ color: msgEmail.includes('success') ? '#16a34a' : '#ef4444' }}>{msgEmail}</div>
        )}
      </form>

      <form onSubmit={changePassword} className="space-y-3" aria-label="Password">
        <h3 style={{ margin: 0 }}>Change Password</h3>
        <Field label="Current password"><input type="password" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} placeholder="Current password" /></Field>
        <Field label="New password (min 8 chars)"><input type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} placeholder="New password (min 8 chars)" /></Field>
        <Field label="Confirm new password"><input type="password" value={newPw2} onChange={(e) => setNewPw2(e.target.value)} placeholder="Confirm new password" /></Field>
        <button type="submit" disabled={busyPw}>{busyPw ? 'Saving…' : 'Change password'}</button>
        {msgPw && (
          <div className="helper-text" style={{ color: msgPw.includes('success') ? '#16a34a' : '#ef4444' }}>{msgPw}</div>
        )}
      </form>
    </div>
  );
}
