import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/apiClient';
import { useAuth } from '../context/AuthContext';

const PAGE = 25;
function date(value) {
  if (!value) return 'Not recorded';
  const d = new Date(value);
  return Number.isFinite(+d) ? d.toLocaleString() : 'Not recorded';
}
const title = value => String(value || 'unknown').replace(/[-._]/g, ' ');
const guidance = {
  failed: 'Review the current billing and subscriber state with the platform operator before approved recovery. This retained failure may be superseded.',
  overdue: 'Review current entitlement, requested service and the authorized worker/router management path. Do not assume an outage.',
  leased: 'A recorded lease has not expired. Do not interfere with possibly running work.',
  'retry-scheduled': 'A later attempt is recorded. Do not assume the worker is running.',
  due: 'Due within the observation window; check again before escalating.',
  'unverified-schedule': 'The schedule or lease timestamp is missing or invalid. Verify the work record with the platform operator.',
};
const validPage = data => data && Array.isArray(data.items) && data.items.length <= PAGE &&
  (data.nextCursor === null || typeof data.nextCursor === 'string' && /^[a-f0-9]{24}$/i.test(data.nextCursor));

export default function AccessWorkDiagnostics() {
  const { status, role, ispId } = useAuth();
  const allowed = status === 'auth' && ['owner','admin'].includes(role) && !!ispId;
  const [openedScope, setOpenedScope] = useState(null);
  const opened = allowed && openedScope === ispId;
  const [queue, setQueue] = useState('access');
  const [view, setView] = useState('overdue');
  const [nav, setNav] = useState({ scope: null, cursors: [null] });
  const [revision, setRevision] = useState(0);
  const cursors = nav.scope === ispId ? nav.cursors : [null];
  const cursor = cursors.at(-1);
  const key = JSON.stringify([ispId, queue, view, cursor, revision]);
  const [result, setResult] = useState(null);
  const current = opened && result?.key === key ? result : null;

  useEffect(() => {
    if (openedScope !== null && (!allowed || openedScope !== ispId)) setOpenedScope(null);
  }, [allowed, ispId, openedScope]);

  useEffect(() => {
    if (!opened) { setResult(null); return; }
    let cancelled = false;
    const controller = new AbortController();
    const params = { queue, view, limit: PAGE, ...(cursor ? { cursor } : {}) };
    api.get('/ops-health/access-work', { params, signal: controller.signal })
      .then(({ data }) => {
        if (!validPage(data) || data.queue !== queue || data.view !== view) throw Error('Unexpected diagnostic response');
        if (!cancelled) setResult({ key, data });
      })
      .catch(() => { if (!cancelled) setResult({ key, error: true }); });
    return () => { cancelled = true; controller.abort(); };
  }, [opened, key, queue, view, cursor]);

  if (!allowed) return null;
  function reset() { setNav({ scope: ispId, cursors: [null] }); }
  function open() { reset(); setQueue('access'); setView('overdue'); setOpenedScope(ispId); setRevision(n => n + 1); }
  return <section aria-label="Access work diagnostics" style={{ background:'#fff', border:'1px solid #e2e8f0', borderRadius:18, padding:20 }}>
    <h2 style={{ marginTop:0 }}>Access work diagnostics</h2>
    <p>Read-only queue review. A due or failed work record is not proof of a subscriber outage or a running worker. Records may change independently; no retry or network operation is triggered here.</p>
    {!opened ? <button className="btn" onClick={open}>Review access work</button> : <>
      <div style={{ display:'flex', gap:10, flexWrap:'wrap', alignItems:'end' }}>
        <label>Work queue <select value={queue} onChange={e=>{ reset();setQueue(e.target.value); }}><option value="access">Access synchronization</option><option value="network">Network operations</option></select></label>
        <label>Work filter <select value={view} onChange={e=>{ reset();setView(e.target.value); }}><option value="overdue">Overdue (more than 10 minutes)</option><option value="failed">Recorded failures</option><option value="open">All unresolved work</option></select></label>
        <button className="secondary" onClick={()=>setRevision(n=>n+1)} disabled={!current}>Refresh work</button>
        <button className="secondary" onClick={()=>setOpenedScope(null)}>Close review</button>
      </div>
      {!current && <p role="status">Loading work records…</p>}
      {current?.error && <p role="alert">Access work could not be verified. Refresh to try again; do not interpret missing results as zero outstanding work.</p>}
      {current?.data && <>
        <p>Read at {date(current.data.generatedAt)}. Page {cursors.length} · {current.data.items.length} work record(s), not distinct customers. Ordered by record ID, not due time.</p>
        {!current.data.items.length && <p>No matching records on this page. This does not confirm service or worker health.</p>}
        {!!current.data.items.length && <ul style={{ listStyle:'none', padding:0, display:'grid', gap:10 }}>
          {current.data.items.map(row=><li key={row.id} style={{ padding:12, border:'1px solid #e2e8f0', borderRadius:10, overflowWrap:'anywhere' }}>
            <strong>{title(row.kind)} · {title(row.classification)}</strong>
            <p>Recorded status: {title(row.status)} · Attempts: {row.attempts ?? 'Not recorded'}</p>
            <p>Created: {date(row.createdAt)} · Updated: {date(row.updatedAt)} · Next attempt: {date(row.nextAttemptAt)} · Lease: {title(row.leaseState)} · Lease expiry: {date(row.leaseUntil)}</p>
            <p>{row.customer ? <Link to={'/customers?customerId='+encodeURIComponent(row.customer.id)}>Review customer {row.customer.id.slice(-6)} ({title(row.customer.status)})</Link> : 'Customer reference unavailable.'}</p>
            {row.assignment ? <p>Assignment {row.assignment.id.slice(-6)} · {title(row.assignment.authenticationMode)} · Requested: {title(row.assignment.requested)} · Last confirmed provisioning: {title(row.assignment.confirmed)} at {date(row.assignment.confirmedAt)}. Not a live connection test.</p>
              : queue==='network' && <p>Exact assignment reference unavailable; no confirmation inferred.</p>}
            <p>{guidance[row.classification] || 'Review the record before acting.'}</p>
            <small>Work ID {row.id}</small>
          </li>)}
        </ul>}
        <div style={{ display:'flex', gap:10, flexWrap:'wrap' }}>
          <button className="secondary" disabled={cursors.length<=1} onClick={()=>setNav({scope:ispId,cursors:cursors.slice(0,-1)})}>Previous work page</button>
          <button className="secondary" disabled={!current.data.nextCursor || cursors.includes(current.data.nextCursor)} onClick={()=>setNav({scope:ispId,cursors:[...cursors,current.data.nextCursor]})}>Next work page</button>
        </div>
      </>}
    </>}
  </section>;
}
