import React, {useState} from 'react';
import {api} from '../../lib/apiClient';
import {Field} from '../ui/Field';
import {Modal} from '../ui/Modal';

export default function ManagedWireGuardPanel({managed,routers,onRefresh,onRoutersChanged}){
  const [routerId,setRouterId]=useState(''),[peerPublicKey,setPeerPublicKey]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[revoke,setRevoke]=useState(null);
  const available=routers.filter(r=>r.connectionMode==='wireguard'&&Number(r.port)===8728&&!r.tls&&!(managed.staticRouterIds||[]).includes(String(r.id||r._id)));
  const entries=managed.enrollments||[];
  const gateway=managed.gateway||{};
  async function act(fn,ok){
    setBusy(true);setError('');setMessage('');
    try{const result=await fn();setMessage(typeof ok==='function'?ok(result):ok);await onRefresh?.();}
    catch(e){setError(e.response?.data?.error||'Unable to complete managed WireGuard operation.');}
    finally{setBusy(false);}
  }
  return <section className="workspace-card">
    <div className="workspace-header"><div><h2>SwiftBridge managed WireGuard</h2><p>Private network access for your workspace. The platform allocates a unique tunnel address and approves each router independently.</p></div><button className="secondary" disabled={busy} onClick={onRefresh}>Refresh</button></div>
    {error&&<div className="notice error" role="alert">{error}</div>}
    {message&&<div className="notice" role="status">{message}</div>}
    {!managed.enabled?<p role="status">Managed enrollment is not open yet. Contact your platform administrator; do not configure or rotate the shared hub.</p>:<>
      <dl><dt>Gateway endpoint</dt><dd>{gateway.endpointHost}:{gateway.udpPort}</dd><dt>Hub tunnel address</dt><dd>{gateway.hubAddress}</dd><dt>Gateway public key</dt><dd><code style={{overflowWrap:'anywhere'}}>{gateway.hubPublicKey}</code></dd></dl>
      {(managed.staticRouterIds||[]).length>0&&<p role="status">Existing legacy router connections continue to operate unchanged. They cannot be enrolled here until the platform approves a migration.</p>}
      <p>On the MikroTik, create a dedicated WireGuard interface and copy only its public key. Never share its private key. Use the gateway public key and endpoint as the peer, the allocated address as the interface address, and the hub address as the allowed destination.</p>
      <form className="network-form" onSubmit={e=>{e.preventDefault();act(async()=>{await api.post('/network/wireguard/managed/enrollments',{routerId,peerPublicKey:peerPublicKey.trim()});setPeerPublicKey('');setRouterId('');},'Address reserved. Configure your router and await platform approval.');}}>
        <div className="network-form-grid">
          <Field label="Saved WireGuard router"><select value={routerId} onChange={e=>setRouterId(e.target.value)} required><option value="">Select a router</option>{available.filter(r=>!entries.some(x=>x.routerId===String(r.id||r._id))).map(r=><option key={r.id||r._id} value={r.id||r._id}>{r.name}</option>)}</select></Field>
          <Field label="Router WireGuard public key"><input value={peerPublicKey} onChange={e=>setPeerPublicKey(e.target.value)} placeholder="44-character public key" required maxLength={44}/></Field>
        </div>
        <button type="submit" disabled={busy||!routerId||!peerPublicKey}>Request tunnel address</button>
      </form>
      {entries.length?<div className="table-scroll" role="region" aria-label="Managed router enrollments" tabIndex={0}><table><thead><tr><th>Router</th><th>Allocated address</th><th>Approval</th><th>Actions</th></tr></thead><tbody>{entries.map(row=>{
        const r=routers.find(x=>String(x.id||x._id)===row.routerId);
        return <tr key={row.id}><td>{r?.name||'Removed router'}</td><td>{row.tunnelHost}/32</td><td>{row.status}</td><td><div className="network-actions">
        {row.status==='pending'&&r&&r.host!==row.tunnelHost&&<button className="secondary" disabled={busy} onClick={()=>act(async()=>{await api.put('/mikrotik/servers/'+row.routerId,{host:row.tunnelHost});await onRoutersChanged?.();},'Saved management address updated. Await platform approval.')}>Set saved address</button>}
        {row.status==='approved'&&r&&<button className="secondary" disabled={busy} onClick={()=>act(async()=>{await api.post('/mikrotik/servers/'+row.routerId+'/test',{});},'Connection verified.')}>Test {r.name}</button>}
        {row.origin==='enrollment'&&row.status!=='revoked'&&<button className="secondary" disabled={busy} onClick={()=>setRevoke(row)}>Revoke</button>}</div></td></tr>;
      })}</tbody></table></div>:<p className="empty-state">No managed enrollments yet. Save a WireGuard router on port 8728 first.</p>}
    </>}
    <Modal open={!!revoke} title="Revoke managed router" onClose={()=>{if(!busy)setRevoke(null);}}><p>This stops the approved connection and removes the managed peer after the gateway reconciles. The assigned address remains reserved.</p><div className="form-actions"><button disabled={busy} onClick={()=>act(async()=>{const {data}=await api.post('/network/wireguard/managed/enrollments/'+revoke.id+'/revoke',{});setRevoke(null);return data;},data=>data?.reconciliation==='unconfirmed'?'Enrollment revoked. Gateway removal notification unconfirmed; contact platform support.':data?.reconciliation==='queued'?'Enrollment revoked. Physical peer removal queued.':'Enrollment revoked.')}>Confirm revocation</button><button className="secondary" disabled={busy} onClick={()=>setRevoke(null)}>Cancel</button></div></Modal>
  </section>;
}
