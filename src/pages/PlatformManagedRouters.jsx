import React,{useCallback,useEffect,useState} from 'react';
import {platformApi} from '../lib/apiClient';
import {Modal} from '../components/ui/Modal';
import PlatformLocalPppControl from '../components/PlatformLocalPppControl';
import PlatformStaticControl from '../components/PlatformStaticControl';

export default function PlatformManagedRouters(){
 const [onDemand,setOnDemand]=useState(false);
 const [rows,setRows]=useState([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState(''),[selected,setSelected]=useState(null),[busy,setBusy]=useState(false);
 const load=useCallback(async()=>{
   setLoading(true);setError('');
   try{const {data}=await platformApi.get('/managed-wireguard/routes/pending');setRows(data.bindings||[]);setOnDemand(data.onDemandEnabled===true);}
   catch(e){setRows([]);setOnDemand(false);setError(e.response?.status===404?'Managed relay is not enabled.':e.response?.data?.error||'Unable to load pending enrollments.');}
   finally{setLoading(false);}
 },[]);
 useEffect(()=>{load();},[load]);
 async function approve(){
   setBusy(true);setError('');setMessage('');
   try{const {data}=await platformApi.post('/managed-wireguard/routes/'+selected._id+'/approve',{});setSelected(null);setMessage(data.reconciliation==='queued'?'Enrollment approved. Gateway reconciliation queued; test the router to confirm connectivity.':data.reconciliation==='unconfirmed'?'Enrollment approved, but gateway notification was not confirmed. Use Retry gateway reconciliation.':'Enrollment approved. The dedicated gateway will reconcile the peer.');await load();}
   catch(e){setError(e.response?.data?.error||'Unable to approve enrollment.');}
   finally{setBusy(false);}
 }
 async function reconcile(){
   setBusy(true);setError('');setMessage('');
   try{await platformApi.post('/managed-wireguard/routes/reconcile',{});setMessage('Gateway reconciliation queued. This does not confirm a router is connected.');}
   catch(e){setError(e.response?.data?.error||'Gateway notification did not complete. Retry later.');}
   finally{setBusy(false);}
 }
 return <main className="network-workspace"><header className="workspace-header"><div><h1>Managed router approvals</h1><p>Review pending tenant enrollments. Each approved router has a globally reserved tunnel address and public key.</p></div><div className="network-actions"><button className="secondary" onClick={load} disabled={loading||busy}>Refresh</button>{onDemand&&<button className="secondary" onClick={reconcile} disabled={loading||busy}>Retry gateway reconciliation</button>}</div></header>
 {error&&<p role="alert" className="notice error">{error}</p>}{message&&<p role="status" className="notice">{message}</p>}
 <section className="workspace-card"><h2>Pending enrollments</h2><p>Approval authorizes an independent gateway agent to create the peer; it does not prove the router is online. Review ISP ownership before approving.</p>
 {loading?<p role="status">Loading…</p>:rows.length?<div className="table-scroll" role="region" aria-label="Pending managed router enrollments" tabIndex={0}><table><thead><tr><th>Workspace</th><th>Router</th><th>Allocated address</th><th>Peer public key</th><th>Action</th></tr></thead><tbody>
 {rows.map(r=><tr key={r._id}><td>{r.tenantName||r.tenantId}<small>{r.tenantId}</small></td><td>{r.routerName||'Router unavailable'}<small>{r.routerHost||'No saved address'}</small></td><td>{r.tunnelHost}/32</td><td><code style={{overflowWrap:'anywhere'}}>{r.peerPublicKey}</code></td><td><button disabled={busy||r.routerHost!==r.tunnelHost} onClick={()=>setSelected(r)}>Review approval</button>{r.routerHost!==r.tunnelHost&&<small>Waiting for saved address</small>}</td></tr>)}
 </tbody></table></div>:!error?<p className="empty-state">No pending requests.</p>:null}</section>
 <PlatformLocalPppControl/>
 <PlatformStaticControl/>
 <Modal open={!!selected} title="Approve managed router" onClose={()=>{if(!busy)setSelected(null);}}><p>Confirm the ISP and router public key have been verified and the dedicated gateway is isolated between tenants. Approve {selected?.routerName} at {selected?.tunnelHost}?</p><div className="form-actions"><button disabled={busy} onClick={approve}>Approve enrollment</button><button className="secondary" disabled={busy} onClick={()=>setSelected(null)}>Cancel</button></div></Modal>
 </main>;
}
