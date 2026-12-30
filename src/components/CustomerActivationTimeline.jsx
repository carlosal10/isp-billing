import React, { useEffect, useState } from 'react';
import { api } from '../lib/apiClient';
import { useAuth } from '../context/AuthContext';

function when(value) {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  return Number.isFinite(+date) ? date.toLocaleString() : 'Not recorded';
}
function label(value) {
  return String(value || 'unknown').replace(/[-._]/g, ' ');
}
function amount(value, currency) {
  return typeof value === 'number' && currency ? currency + ' ' + value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : 'Not recorded';
}
function SummaryField({ title, children }) {
  return <div><dt style={{ color: '#64748b', fontSize: 12 }}>{title}</dt><dd style={{ margin: 0, fontWeight: 700 }}>{children}</dd></div>;
}

export default function CustomerActivationTimeline({ customer }) {
  const { role, status, ispId } = useAuth();
  const customerId = customer?._id;
  const permitted = status === 'auth' && !!ispId && ['owner', 'admin'].includes(role) && !!customerId && customer.status !== 'anonymized' && !customer.privacyProfile?.isAnonymized;
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  const scope = JSON.stringify([ispId, customerId, revision, customer?.status, customer?.expiryDate]);
  const view = result?.scope === scope ? result : null;
  useEffect(() => {
    if (!permitted) { setResult(null); return; }
    let disposed = false;
    api.get('/customers/' + encodeURIComponent(customerId) + '/activation-timeline')
      .then(({ data }) => {
        if (disposed) return;
        if (data?.customerId !== customerId) throw new Error('Customer identity could not be verified');
        setResult({ scope, data });
      })
      .catch(() => { if (!disposed) setResult({ scope, error: true }); });
    return () => { disposed = true; };
  }, [customerId, permitted, scope]);

  if (!permitted) return null;
  const data = view?.data;
  return <section aria-label="Activation timeline" style={{ border: '1px solid #e6eaf2', borderRadius: 12, padding: 12, marginBottom: 12 }}>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
      <h2 style={{ margin: 0, fontSize: 18 }}>Activation timeline</h2>
      <button className="btn" onClick={() => setRevision(n => n + 1)} disabled={!view}>Refresh timeline</button>
    </div>
    <p style={{ color: '#475569' }}>Recorded financial settlement, requested service and last confirmed provisioning are separate. This is not a live internet connectivity check.</p>
    {!view && <p role="status">Loading activation timeline…</p>}
    {view?.error && <p role="alert">Activation timeline unavailable. Billing and provisioning cannot be verified from this view.</p>}
    {data && <>
      <p style={{ color: '#64748b' }}>Read at {when(data.generatedAt)}. Records may change independently.</p>
      <h3>Billing and entitlement</h3>
      <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10 }}>
        <SummaryField title="Stored billing status">{label(data.billing.storedStatus)}</SummaryField>
        <SummaryField title="Stored expiry">{when(data.billing.storedExpiry)}</SummaryField>
        <SummaryField title="Stored billing access">{data.billing.storedAccessAllowed ? 'Allowed' : 'Not allowed'}</SummaryField>
        <SummaryField title="Verified settlement coverage">{label(data.billing.settlement)}</SummaryField>
        <SummaryField title="Verified entitlement through">{when(data.billing.verifiedEntitlementThrough)}</SummaryField>
      </dl>
      {data.billing.settlementInvoiceId && <p><small>Entitlement invoice ID {data.billing.settlementInvoiceId}</small></p>}
      <p>Verified settlement requires an eligible positive invoice fully covered by valid applied payments or credits. The financial result alone does not prove access was applied.</p>
      {data.billing.billingMismatch && <p role="status" style={{ color: '#92400e', fontWeight: 700 }}>Stored billing access differs from verified settlement. Review the invoice and reconciliation history before changing service.</p>}
      <h3>Current managed services</h3>
      {!data.currentAssignments.length && <p>No current managed service recorded. Unlinked connectivity remains unverified.</p>}
      {data.currentAssignments.map(row => <div key={row.id} style={{ padding: 10, marginBottom: 8, background: '#f8fafc', borderRadius: 8 }}>
        <strong>{label(row.accessType)} · {label(row.authenticationMode)}</strong>
        <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 8 }}>
          <SummaryField title="Manual state">{label(row.manualState)}</SummaryField>
          <SummaryField title="Billing policy">{label(row.billingState)}</SummaryField>
          <SummaryField title="Fair usage state">{label(row.fupState)}</SummaryField>
          <SummaryField title="Requested provisioning">{label(row.requested)}</SummaryField>
          <SummaryField title="Last recorded observation">{label(row.lastRecordedObservation)}</SummaryField>
          <SummaryField title="Last confirmed provisioning">{label(row.confirmed)}</SummaryField>
          <SummaryField title="Confirmed at">{when(row.confirmedAt)}</SummaryField>
          <SummaryField title="Confirmation result">{label(row.confirmation)}</SummaryField>
          <SummaryField title="Assignment created">{when(row.createdAt)}</SummaryField>
          <SummaryField title="Assignment updated">{when(row.updatedAt)}</SummaryField>
        </dl>
        <small>Service ID {row.id}</small>
      </div>)}
      {data.limits.moreAssignments && <p>More managed services exist; review Subscriber connectivity for all services.</p>}
      <h3>Access synchronization</h3>
      {data.accessSync ? <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 8 }}>
        <SummaryField title="Queue status">{label(data.accessSync.status)}</SummaryField>
        <SummaryField title="Last updated">{when(data.accessSync.updatedAt)}</SummaryField>
        <SummaryField title="Completed at">{when(data.accessSync.completedAt)}</SummaryField>
        <SummaryField title="Next scheduled attempt">{when(data.accessSync.nextAttemptAt)}</SummaryField>
      </dl> : <p>No access synchronization record. This does not establish successful activation.</p>}
      <h3>Recent invoice records</h3>
      {!data.recentInvoices.length && <p>No invoice records found.</p>}
      <ul>{data.recentInvoices.map(row => <li key={row.id}>
        <strong>{label(row.status)}</strong> · balance {amount(row.balanceDue, row.currency)} of {amount(row.total, row.currency)} · updated {when(row.updatedAt)}<br />
        <small>Issued {when(row.issueDate)} · Due {when(row.dueDate)} · Invoice ID {row.id}</small>
      </li>)}</ul>
      {data.limits.moreInvoices && <p>Latest {data.limits.recent} by update time shown; older invoices are omitted.</p>}
      <h3>Recent network work</h3>
      {!data.recentOperations.length && <p>No network operation records found.</p>}
      <ul>{data.recentOperations.map(row => <li key={row.id}>
        <strong>{label(row.kind)}</strong> · {label(row.status)} · updated {when(row.updatedAt)}<br />
        <small>Created {when(row.createdAt)} · Completed {when(row.completedAt)} · Next attempt {when(row.nextAttemptAt)} · Service ID {row.assignmentId || 'Not recorded'}</small>
      </li>)}</ul>
      {data.limits.moreOperations && <p>Latest {data.limits.recent} by update time shown; older network work is omitted.</p>}
      <p style={{ color: '#475569' }}>Review invoice settlement in Finance &gt; Reconciliation and service confirmation in Subscriber connectivity. Never create a new payment simply to recover a network operation.</p>
    </>}
  </section>;
}
