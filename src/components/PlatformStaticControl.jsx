import React,{useState} from 'react';
import {platformApi} from '../lib/apiClient';
export default function PlatformStaticControl(){
 const [tenantId,setTenant]=useState(''),[routerId,setRouter]=useState(''),[result,setResult]=useState(null),[verified,setVerified]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const exact=/^[a-f0-9]{24}$/;
 const run=async fn=>{setBusy(true);setError('');try{await fn();}catch(e){setError(e.response?.data?.error||'Router control request not confirmed');}finally{setBusy(false);}};
 const path='/static-control';
 const refresh=async()=>{const {data}=await platformApi.get(path,{params:{tenantId,routerId}});setResult(data);setVerified(false);};
 return <section className="workspace-card"><h2>Static IPv4 router control</h2><p>Approve one exact router's management capability, independently of tunnel enrollment. An approved route or an API login does not itself authorize writes. A tenant owner must still review each account before reconciliation.</p>
 <label>Static workspace ID<input value={tenantId} disabled={busy} onChange={e=>{setTenant(e.target.value);setResult(null);setVerified(false);}}/></label>
 <label>Static router ID<input value={routerId} disabled={busy} onChange={e=>{setRouter(e.target.value);setResult(null);setVerified(false);}}/></label>
 <button disabled={busy||!exact.test(tenantId)||!exact.test(routerId)} onClick={()=>run(refresh)}>Review static router control</button>
 {error&&<p role="alert">{error}</p>}
 {result&&<>
 <p>{result.transport?result.transport.type+' private route · '+result.transport.tunnelHost:'No eligible private write transport'}. {result.current?'Current control approval':result.grant&&!result.grant.revokedAt?'Approval stale; revoke before renewing':'No active control approval'}.</p>
 {result.grant&&!result.grant.revokedAt?<button className="secondary" disabled={busy} onClick={()=>run(async()=>{await platformApi.post(path+'/revoke',{tenantId,routerId});await refresh();})}>Revoke static router control</button>:result.transport&&<>
 <label><input type="checkbox" checked={verified} onChange={e=>setVerified(e.target.checked)}/>I separately verified this ISP router identity and its restricted, dedicated API account has the minimum permissions needed for static queue and scoped firewall management. I also verified the supported routed IPv4-only subscriber topology, anti-spoofing and no alternate forwarding bypass in an isolated lab. RouterOS write permissions can be broad; the application restricts commands, and credentials must be provisioned outside this form.</label>
 <button disabled={busy||!verified} onClick={()=>run(async()=>{await platformApi.post(path+'/approve',{tenantId,routerId,confirmHost:result.transport.tunnelHost,confirmTransport:result.transport.type,confirmCapability:true});await refresh();})}>Approve exact static router control</button>
 </>}
 </>}
 </section>;
}
