// src/components/CustomerDetailsModal.jsx
import React, { useEffect, useState } from "react";
import { Modal } from "./ui/Modal";
import { api } from "../lib/apiClient";
import CustomerCommunicationPreferencesCard from "./CustomerCommunicationPreferencesCard";
import CustomerPrivacyCard from "./CustomerPrivacyCard";
import CustomerPortalAccessCard from "./CustomerPortalAccessCard";
import CustomerActivationTimeline from "./CustomerActivationTimeline";

export default function CustomerDetailsModal({ open, onClose, customer, onUpdated }) {
  const [health, setHealth] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const isAnonymized = customer?.status === "anonymized" || customer?.privacyProfile?.isAnonymized === true;
    if (!open || !customer?.accountNumber || isAnonymized) {
      setHealth(null);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setHealth(null);
    setError(null);
    api
      .get(`/customers/health/${encodeURIComponent(customer.accountNumber)}`)
      .then(({ data }) => {
        if (!cancelled) setHealth(data);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message || "Failed to load health");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, customer?.accountNumber, customer?.privacyProfile?.isAnonymized, customer?.status]);

  if (!open || !customer) return null;

  const plan = customer.plan;
  const billingProfile = customer.billingProfile || {};
  const isAnonymized = customer.status === "anonymized" || customer.privacyProfile?.isAnonymized === true;

  const canToggle = !isAnonymized && customer.connectionType === "pppoe" && health && health.source !== "assignments" && typeof health.disabled === "boolean";

  const doEnable = async () => {
    if (!customer?.accountNumber) return;
    setSaving(true);
    try {
      await api.post(`/pppoe/${encodeURIComponent(customer.accountNumber)}/enable`);
      // refresh health
      const { data } = await api.get(`/customers/health/${encodeURIComponent(customer.accountNumber)}`);
      setHealth(data);
    } catch (e) {
      setError(e.message || "Enable failed");
    } finally {
      setSaving(false);
    }
  };

  const doDisable = async () => {
    if (!customer?.accountNumber) return;
    setSaving(true);
    try {
      await api.post(`/pppoe/${encodeURIComponent(customer.accountNumber)}/disable`, null, { params: { disconnect: true } });
      const { data } = await api.get(`/customers/health/${encodeURIComponent(customer.accountNumber)}`);
      setHealth(data);
    } catch (e) {
      setError(e.message || "Disable failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Customer Details"
      minWidth={520}
      minHeight={440}
      defaultSize={{ width: 720, height: 580 }}
    >
      <div style={{ display: 'grid', gap: 14 }}>
        {/* Header & status */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontWeight: 800, fontSize: 20, color: '#0f172a' }}>{customer.name || '-'}</div>
            <div style={{ color: '#334155', marginTop: 2 }}>Account #{customer.accountNumber || '-'}</div>
          </div>
          {!!health && health.source !== "assignments" && typeof health.disabled === "boolean" && (
            <span
              title={health.disabled ? 'Last reported router configuration disabled' : 'Last reported router configuration enabled'}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 8,
                borderRadius: 999, padding: '6px 12px',
                background: health.disabled ? '#fee2e2' : '#eafaf1',
                color: health.disabled ? '#991b1b' : '#166534', fontWeight: 800,
                border: `1px solid ${health.disabled ? '#fecaca' : '#bbf7d0'}`,
              }}
            >
              <span style={{ width: 10, height: 10, borderRadius: '50%', background: health.disabled ? '#ef4444' : '#16a34a' }} />
              {health.disabled ? 'Router disabled' : 'Router enabled'}
            </span>
          )}
        </div>

        {/* Info grid */}
        <div style={{
          display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 10,
          background: '#f8fafc', border: '1px solid #e6eaf2', borderRadius: 12, padding: 12
        }}>
          <div><div style={{ color: '#64748b', fontSize: 12 }}>Phone</div><div style={{ fontWeight: 700 }}>{customer.phone || '-'}</div></div>
          <div><div style={{ color: '#64748b', fontSize: 12 }}>Email</div><div style={{ fontWeight: 700 }}>{customer.email || '-'}</div></div>
          <div style={{ gridColumn: '1 / -1' }}><div style={{ color: '#64748b', fontSize: 12 }}>Address</div><div style={{ fontWeight: 700 }}>{customer.address || '-'}</div></div>
          <div><div style={{ color: '#64748b', fontSize: 12 }}>Plan</div><div style={{ fontWeight: 700 }}>{plan?.name || '-'}{plan?.speed ? ` • ${plan.speed}Mbps` : ''}</div></div>
          <div><div style={{ color: '#64748b', fontSize: 12 }}>Connection</div><div style={{ fontWeight: 700 }}>
            {customer.connectionType || '-'}
            {customer.connectionType === 'pppoe' && customer.pppoeConfig?.profile ? ` • ${customer.pppoeConfig.profile}` : ''}
            {customer.connectionType === 'static' && customer.staticConfig?.ip ? ` • ${customer.staticConfig.ip}` : ''}
          </div></div>
          <div><div style={{ color: '#64748b', fontSize: 12 }}>Billing Lead</div><div style={{ fontWeight: 700 }}>{billingProfile.invoiceLeadDays ?? 3} day(s)</div></div>
          <div><div style={{ color: '#64748b', fontSize: 12 }}>Autopay</div><div style={{ fontWeight: 700 }}>{billingProfile.autopayEnabled ? `${billingProfile.preferredPaymentMethod || 'mpesa'}${billingProfile.preferredPhoneNumber ? ` • ${billingProfile.preferredPhoneNumber}` : ''}` : 'Disabled'}</div></div>
          <div><div style={{ color: '#64748b', fontSize: 12 }}>Collections Policy</div><div style={{ fontWeight: 700 }}>{billingProfile.graceDays ?? 3} grace • retry every {billingProfile.retryIntervalDays ?? 2} day(s) • max {billingProfile.maxAutopayAttempts ?? 3}</div></div>
        </div>

        <CustomerActivationTimeline key={customer._id} customer={customer} />

        <CustomerPortalAccessCard customer={customer} onUpdated={onUpdated} />

        <CustomerCommunicationPreferencesCard customer={customer} onUpdated={onUpdated} />

        <CustomerPrivacyCard customer={customer} onUpdated={onUpdated} />

        {/* Health card */}
        <div style={{ border: '1px solid #e6eaf2', borderRadius: 12, padding: 12 }}>
          <div style={{ fontWeight: 800, color: '#0f172a', marginBottom: 8 }}>Router Health</div>
          {isAnonymized && <div style={{ color: '#64748b' }}>Router checks are disabled for anonymized customer records.</div>}
          {!isAnonymized && health?.source === "assignments" && <p style={{ color: '#64748b' }}>Legacy account controls are not supported for managed assignments. Review the linked service and its requested and confirmed state in Subscriber connectivity.</p>}
          {loading && <div>Loading health…</div>}
          {error && <div style={{ color: '#b91c1c' }}>{error}</div>}
          {!isAnonymized && !!health && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 10 }}>
              <div><div style={{ color: '#64748b', fontSize: 12 }}>Billing status</div><div style={{ fontWeight: 700 }}>{customer.status || 'unknown'}</div></div>
              {typeof health.online === 'boolean' && (
                <div><div style={{ color: '#64748b', fontSize: 12 }}>Network observation</div><div style={{ fontWeight: 700 }}>{health.online ? 'Seen' : 'Not observed'}</div></div>
              )}
              {health.uptime && (
                <div><div style={{ color: '#64748b', fontSize: 12 }}>Uptime</div><div style={{ fontWeight: 700 }}>{health.uptime}</div></div>
              )}
              {health.addressIp && (
                <div><div style={{ color: '#64748b', fontSize: 12 }}>IP</div><div style={{ fontWeight: 700 }}>{health.addressIp}</div></div>
              )}
              {(health.bytesIn || health.bytesOut) && (
                <div style={{ gridColumn: '1 / -1' }}>
                  <div style={{ color: '#64748b', fontSize: 12 }}>Usage</div>
                  <div style={{ fontWeight: 700 }}>In {Number(health.bytesIn || 0).toLocaleString()} • Out {Number(health.bytesOut || 0).toLocaleString()}</div>
                </div>
              )}
              {typeof health.deviceCount === 'number' && (
                <div><div style={{ color: '#64748b', fontSize: 12 }}>Devices</div><div style={{ fontWeight: 700 }}>{health.deviceCount}</div></div>
              )}
            </div>
          )}

          {canToggle && (
            <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
              {health?.disabled ? (
                <button disabled={saving} onClick={doEnable} className="btn">Enable Account</button>
              ) : (
                <button disabled={saving} onClick={doDisable} className="btn">Disable Account</button>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
