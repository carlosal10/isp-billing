import React,{useEffect,useState} from 'react';
import {api} from '../lib/apiClient';
import './StaticIpSetupModal.css';
export default function StaticIpSetupModal({isOpen=false,onClose,standalone=false}){
 const visible=standalone||isOpen;
 const [routers,setRouters]=useState([]),[routerId,setRouterId]=useState(''),[snapshot,setSnapshot]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{if(!visible)return;let active=true;api.get('/mikrotik/servers').then(({data})=>{if(active)setRouters(data?.servers||[]);}).catch(()=>{if(active)setError('Unable to load workspace routers.');});return()=>{active=false;};},[visible]);
 const inspect=async()=>{setBusy(true);setError('');setSnapshot(null);try{const {data}=await api.get('/static/detect',{params:{routerId},timeout:90000});if(data?.snapshot?.routerId!==routerId)throw Error('Router selection changed');setSnapshot(data.snapshot);}catch(e){setError(e.response?.data?.error||'Complete router inventory unavailable; no changes made.');}finally{setBusy(false);}};
 if(!visible)return null;
 return <section className="workspace-card"><h2>Static IP inspection</h2>{!standalone&&<button onClick={onClose}>Close</button>}
 <p>Read-only inventory. Bulk bootstrap, allow-list seeding, adoption, enforcement and cleanup are disabled because they can affect unrelated clients. Use Subscriber connectivity to review one exact existing static service.</p>
 <label>Router<select value={routerId} disabled={busy} onChange={e=>{setRouterId(e.target.value);setSnapshot(null);setError('');}}><option value="">Select exact router</option>{routers.map(r=><option key={r._id||r.id} value={r._id||r.id}>{r.name}</option>)}</select></label>
 <button disabled={!routerId||busy} onClick={inspect}>{busy?'Inspecting…':'Inspect selected router'}</button>
 {error&&<p role="alert">{error}</p>}
 {snapshot&&<>
 <h3>Routed interfaces</h3><ul>{snapshot.segments.map((s,i)=><li key={i}>{s.name} · {s.lanCidr}</li>)}</ul>
 <h3>Existing queues (not confirmed access)</h3><ul>{snapshot.simpleQueues.map((q,i)=><li key={i}>{q.name} · {q.target} · {q.maxLimit||'Rate unrecorded'}{q.disabled?' · Disabled queue':''}</li>)}</ul>
 <h3>ARP bindings (not proof of live access)</h3><ul>{snapshot.arpBindings.map((a,i)=><li key={i}>{a.address} · {a.mac} · {a.interface} · {a.permanent?'Permanent':'Dynamic or unknown'}</li>)}</ul>
 <p>Legacy allow entries: {snapshot.lists.STATIC_ALLOW.length}; block entries: {snapshot.lists.STATIC_BLOCK.length}; unknown-source observations: {snapshot.lists.UNKNOWN_SOURCES.length}. No list was changed.</p>
 </>}
 </section>;
}
