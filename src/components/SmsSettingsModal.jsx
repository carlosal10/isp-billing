import React, { useCallback, useEffect, useMemo, useState } from "react";
import { FaTimes } from "react-icons/fa";
import { api } from "../lib/apiClient";
import "./SmsSettingsModal.css";
import { SmsPaylinkTab } from "./sms/SmsPaylinkTab";
import { SmsProviderSettingsTab } from "./sms/SmsProviderSettingsTab";
import { SmsTemplatesTab } from "./sms/SmsTemplatesTab";
import {
  DEFAULT_TEMPLATES,
  mergeTemplates,
  normalizeSmsSettings,
  resolveShortLink,
} from "./sms/smsSettingsUtils";

export default function SmsSettingsModal({ isOpen = false, onClose, standalone = false }) {
  const visible = standalone || isOpen;
  const [tab, setTab] = useState("settings"); // settings | templates | paylink
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState("");

  const [settings, setSettings] = useState(() => normalizeSmsSettings());
  const [templates, setTemplates] = useState(DEFAULT_TEMPLATES);

  const [customers, setCustomers] = useState([]);
  const [plans, setPlans] = useState([]);
  const [pick, setPick] = useState({ customerId: "", planId: "", dueAt: "" });
  const [created, setCreated] = useState({ url: "", token: "", shortUrl: "", shortPath: "" });
  const [sendMsg, setSendMsg] = useState("");

  const shortLink = useMemo(() => resolveShortLink(created), [created]);
  const longLink = created?.url || "";

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [s, t] = await Promise.all([
        api.get("/sms/settings").catch(() => ({ data: {} })),
        api.get("/sms/templates").catch(() => ({ data: [] })),
      ]);
      if (s.data && Object.keys(s.data).length) {
        setSettings(normalizeSmsSettings(s.data));
      }
      if (Array.isArray(t.data) && t.data.length) {
        setTemplates((prev) => mergeTemplates(prev, t.data));
      }
    } catch (e) {
      setMsg(e?.message || "Failed to load SMS settings");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    setMsg("");
    setSendMsg("");
    setCreated({ url: "", token: "", shortUrl: "", shortPath: "" });
    loadAll();
  }, [visible, loadAll]);

  const loadCatalog = useCallback(async () => {
    try {
      const [c, p] = await Promise.all([api.get("/customers"), api.get("/plans")]);
      setCustomers(Array.isArray(c.data) ? c.data : []);
      setPlans(Array.isArray(p.data) ? p.data : []);
    } catch {
      /* noop */
    }
  }, []);

  useEffect(() => {
    if (visible && tab === "paylink") loadCatalog();
  }, [visible, tab, loadCatalog]);

  useEffect(() => {
    if (!pick.customerId) return;
    const c = customers.find((x) => x._id === pick.customerId);
    const planId = c?.plan?._id || c?.plan || "";
    setPick((prev) => ({ ...prev, planId: planId || "" }));
  }, [pick.customerId, customers]);

  async function saveSettings() {
    setLoading(true);
    setMsg("");
    try {
      const { data } = await api.post("/sms/settings", settings);
      if (data?.settings) setSettings(normalizeSmsSettings(data.settings));
      setMsg("Settings saved");
    } catch (e) {
      setMsg(e?.message || "Failed to save settings");
    } finally {
      setLoading(false);
    }
  }

  async function saveTemplate(item) {
    setLoading(true);
    setMsg("");
    try {
      await api.post("/sms/templates", {
        type: item.type,
        language: item.language,
        body: item.body,
        active: item.active,
      });
      setMsg(`${item.type} template saved`);
    } catch (e) {
      setMsg(e?.message || "Failed to save template");
    } finally {
      setLoading(false);
    }
  }

  async function createPaylink() {
    setLoading(true);
    setMsg("");
    setCreated({ url: "", token: "", shortUrl: "", shortPath: "" });
    try {
      const { data } = await api.post("/paylink/admin/create", pick);
      setCreated(data || {});
    } catch (e) {
      setMsg(e?.message || "Failed to create paylink");
    } finally {
      setLoading(false);
    }
  }

  async function sendPaymentLink() {
    setLoading(true);
    setSendMsg("");
    try {
      await api.post("/sms/send", {
        customerId: pick.customerId,
        planId: pick.planId,
        templateType: "payment-link",
        dueAt: pick.dueAt || undefined,
      });
      setSendMsg("Payment link SMS sent");
    } catch (e) {
      setSendMsg(e?.message || "Failed to send SMS");
    } finally {
      setLoading(false);
    }
  }

  const copyLink = useCallback(async (link) => {
    if (!link) {
      setMsg("Nothing to copy");
      return;
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(link);
      } else {
        const el = document.createElement("textarea");
        el.value = link;
        el.setAttribute("readonly", "");
        el.style.position = "absolute";
        el.style.left = "-9999px";
        document.body.appendChild(el);
        el.select();
        document.execCommand("copy");
        document.body.removeChild(el);
      }
      setMsg("Paylink copied to clipboard");
    } catch (e) {
      setMsg(e?.message || "Unable to copy link");
    }
  }, []);

  if (!visible) return null;

  const content = (
    <div className={`ps-modal ${standalone ? "tool-page-card" : "dialog-surface"}`}>
      {!standalone ? (
        <button onClick={onClose} className="ps-close" aria-label="Close">
          <FaTimes size={18} />
        </button>
      ) : null}

      <header className="ps-head">
        <span className="ps-chip">Messaging</span>
        <h2>SMS & Paylinks</h2>
      </header>

      <div className="ps-tabs">
        {["settings", "templates", "paylink"].map((k) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`ps-tab ${tab === k ? "active" : ""}`}
            type="button"
          >
            {k[0].toUpperCase() + k.slice(1)}
          </button>
        ))}
      </div>

      {msg && (
        <p className={`ps-msg ${/saved|sent|created|success/i.test(msg) ? "ok" : "err"}`}>{msg}</p>
      )}
      {loading && <p className="ps-loading">Working…</p>}

      <div className="ps-form">
        {tab === "settings" && (
          <SmsProviderSettingsTab
            settings={settings}
            onChangeSettings={setSettings}
            onSave={saveSettings}
          />
        )}

        {tab === "templates" && (
          <SmsTemplatesTab
            templates={templates}
            onChangeTemplates={setTemplates}
            onSaveTemplate={saveTemplate}
          />
        )}

        {tab === "paylink" && (
          <SmsPaylinkTab
            customers={customers}
            plans={plans}
            pick={pick}
            onChangePick={setPick}
            shortLink={shortLink}
            longLink={longLink}
            sendMsg={sendMsg}
            onCreatePaylink={createPaylink}
            onSendPaymentLink={sendPaymentLink}
            onCopyLink={copyLink}
          />
        )}
      </div>
    </div>
  );

  return standalone ? (
    <section className="tool-page-shell">{content}</section>
  ) : (
    <div
      className="ps-overlay"
      onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}
    >
      {content}
    </div>
  );
}
