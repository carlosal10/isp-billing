import React, { useEffect, useState, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../lib/apiClient';
import { useCustomerBrowser, CUSTOMER_SEARCH_MAX_LENGTH } from '../hooks/useCustomerBrowser';
import { useAuth } from '../context/AuthContext';
import { useServer } from '../context/ServerContext';
import { Field } from './ui/Field';
import { Modal } from './ui/Modal';
import CustomerBillingForm from './CustomerBillingForm';
import CustomerDetailsPanel from './CustomerDetailsPanel';
import NetworkSubscribers from './NetworkSubscribers';
import '../network.css';
export default function CustomersModal({ isOpen = false, onClose, standalone = false }) {
  const [plans, setPlans] = useState([]);
  const [busy, setBusy] = useState(false), [editingLoading, setEditingLoading] = useState(false);
  const [detail, setDetail] = useState({});
  const editRequest = useRef(null);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null), [archiving, setArchiving] = useState(null), [refresh, setRefresh] = useState(0);
  const [params, setParams] = useSearchParams();
  const { role, ispId } = useAuth(), { servers, selected } = useServer();
  const visible = standalone || isOpen, canManage = ['owner', 'admin'].includes(role);
  const browser = useCustomerBrowser(visible, query.trim(), ispId);
  const customerId = params.get('customerId');
  const detailKey = JSON.stringify([ispId, customerId, refresh]);
  const current = detail.key === detailKey ? detail.customer : null;
  const detailError = detail.key === detailKey ? detail.error : null;
  useEffect(() => {
    if (!visible) return;
    let disposed = false;
    const controller = new AbortController();
    setPlans([]);
    api.get('/plans', { signal: controller.signal })
      .then(({ data }) => { if (!disposed) setPlans(Array.isArray(data) ? data : data.plans || []); })
      .catch(e => { if (!disposed) setError(e.message); });
    return () => { disposed = true; controller.abort(); };
  }, [visible, ispId]);
  useEffect(() => { if (refresh) browser.reload(); }, [refresh]); // refresh after saves, archival and portal updates
  useEffect(() => {
    if (!visible || !customerId) { setDetail({}); return; }
    const controller = new AbortController();
    let disposed = false;
    api.get('/customers/by-id/' + encodeURIComponent(customerId), { signal: controller.signal })
      .then(({ data }) => {
        if (String(data?._id) !== customerId) throw new Error('Invalid customer details.');
        if (!disposed) setDetail({ key: detailKey, customer: data });
      })
      .catch(e => { if (!disposed) setDetail({ key: detailKey, error: e.response?.data?.message || e.message }); });
    return () => { disposed = true; controller.abort(); };
  }, [visible, customerId, detailKey]);

  useEffect(() => {
    setEditingLoading(false);
    setEditing(null);
    setArchiving(null);
    return () => { editRequest.current?.abort(); editRequest.current = null; };
  }, [visible, ispId]);

  async function editCustomer(summary) {
    editRequest.current?.abort();
    const controller = new AbortController();
    editRequest.current = controller;
    setEditingLoading(true);
    setError('');
    try {
      const { data } = await api.get('/customers/by-id/' + encodeURIComponent(summary._id), { signal: controller.signal });
      if (String(data?._id) !== String(summary._id)) throw new Error('Invalid customer details.');
      if (!controller.signal.aborted) setEditing(data);
    } catch (e) {
      if (!controller.signal.aborted) setError(e.response?.data?.message || e.message);
    } finally {
      if (editRequest.current === controller) { editRequest.current = null; setEditingLoading(false); }
    }
  }

  async function action(work, message) {
    setBusy(true); setError(''); setNotice('');
    try { await work(); setNotice(message); setRefresh(n => n + 1); } catch (e) { setError(e.response?.data?.message || e.message); } finally { setBusy(false); }
  }
  async function save(body) {
    const payload = { ...body }; if (!payload.accountNumber.trim()) delete payload.accountNumber;
    await action(async () => {
      const { data } = editing?._id ? await api.put('/customers/' + editing._id, payload) : await api.post('/customers', payload);
      setParams({ customerId: data.customer._id }); setEditing(null);
    }, 'Customer saved. Add or link a service below when ready.');
  }
  if (!visible) return null;
  const content = <>
    <header className="workspace-header"><div><span className="eyebrow">WORKSPACE</span><h1>Customers</h1><p>Customer identity and billing, with one shared workflow for linked network services.</p></div>{canManage && <button className="primary" disabled={editingLoading || busy} onClick={() => { setError(''); setEditing({}); }}>Add customer</button>}</header>
    {error && !editing && !archiving && <p role="alert" className="notice error">{error}</p>}
    {notice && <p role="status" className="notice">{notice}</p>}
    <section className="workspace-card"><h2>Customer directory</h2><Field label="Search customers"><input value={query} maxLength={CUSTOMER_SEARCH_MAX_LENGTH} onChange={e => { browser.reset(); setQuery(e.target.value); }} placeholder="Name, account number, email or phone" /></Field>
      {browser.loading ? <p role="status">Loading customers…</p> : browser.error ? <p role="alert">{browser.error} <button onClick={browser.reload}>Retry</button></p> : <div className="table-scroll" role="region" aria-label="Customers" tabIndex={0}><table><thead><tr><th>Customer</th><th>Billing plan</th><th>Billing status</th><th>Actions</th></tr></thead><tbody>
        {browser.items.map(c => <tr key={c._id}><td><strong>{c.name}</strong><small>{c.accountNumber}</small></td><td>{c.plan?.name || 'No plan'}<small>{c.connectionType}</small></td><td>{c.status}<small>{c.expiryDate ? 'Expires ' + new Date(c.expiryDate).toLocaleDateString() : 'No active entitlement recorded'}</small></td><td><div className="network-actions">
          <button className="secondary" onClick={() => setParams({ customerId: c._id })}>View customer</button>
          {canManage && c.status !== 'archived' && <><button className="secondary" disabled={editingLoading} onClick={() => editCustomer(c)}>Edit billing details</button><button className="secondary" onClick={() => { setError(''); setArchiving(c); }}>Archive</button></>}
        </div></td></tr>)}
      </tbody></table></div>}
      {!browser.loading && !browser.error && !browser.items.length && <p className="empty-state">{query.trim() ? 'No matching customers.' : 'No customers on this page.'}</p>}
      <div className="network-actions" aria-label="Customer pages">
        <button className="secondary" disabled={browser.loading || browser.page === 1} onClick={browser.previous}>Previous</button>
        <span role="status">Page {browser.page} · {browser.items.length} customers on this page</span>
        <button className="secondary" disabled={browser.loading || !browser.hasNext} onClick={browser.next}>Next</button>
      </div>
    </section>
    {customerId && !current && !detailError && <p role="status">Loading customer details…</p>}
    {detailError && <p role="alert">{detailError} <button onClick={() => setRefresh(n => n + 1)}>Retry</button></p>}
    {current && <><CustomerDetailsPanel customer={current} onClose={() => setParams({})} onUpdated={() => setRefresh(n => n + 1)} />
      {current.status !== 'archived' && <NetworkSubscribers key={current._id + ':' + refresh} customerId={current._id} routers={servers || []} selected={selected} canManage={canManage} />}
    </>}
    <Modal open={!!editing} onClose={() => { if (!busy) setEditing(null); }} title={editing?._id ? 'Edit customer billing details' : 'Add customer'}>
      {editing && <>{error && <p role="alert" className="notice error">{error}</p>}<CustomerBillingForm key={editing._id || 'new'} customer={editing._id ? editing : undefined} plans={plans} busy={busy} onSave={save} onCancel={() => setEditing(null)} /></>}
    </Modal>
    <Modal open={!!archiving} onClose={() => { if (!busy) setArchiving(null); }} title="Archive customer">
      <p>Archive {archiving?.name}? Release all linked services and confirm removal first. Billing history is retained. Existing unlinked legacy services must be linked and released before archival.</p>
      {error && <p role="alert" className="notice error">{error}</p>}
      <div className="form-actions"><button disabled={busy} onClick={() => action(async () => { await api.delete('/customers/' + archiving._id); setArchiving(null); }, 'Customer archived; billing history retained.')}>Confirm archival</button><button className="secondary" disabled={busy} onClick={() => setArchiving(null)}>Cancel</button></div>
    </Modal>
  </>;
  return standalone ? <main className="workspace-page network-workspace">{content}</main> : <Modal open={isOpen} onClose={onClose} title="Customers">{content}</Modal>;
}
