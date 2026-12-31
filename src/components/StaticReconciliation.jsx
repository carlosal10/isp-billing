import React,{useState} from 'react';
import {api} from '../lib/apiClient';
import {Modal} from './ui/Modal';
export default function StaticReconciliation({assignment,onClose,onConfirmed}){
 const identity=assignment.staticIdentity||{};
 const [queueName,setQueue]=useState(identity.queueName||''),[segment,setSegment]=useState(identity.segment||''),[macAddress,setMac]=useState(identity.macAddress||assignment.macAddress||'');
 const [review,setReview]=useState(null),[latest,setLatest]=useState(null),[confirm,setConfirm]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const path='/network/assignments/'+assignment._id+'/static-reconciliation';
 const input={queueName,segment,macAddress};
 const run=async fn=>{setBusy(true);setError('');try{await fn();}catch(e){setError(e.response?.data?.error||'Request not confirmed. Check recorded operation before retrying.');}finally{setBusy(false);}};
 return <Modal open title="Review one existing static IPv4 service" onClose={()=>{if(!busy)onClose();}}>
 <p>Existing address {assignment.ipAddress}. Use the exact queue name, routed interface and permanent ARP device MAC shown by Static IP inspection. This workflow never creates a new queue, changes its rate, assigns an IP, adds ARP/DHCP entries or releases an addressed service.</p>
 {error&&<p role="alert">{error}</p>}
 {latest&&<p role="status">Last review: {latest.status}. {latest.networkWorkCompleted?'Exact network work acknowledged. ':''}{latest.accessWorkCompleted?'Exact access generation acknowledged. ':''}Router configuration confirmation is not proof of internet connectivity.</p>}
 {!review?<><label>Existing queue name<input value={queueName} disabled={busy||!!identity.queueId} onChange={e=>setQueue(e.target.value)}/></label>
 <label>Routed subscriber interface<input value={segment} disabled={busy||!!identity.queueId} onChange={e=>setSegment(e.target.value)}/></label>
 <label>Permanent ARP MAC<input value={macAddress} disabled={busy||!!identity.queueId} onChange={e=>setMac(e.target.value)} placeholder="AA:BB:CC:DD:EE:FF"/></label>
 <div className="form-actions"><button disabled={busy||!queueName||!segment||!macAddress} onClick={()=>run(async()=>{const {data}=await api.post(path+'/review',input,{timeout:120000});setReview(data);})}>Review exact static service</button><button disabled={busy} className="secondary" onClick={()=>run(async()=>{const {data}=await api.get(path);setLatest(data.latest||{status:'none recorded'});})}>Check last review</button></div></>:
 <>
 <dl><dt>Exact IP / device</dt><dd>{review.ipAddress} · {review.macAddress} · {review.segment}</dd><dt>Existing queue / normalized bit rate</dt><dd>{review.queueName} · {review.rateLimit}</dd><dt>Verified paid through</dt><dd>{review.paidThrough?new Date(review.paidThrough).toLocaleString():'No verified current full payment'}</dd><dt>Requested outcome</dt><dd>{review.desiredState==='suspended'?'Block exact subscriber in both directions':'Confirm paid access / remove only exact assignment billing blocks'}</dd><dt>Existing scoped block rules</dt><dd>{review.currentBlockCount}</dd><dt>Eligible queued work</dt><dd>{review.networkWorkWillConfirm?'Exact network record can be acknowledged. ':'Network record not eligible. '}{review.accessWorkWillConfirm?'Exact access generation can be acknowledged.':'Access generation not eligible.'}</dd></dl>
 <p>One-use review expires at {new Date(review.expiresAt).toLocaleTimeString()}. Confirm by typing the exact IP. If the router outcome is uncertain, no automatic retry occurs.</p>
 <label>Confirm subscriber IP<input value={confirm} onChange={e=>setConfirm(e.target.value)}/></label>
 <div className="form-actions"><button disabled={busy||confirm!==review.ipAddress} onClick={()=>run(async()=>{const {data}=await api.post(path+'/execute',{...input,reviewId:review.reviewId,confirmIp:confirm},{timeout:330000});onConfirmed(data);})}>Execute reviewed static reconciliation</button><button className="secondary" disabled={busy} onClick={()=>{setReview(null);setConfirm('');}}>Discard review</button></div>
 </>}
 </Modal>;
}
