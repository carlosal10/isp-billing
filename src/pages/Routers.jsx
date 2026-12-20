import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/apiClient';
import { useAuth } from '../context/AuthContext';
import { useServer } from '../context/ServerContext';
import { Modal } from '../components/ui/Modal';
import { Field } from '../components/ui/Field';
import FupPanel from '../components/FupPanel';
import NetworkSubscribers from '../components/NetworkSubscribers';
import { sessionState, counterBytes } from '../lib/networkAccounting';
import RouterConnectionForm from '../components/RouterConnectionForm';
import WireGuardPanel from '../components/wireguard/WireGuardPanel';
import SubscriberImportPanel from '../components/import/SubscriberImportPanel';
import '../network.css';
const idOf = row => String(row.id || row._id);
export default function Routers() {
  const { role } = useAuth(), { servers, reload, selected, setSelected } = useServer();
  const [tab, setTab] = useState('routers'), [editing, setEditing] = useState(null), [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  const [sessions, setSessions] = useState([]), [loadingSessions, setLoadingSessions] = useState(false), [operations, setOperations] = useState([]), [loadingOperations, setLoadingOperations] = useState(false), [health, setHealth] = useState({}), [healthLoading, setHealthLoading] = useState({}), [refresh, setRefresh] = useState(0);
  const canManage = ['owner', 'admin'].includes(role);
  const rows = Array.isArray(servers) ? servers : [];
  useEffect(() => {
    if (tab !== 'accounting') return;
    setSessions([]); setError('');
    if (!selected) { setLoadingSessions(false); return; }
    let disposed = false;
    setLoadingSessions(true);
    api.get('/mikrotik/servers/' + selected + '/sessions').then(({ data }) => { if (!disposed) setSessions(data.sessions || []); })
      .catch(err => { if (!disposed) setError(err.response?.data?.error || 'Unable to load accounting.'); })
      .finally(() => { if (!disposed) setLoadingSessions(false); });
    return () => { disposed = true; };
  }, [selected, tab, refresh]);
  useEffect(() => {
    if (tab !== 'operations' || !canManage) return;
    let disposed = false;
    setLoadingOperations(true);
    api.get('/network/assignments/operations?limit=200').then(({ data }) => { if (!disposed) setOperations(data.items || []); })
      .catch(err => { if (!disposed) setError(err.response?.data?.error || 'Unable to load network operations.'); })
      .finally(() => { if (!disposed) setLoadingOperations(false); });
    return () => { disposed = true; };
  }, [tab, refresh]);
  async function action(work, success) {
    setBusy(true); setError(''); setMessage('');
    try { const result = await work(); setMessage(typeof success === 'function' ? success(result) : success); await reload(); setRefresh(value => value + 1); }
    catch (err) { setError(err.response?.data?.error || 'The operation could not be completed.'); }
    finally { setBusy(false); }
  }
  async function checkHealth(row) {
    const id = idOf(row);
    setHealthLoading(current => ({ ...current, [id]: true })); setError('');
    try {
      const { data } = await api.get('/mikrotik/status', { params: { serverId: id }, headers: { 'x-isp-server': id }, timeout: 45000 });
      setHealth(current => ({ ...current, [id]: data }));
    } catch (err) {
      setHealth(current => ({ ...current, [id]: { connected: false, error: err.response?.data?.error || 'Health check failed' } }));
    } finally { setHealthLoading(current => ({ ...current, [id]: false })); }
  }
  const sessionSummary = sessions.reduce((summary, row) => {
    const stale = sessionState(row) === 'stale';
    summary.total += 1; summary.active += row.status === 'active' && !stale ? 1 : 0; summary.stale += stale ? 1 : 0;
    summary.upload += counterBytes(row.uploadBytes); summary.download += counterBytes(row.downloadBytes);
    return summary;
  }, { total: 0, active: 0, stale: 0, upload: 0n, download: 0n });
  return <main className="workspace-page network-workspace">
    <header className="workspace-header"><div><span className="eyebrow">NETWORK OPERATIONS</span><h1>Network workspace</h1><p>Manage router connections, WireGuard VPN tunnels, and subscriber accounting.</p></div>
      {canManage && <button onClick={() => setEditing({})}>Add router</button>}</header>
    <nav className="network-tabs" aria-label="Network views">{[['routers', 'Routers'], ...(canManage ? [['wireguard', 'WireGuard VPN'], ['import', 'Import subscribers']] : []), ['subscribers', 'Subscribers'], ['accounting', 'RADIUS accounting'], ['fup', 'Fair usage'], ...(canManage ? [['operations', 'Operations']] : []), ['guide', 'Connection guide']].map(([key, label]) => <button key={key} className="secondary" aria-pressed={tab === key} onClick={() => { setTab(key); setError(''); setMessage(''); }}>{label}</button>)}</nav>
    {error && <div role="alert" className="notice error">{error}</div>}
    {message && <div role="status" className="notice">{message}</div>}
    {tab === 'wireguard' && canManage && <WireGuardPanel routers={rows} onRoutersChanged={reload} />}
    {tab === 'import' && canManage && <SubscriberImportPanel routers={rows} />}
    {tab === 'fup' && <FupPanel canManage={canManage} />}
    {tab === 'operations' && <section className="workspace-card"><h2>Network operations</h2><p>Router provisioning, FUP enforcement, retries, and failed operations are shown here.</p><button className="secondary" onClick={() => setRefresh(value => value + 1)} disabled={loadingOperations}>Refresh</button>{loadingOperations ? <p role="status">Loading operations…</p> : <div className="table-scroll" role="region" aria-label="Network operations" tabIndex={0}><table><thead><tr><th>Operation</th><th>State</th><th>Attempts</th><th>Error</th><th>Action</th></tr></thead><tbody>{operations.map(item => <tr key={item._id}><td>{item.operationType}<small>{new Date(item.createdAt).toLocaleString()}</small></td><td>{item.status}</td><td>{item.attempts}</td><td>{item.lastError || '—'}</td><td>{canManage && ['failed', 'dead-letter'].includes(item.status) && <button className="secondary" disabled={busy} onClick={() => action(() => api.post('/network/assignments/operations/' + item._id + '/retry'), 'Operation queued for retry.')}>Retry</button>}</td></tr>)}</tbody></table></div>}{!loadingOperations && !operations.length && <p className="empty-state">No network operations have been recorded.</p>}</section>}
    {tab === 'subscribers' && <NetworkSubscribers routers={rows} selected={selected} canManage={canManage} />}
    {tab === 'routers' && <section className="workspace-card"><h2>Router inventory</h2><p>A successful test verifies API access from the billing server. A saved address alone does not confirm connectivity.</p>
      {rows.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Router inventory"><table><thead><tr><th>Router</th><th>Management address</th><th>Connection checks</th><th>Actions</th></tr></thead><tbody>{rows.map(row => <tr key={idOf(row)}>
        <td><strong>{row.name}</strong><small>{row.site || 'No site assigned'}{row.primary ? ' · Default' : ''}</small></td>
        <td>{row.host}:{row.port}<small>{row.connectionMode === 'wireguard' ? <span className="wireguard-badge">WireGuard VPN</span> : null}{row.tls ? 'TLS verified on connect' : 'Private network API'}</small></td>
        <td>{(() => { const status = health[idOf(row)]; return status ? <><strong className={status.connected ? 'network-health-ok' : 'network-health-bad'}>{status.connected ? 'Connected' : 'Unavailable'}</strong><small>{status.connected ? [status.identity, status.uptime].filter(Boolean).join(' · ') || 'Router responded' : status.error || 'No response'}</small></> : <small>{row.lastVerifiedAt ? 'Last verified: ' + new Date(row.lastVerifiedAt).toLocaleString() : 'Not yet verified'}</small>; })()}</td>
        <td><div className="network-actions"><button className="secondary" disabled={busy} onClick={() => action(() => api.post('/mikrotik/servers/' + idOf(row) + '/test', {}, { timeout: 20000 }), response => 'Connection verified: ' + response.data.identity)}>Test {row.name}</button>
          <button className="secondary" disabled={healthLoading[idOf(row)]} onClick={() => checkHealth(row)}>{healthLoading[idOf(row)] ? 'Checking…' : 'Health'}</button>
          {canManage && <><button className="secondary" onClick={() => setEditing(row)}>Edit {row.name}</button><button className="secondary" onClick={() => setRemoving(row)}>Remove {row.name}</button></>}</div></td>
      </tr>)}</tbody></table></div> : <div className="empty-state"><h3>Connect your first router</h3><p>Use its LAN or WireGuard VPN tunnel address if the billing server has a private route to it.</p><button className="secondary" onClick={() => setTab(canManage ? 'wireguard' : 'guide')}>{canManage ? 'Configure WireGuard VPN' : 'View connection guide'}</button></div>}
      <div className="form-actions"><Link to="/pppoe">Manage local PPPoE users →</Link></div>
    </section>}
    {tab === 'accounting' && <section className="workspace-card"><h2>RADIUS session accounting</h2><p>Latest 100 session snapshots received from your trusted RADIUS integration. Accounting records report usage; they do not authenticate or disconnect subscribers.</p>
      <div className="network-select"><Field label="Accounting router"><select value={selected || ''} onChange={event => setSelected(event.target.value)}><option value="">Select a router</option>{rows.map(row => <option key={idOf(row)} value={idOf(row)}>{row.name}</option>)}</select></Field></div>
      <button className="secondary" onClick={() => setRefresh(value => value + 1)} disabled={!selected || loadingSessions}>Refresh accounting</button>
      {loadingSessions ? <p role="status">Loading accounting…</p> : sessions.length ? <><div className="network-metrics" aria-label="Accounting summary"><article><strong>{sessionSummary.active}</strong><small>Active sessions</small></article><article><strong>{sessionSummary.stale}</strong><small>Stale snapshots</small></article><article><strong>{sessionSummary.upload.toLocaleString()}</strong><small>Upload bytes · loaded sessions</small></article><article><strong>{sessionSummary.download.toLocaleString()}</strong><small>Download bytes · loaded sessions</small></article></div><div className="table-scroll" tabIndex={0} role="region" aria-label="RADIUS sessions"><table><thead><tr><th>Subscriber</th><th>State</th><th>Upload bytes</th><th>Download bytes</th><th>Last event</th></tr></thead><tbody>{sessions.map(row => { const stale = sessionState(row) === 'stale'; return <tr key={row._id}><td>{row.username}<small>{row.framedIp || 'No address reported'}</small></td><td><strong className={stale ? 'network-health-bad' : 'network-health-ok'}>{stale ? 'Stale' : row.status}</strong></td><td>{counterBytes(row.uploadBytes).toLocaleString()}</td><td>{counterBytes(row.downloadBytes).toLocaleString()}</td><td>{row.lastEventAt ? new Date(row.lastEventAt).toLocaleString() : 'No event time'}</td></tr>; })}</tbody></table></div></>
        : <p className="empty-state">No accounting snapshots received for this router. Connect your RADIUS exporter using an API key with the accounting scope.</p>}
      <p className="network-note">An active session becomes stale after 15 minutes without a newer event. Stale is not proof of disconnection. Records are retained for 90 days.</p>
    </section>}
    {tab === 'guide' && <section className="workspace-card"><h2>Choose the connection path</h2><div className="network-guide">
      <article><h3>WireGuard VPN · recommended</h3><p>Open the WireGuard VPN tab to configure your Linux VPS hub, auto-generate X25519 keys and tunnel IPs, and copy-paste RouterOS 7 or Linux/RADIUS configs. Works behind CGNAT/NAT without exposing API ports publicly.</p></article>
      <article><h3>Local deployment</h3><p>A billing backend on the router LAN or WireGuard VPS can connect directly to LAN or 10.77.0.x tunnel addresses. Opening the website from your laptop does not put a cloud backend on that LAN.</p></article>
      <article><h3>Direct management</h3><p>A public address or DDNS name can work with a reachable API-SSL port and strict firewall rules. DDNS names the router; it does not bypass NAT or CGNAT.</p></article>
    </div><h3>Where RADIUS fits</h3><p>Use FreeRADIUS for subscriber authentication, authorization and accounting. RouterOS sends requests to it (optionally over the same WireGuard tunnel). Keep API management over a private route for provisioning and operational checks. Local PPP secrets can take precedence over RADIUS accounts, so migration needs a staged pilot.</p>
    <p className="network-note">Use scripts/sync-wireguard-gateway.js with a network:wireguard API key on your Linux VPS to keep /etc/wireguard/wg0.conf synchronized automatically and stream live peer handshakes into the dashboard.</p></section>}
    <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? 'Edit router' : 'Add router'}>{editing && <RouterConnectionForm key={editing.id || 'new'} initial={editing.id ? editing : undefined} onSaved={text => { setEditing(null); setMessage(text); reload(); }} />}</Modal>
    <Modal open={!!removing} onClose={() => { if (!busy) setRemoving(null); }} title="Remove router"><p>Remove {removing?.name} from this workspace? This removes its saved management connection. It does not reconfigure the router.</p><div className="form-actions"><button disabled={busy} onClick={() => action(async () => { await api.delete('/mikrotik/servers/' + idOf(removing)); setRemoving(null); }, 'Router removed.')}>Confirm removal</button><button className="secondary" onClick={() => setRemoving(null)} disabled={busy}>Cancel</button></div></Modal>
  </main>;
}
