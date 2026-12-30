import React,{useState} from 'react';
import {api} from '../lib/apiClient';
import {Modal} from './ui/Modal';
export default function LocalPppReconciliation({assignment,onClose,onConfirmed}){
 const [review,setReview]=useState(null),[latest,setLatest]=useState(null),[confirm,setConfirm]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const path='/network/assignments/'+assignment._id+'/local-reconciliation';
 const run=async(action)=>{setBusy(true);setError('');try{await action();}catch(e){setError(e.response?.data?.error||'Request not confirmed. Check recorded operation status before reviewing again.');}finally{setBusy(false);}};
 return <Modal open title="Review one existing local PPPoE account" onClose={()=>{if(!busy)onClose();}}>
 <p>Recheck {assignment.username} against current verified billing and its exact existing router object and profile. No new credentials or other accounts are changed. Only an exact matching reviewed work record may be acknowledged after verified confirmation; old queue entries are never replayed.</p>
 {error&&<p role="alert">{error}</p>}
 {latest&&<p role="status">Last dedicated operation: {latest.status}. {latest.networkWorkCompleted?'Exact network work confirmed. ':''}{latest.accessWorkCompleted?'Exact access generation confirmed. ':''}Router confirmation is not proof of internet connectivity.</p>}
 {!review?<div className="form-actions"><button disabled={busy} onClick={()=>run(async()=>{const {data}=await api.post(path+'/review',{});setReview(data);})}>Review exact account</button><button className="secondary" disabled={busy} onClick={()=>run(async()=>{const {data}=await api.get(path);setLatest(data.latest||{status:'none recorded'});})}>Check last operation</button></div>:<>
 <dl><dt>Account</dt><dd>{review.username}</dd><dt>Existing profile / rate</dt><dd>{review.profile} / {review.rateLimit}</dd><dt>Verified payment through</dt><dd>{review.paidThrough?new Date(review.paidThrough).toLocaleString():'No current verified full-payment entitlement'}</dd><dt>Current router state</dt><dd>{review.routerDisabled?'Disabled':'Enabled'}; ownership {review.ownershipMarked?'marked':'requires adoption'}</dd><dt>Previously queued work</dt><dd>{review.networkWorkWillConfirm?'Exact matching network record can be confirmed.':'No matching network record eligible for confirmation.'} {review.accessWorkWillConfirm?'Exact access generation can be confirmed.':'No customer-wide access generation eligible for confirmation.'}</dd><dt>Requested verified result</dt><dd>{review.desiredState==='present'?'Enable / retain access':'Suspend / remove exact active sessions'}</dd></dl>
 <p>This one-use review expires at {new Date(review.expiresAt).toLocaleTimeString()}. Type the exact username to confirm. A failed or uncertain operation will not retry automatically.</p>
 <label>Confirm username<input value={confirm} onChange={e=>setConfirm(e.target.value)} autoComplete="off"/></label>
 <div className="form-actions"><button disabled={busy||confirm!==review.username} onClick={()=>run(async()=>{const {data}=await api.post(path+'/execute',{reviewId:review.reviewId,confirmUsername:confirm},{timeout:150000});onConfirmed(data);})}>Execute reviewed reconciliation</button><button className="secondary" disabled={busy} onClick={()=>{setReview(null);setConfirm('');}}>Discard review</button></div>
 </>}
 </Modal>;
}
