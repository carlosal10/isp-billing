import React,{useCallback,useEffect,useState,useRef} from 'react';
import {useSearchParams} from 'react-router-dom';
import {platformApi} from '../lib/apiClient';
import {Modal} from '../components/ui/Modal';

export default function PlatformManagedRadius(){
 const [params]=useSearchParams();
 const loadId=useRef(0);
 const [tenantId,setTenantId]=useState(params.get('tenantId')||'');
 const [routerId,setRouterId]=useState(''),[radiusServerId,setRadiusServerId]=useState(''),[assignmentId,setAssignmentId]=useState('');
 const [items,setItems]=useState([]),[options,setOptions]=useState(null),[error,setError]=useState(''),[message,setMessage]=useState('');
 const [busy,setBusy]=useState(false),[password,setPassword]=useState(''),[review,setReview]=useState(null),[handoff,setHandoff]=useState(null),[legacyApproved,setLegacyApproved]=useState(false);
 const [cutoverUsername,setCutoverUsername]=useState(''),[cutoverApproved,setCutoverApproved]=useState(false),[cutoverStatus,setCutoverStatus]=useState(null),[cutoverUncertain,setCutoverUncertain]=useState(false),[clock,setClock]=useState(Date.now());
 useEffect(()=>{if(!review?.plan?.legacyReview&&!review?.plan?.coordinatedReview)return;const timer=setInterval(()=>setClock(Date.now()),1000);return()=>clearInterval(timer);},[review]);
 const load=useCallback(async()=>{
  const request=++loadId.current;
  if(!/^[a-f0-9]{24}$/.test(tenantId)){setBusy(false);return;}
  setBusy(true);setError('');
  try{
   const [bindings,candidates]=await Promise.all([platformApi.get('/managed-radius',{params:{tenantId}}),platformApi.get('/managed-radius/candidates',{params:{tenantId}})]);
   if(request===loadId.current){setItems(bindings.data.items||[]);setOptions(candidates.data);}
  }catch(e){if(request===loadId.current){setItems([]);setOptions(null);setError(e.response?.status===404?'Managed RADIUS synchronization is disabled. Existing services are unchanged.':'Unable to load the selected ISP configuration.');}}
  finally{if(request===loadId.current)setBusy(false);}
 },[tenantId]);
 useEffect(()=>{load();},[load]);
 useEffect(()=>{setCutoverStatus(null);setCutoverUncertain(false);},[tenantId,routerId,radiusServerId,assignmentId]);
 const chosen=options?.assignments?.find(a=>a._id===assignmentId);
 const eligible=chosen&&chosen.routerId===routerId;
 const selectedRouter=options?.routers?.find(r=>r._id===routerId);
 const availableServers=(options?.servers||[]).filter(r=>!r.managedRouterId||String(r.managedRouterId)===routerId);
 const hasManagedServer=availableServers.some(r=>String(r.managedRouterId)===routerId);
 const routerBinding=items.find(b=>String(b.tenantId)===tenantId&&String(b.routerId)===routerId&&!b.revokedAt);
 const extensionBinding=routerBinding?.enabled&&!routerBinding.retiring&&String(routerBinding.radiusServerId)===radiusServerId?routerBinding:null;
 const coordinated=options?.coordinatedCutoverEnabled===true;
 const coordinatedExpired=coordinated&&review?.type==='extend'&&(!review.plan.coordinatedReview||clock>=new Date(review.plan.coordinatedReview.expiresAt).getTime()-150000);
 const legacyExpired=!!(review?.plan?.legacyReview&&password.length<8&&clock>=new Date(review.plan.legacyReview.expiresAt).getTime()-(coordinated?150000:0));
 async function inspectCutover(selection){
  setBusy(true);setError('');
  try{
   const {data}=await platformApi.get('/managed-radius/'+selection.bindingId+'/cutover-status',{params:{tenantId:selection.tenantId,assignmentId:selection.assignmentId}});
   setCutoverStatus(data);
   setCutoverUncertain(previous=>data.cutover?.status?['running','uncertain'].includes(data.cutover.status):previous);
   return data;
  }catch{setError('Cutover status unavailable. Do not repeat the cutover or restore blindly.');}
  finally{setBusy(false);}
 }
 const currentSelection=extensionBinding?{tenantId,routerId,radiusServerId,assignmentId,bindingId:extensionBinding._id}:null;
 async function reviewExtension(){
  setCutoverUsername('');setCutoverApproved(false);setClock(Date.now());
  setBusy(true);setError('');setMessage('');setLegacyApproved(false);
  const selection={tenantId,routerId,radiusServerId,assignmentId,bindingId:extensionBinding._id};
  try{
   const {data}=await platformApi.get('/managed-radius/'+selection.bindingId+'/extension-plan',{params:{tenantId,assignmentId,radiusServerId}});
   setReview({type:'extend',selection,plan:data});
  }catch(e){setError(e.response?.data?.error||'Unable to confirm paid migration eligibility. Do not change the local account.');}
  finally{setBusy(false);}
 }
 async function execute(){
  setBusy(true);setError('');setMessage('');
  try{
   if(review.type==='register'){
    const {data}=await platformApi.post('/managed-radius/register-server',{tenantId,routerId,confirmRouterId:routerId,sharedSecret:password});
    setRadiusServerId(data.item._id);
    setMessage('Private RADIUS server registered. No router, subscriber or authorization state changed.');
   }else if(review.type==='prepare'){
    await platformApi.post('/managed-radius/prepare-migration',{tenantId,assignmentId,radiusServerId,password,confirmAssignmentId:assignmentId});
    setMessage('Existing subscriber prepared. No RADIUS authorization is enabled.');
   }else if(review.type==='extend'){
    const s=review.selection,p=review.plan;
    const payload={tenantId:s.tenantId,assignmentId:s.assignmentId,radiusServerId:s.radiusServerId,password,confirmBindingId:s.bindingId,confirmAssignmentId:s.assignmentId,confirmExistingPassword:true,...(legacyApproved?{confirmLegacyCompatibility:true,legacyReviewProof:p.legacyReview?.proof}:{}),revision:p.revision,desiredGeneration:p.desiredGeneration,accessRevision:p.accessRevision,credentialVersion:p.credentialVersion,confirmUsername:p.username,confirmStoredProfile:p.storedProfile,confirmProfile:p.profile,confirmRouterObjectId:p.routerObjectId,confirmRateLimit:p.rateLimit,confirmValidUntil:p.validUntil,confirmPlanId:p.planId};
    if(coordinated){
     const {data}=await platformApi.post('/managed-radius/'+s.bindingId+'/extend',{...payload,confirmCutover:true,confirmCutoverUsername:cutoverUsername,cutoverReviewProof:p.coordinatedReview.proof},{timeout:260000});
     if(data.status==='restored')setMessage('Cutover did not commit. Exact local account configuration restored; verify subscriber connectivity.');
     else if(data.status==='committed')setMessage('Single assignment committed to RADIUS. Wait for policy cache and verify actual router session; backup remains disabled.');
     else throw Error('Unexpected cutover status');
    }else{
     await platformApi.post('/managed-radius/'+s.bindingId+'/extend',payload);
     setMessage('Single confirmed assignment added to approved RADIUS cohort. Wait for policy cache and router confirmation; local recovery remains disabled.');
    }
   }else if(review.type==='recover'){
    const s=review.selection;
    await platformApi.post('/managed-radius/'+s.bindingId+'/cutover-recover',{tenantId:s.tenantId,assignmentId:s.assignmentId,confirmUsername:cutoverUsername,confirmRecovery:true},{timeout:140000});
    setMessage('Exact local recovery configuration confirmed. Verify subscriber reconnect; no RADIUS authorization was added.');
    setCutoverUncertain(false);setCutoverStatus(null);
   }else if(review.type==='stage'){
    const {data}=await platformApi.post('/managed-radius/stage',{tenantId,routerId,radiusServerId,assignmentIds:[assignmentId]});
    setHandoff({binding:data.binding,credentials:data.privateGatewayCredentials});
    setMessage('Binding staged and disabled. Complete private gateway setup before activation.');
   }else if(review.type==='activate'){
    await platformApi.post('/managed-radius/'+review.binding._id+'/activate',{confirmBindingId:review.binding._id});
    setMessage('Binding activated; wait for cache and router confirmation.');
   }
   setReview(null);setPassword('');setLegacyApproved(false);setCutoverUsername('');setCutoverApproved(false);await load();
  }catch(e){
   setError(e.response?.data?.error||'Operation not confirmed. Check the current configuration.');
   if((review.type==='extend'&&coordinated)||review.type==='recover'){
    setReview(null);setCutoverUncertain(true);const current=await inspectCutover(review.selection);
    if(current)setError(e.response?.data?.error||'Operation not confirmed. Use the recorded status before taking any further action.');
   }
  }
  finally{setBusy(false);setPassword('');}
 }
 function download(){
  if(!handoff)return;
  const file=new Blob([JSON.stringify({bindingId:handoff.binding._id,tenantId:handoff.binding.tenantId,routerId:handoff.binding.routerId,radiusServerId:handoff.binding.radiusServerId,sourceIp:handoff.binding.sourceIp,...handoff.credentials},null,2)],{type:'application/json'});
  const url=URL.createObjectURL(file);const link=document.createElement('a');
  link.href=url;link.download='swiftbridge-radius-private-gateway.json';link.click();URL.revokeObjectURL(url);setHandoff(null);
  setMessage('Private gateway credential file downloaded once. Transfer securely and remove the downloaded copy after installation.');
 }
 return <main className="workspace-page">
  <header className="workspace-header"><div><span className="eyebrow">PLATFORM OWNER · SHARED INFRASTRUCTURE</span><h1>Managed RADIUS</h1><p>Authorize approved router and subscriber identities from verified billing, with local PPPoE recovery retained.</p></div><button className="secondary" onClick={load} disabled={busy}>Refresh</button></header>
  {error&&<p role="alert" className="notice error">{error}</p>}{message&&<p role="status" className="notice">{message}</p>}
  <section className="workspace-card"><h2>Select ISP workspace</h2><p>Open Managed RADIUS for an ISP from the ISP workspaces directory, or enter its exact workspace ID.</p>
   <label>Workspace ID <input disabled={busy||!!review} value={tenantId} onChange={e=>{setTenantId(e.target.value.trim());setRouterId('');setRadiusServerId('');setAssignmentId('');setHandoff(null);setOptions(null);setItems([]);}}/></label>
  </section>
  {options&&<section className="workspace-card"><h2>Controlled subscriber migration</h2><p>One existing subscriber at a time. For an existing binding, review the paid account before any router change. Preserve the existing password and exact disabled recovery account. Do not create a payment for testing in a live ISP.</p>
   <div className="managed-radius-form"><label>Router <select disabled={busy||!!review} value={routerId} onChange={e=>{setRouterId(e.target.value);setAssignmentId('');setRadiusServerId('');}}><option value="">Select router</option>{options.routers.map(r=><option key={r._id} value={r._id}>{r.name} · {r.host}</option>)}</select></label>
   <label>Private RADIUS server <select disabled={busy||!!review} value={radiusServerId} onChange={e=>setRadiusServerId(e.target.value)}><option value="">Select RADIUS server</option>{availableServers.map(r=><option key={r._id} value={r._id}>{r.managedRouterId?'Platform gateway':r.name} · {r.host}</option>)}</select></label>
   {selectedRouter&&!hasManagedServer&&<div><p>Register an already configured private RADIUS service for this router. The approved WireGuard hub and standard UDP ports are selected by the server, not supplied manually.</p><button type="button" disabled={busy||!options.migrationEnabled} onClick={()=>setReview({type:'register'})}>Review RADIUS server registration</button></div>}
   <label>Subscriber <select disabled={busy||!!review} value={assignmentId} onChange={e=>setAssignmentId(e.target.value)}><option value="">Select existing assignment</option>{options.assignments.filter(a=>a.routerId===routerId).map(a=><option key={a._id} value={a._id}>{a.username} · {a.authenticationMode} · {a.status}</option>)}</select></label></div>
   {eligible&&chosen.authenticationMode==='local'&&!routerBinding&&<><p>Expected disabled recovery account: <code>sb-recovery-{chosen._id}</code>. Preserve the original PPPoE password privately.</p><button disabled={busy||!radiusServerId||!options.migrationEnabled} onClick={()=>setReview({type:'prepare'})}>Review migration preparation</button></>}
   {eligible&&chosen.authenticationMode==='local'&&routerBinding&&<><p>Existing binding: review the eligibility of one fully paid subscriber before making any router changes. The same username, password and profile must be preserved.</p><button disabled={busy||!extensionBinding||!options.migrationEnabled||!options.extensionEnabled||cutoverUncertain||['running','uncertain'].includes(chosen.radiusCutover?.status)} onClick={reviewExtension}>Review paid cohort extension</button></>}
   {eligible&&extensionBinding&&(coordinated||chosen.radiusCutover?.status||cutoverUncertain)&&<div>
    <button type="button" className="secondary" disabled={busy} onClick={()=>inspectCutover(currentSelection)}>Check exact cutover status</button>
    {cutoverStatus&&<p role="status">Recorded mode: {cutoverStatus.authenticationMode}; cohort approval: {cutoverStatus.approved?'yes':'no'}; cutover: {cutoverStatus.cutover?.status||'not started'}. This is not a live connectivity check.</p>}
    {cutoverStatus?.cutover?.recoveryReviewAvailable&&coordinated&&<button type="button" disabled={busy} onClick={()=>{setCutoverUsername('');setCutoverApproved(false);setReview({type:'recover',selection:currentSelection,username:cutoverStatus.username});}}>Review exact local recovery</button>}
   </div>}
   {eligible&&chosen.authenticationMode==='radius'&&!routerBinding&&<button disabled={busy||!radiusServerId||String(chosen.radiusServerId)!==radiusServerId} onClick={()=>setReview({type:'stage'})}>Review binding staging</button>}
  </section>}
  <section className="workspace-card"><h2>Platform RADIUS bindings</h2>
   {items.length?<div className="table-scroll" role="region" aria-label="Managed RADIUS bindings" tabIndex={0}><table><thead><tr><th>Router address</th><th>State</th><th>Policy confirmation</th><th>Action</th></tr></thead><tbody>
   {items.map(b=><tr key={b._id}><td>{b.sourceIp}</td><td>{b.retiring?'Retiring':b.enabled?'Authorized binding':'Staged, disabled'}</td><td>{b.lastCacheAckAt?new Date(b.lastCacheAckAt).toLocaleString():'Not confirmed'}</td><td>{!b.enabled&&!b.revokedAt&&<button disabled={busy||!b.gatewayReadyAt||Date.now()-new Date(b.gatewayReadyAt).getTime()>600000} onClick={()=>setReview({type:'activate',binding:b})}>Review activation</button>}</td></tr>)}
   </tbody></table></div>:<p>No bindings loaded.</p>}
  </section>
  <Modal open={!!review} title={review?.type==='register'?'Register existing private RADIUS server':review?.type==='prepare'?'Prepare exact existing PPPoE assignment':review?.type==='extend'?'Extend one paid subscriber':review?.type==='recover'?'Recover exact local account':review?.type==='stage'?'Stage disabled gateway binding':'Activate approved cohort'} onClose={()=>{if(!busy){setReview(null);setPassword('');setLegacyApproved(false);}}}>
   {review?.type==='register'&&<><p>Register the existing private service for {selectedRouter?.name}. This stores the existing router-to-RADIUS shared secret encrypted; it does not change the router, authorize a subscriber, or create a binding.</p><label>Existing RADIUS shared secret <input type="password" autoComplete="off" value={password} onChange={e=>setPassword(e.target.value)}/></label></>}
   {review?.type==='prepare'&&<><p>Confirm the named backup is disabled and the original session is absent. This saves the existing credential encrypted; it does not enable service.</p><label>Existing PPPoE password <input type="password" value={password} autoComplete="off" onChange={e=>setPassword(e.target.value)}/></label></>}
   {review?.type==='extend'&&<><p>Verified paid through {new Date(review.plan.paidThrough).toLocaleString()}. Username: <strong>{review.plan.username}</strong>; verified live profile: {review.plan.profile}; plan rate: {review.plan.rateLimit}.</p>{review.plan.storedProfile!==review.plan.profile&&<p>Stored linked profile: <strong>{review.plan.storedProfile}</strong>. The verified live profile <strong>{review.plan.profile}</strong> matches billing and will be preserved at confirmed migration; nothing has changed yet.</p>}<p>Router object: <code>{review.plan.routerObjectId}</code>.</p>{coordinated?<><p>Keep the local account enabled. The server will recheck entitlement, private router approval and the exact session before renaming the original to <code>{review.plan.backupName}</code> and disconnecting only this account. A refused pre-commit cutover may restore the exact paid account; an uncertain commit requires an explicit recovery review. No password reset.</p>{review.plan.coordinatedReview&&<p>Reviewed CPE: <strong>{review.plan.coordinatedReview.callerId}</strong>. Cutover review expires {new Date(review.plan.coordinatedReview.expiresAt).toLocaleTimeString()}.</p>}<label><input type="checkbox" checked={cutoverApproved} onChange={e=>setCutoverApproved(e.target.checked)}/> Approve this subscriber's brief cutover</label><label>Confirm exact username <input value={cutoverUsername} onChange={e=>setCutoverUsername(e.target.value)}/></label></>:<p>Do not proceed unless you have approved this subscriber's brief cutover. Keep this exact review open. Preserve the original local secret and its password, disable it and rename it to <code>{review.plan.backupName}</code>, then disconnect only the original session. The server independently checks the disabled owned backup and absent original/session.</p>}<p>Confirm that you are entering the existing password, not resetting it. A payment or review change will block the extension. A pending policy generation does not prove the subscriber is online.</p>{review.plan.legacyReview&&<div><p>Legacy 5–7 character compatibility requires explicit approval for this existing credential only. Verified active CPE MAC: <strong>{review.plan.legacyReview.callerId}</strong>. Review expires {new Date(review.plan.legacyReview.expiresAt).toLocaleTimeString()}. This MAC will be required on the private RADIUS gateway; it is not a second cryptographic factor.</p><label><input type="checkbox" checked={legacyApproved} onChange={e=>setLegacyApproved(e.target.checked)}/> Approve existing legacy password for this exact verified CPE</label></div>}<label>Existing PPPoE password <input type="password" value={password} autoComplete="off" onChange={e=>setPassword(e.target.value)}/></label></>}
   {(legacyExpired||coordinatedExpired)&&<p role="alert">The review expired or has too little time left. Keep the subscriber local and obtain a fresh review.</p>}
   {review?.type==='recover'&&<><p>Explicitly recover only {review.username} if a fresh paid entitlement, absent RADIUS approval, exact recovery object and router grant are independently verified. Never restore when a RADIUS commit is confirmed.</p><label><input type="checkbox" checked={cutoverApproved} onChange={e=>setCutoverApproved(e.target.checked)}/> Approve exact local recovery</label><label>Confirm exact username <input value={cutoverUsername} onChange={e=>setCutoverUsername(e.target.value)}/></label></>}
   {review?.type==='stage'&&<p>This reserves a disabled binding for the selected subscriber and generates private one-time gateway credentials.</p>}
   {review?.type==='activate'&&<p>Activate only this staged binding at {review.binding.sourceIp}. The server verifies readiness and rejects a matching local secret or active session.</p>}
   <div className="form-actions"><button disabled={busy||legacyExpired||coordinatedExpired||review?.type==='extend'&&coordinated&&(!cutoverApproved||cutoverUsername!==review.plan.username)||review?.type==='recover'&&(!cutoverApproved||cutoverUsername!==review.username)||['prepare','register','extend'].includes(review?.type)&&!password||review?.type==='extend'&&password.length<8&&(!legacyApproved||!review.plan.legacyReview||password.length<5)||review?.type==='extend'&&password.length>=8&&legacyApproved} onClick={execute}>Confirm {review?.type==='register'?'registration':review?.type==='prepare'?'preparation':review?.type==='extend'?(coordinated?'coordinated cutover':'single paid extension'):review?.type==='recover'?'exact local recovery':review?.type==='stage'?'staging':'activation'}</button><button className="secondary" disabled={busy} onClick={()=>{setReview(null);setPassword('');setLegacyApproved(false);}}>Cancel</button></div>
  </Modal>
  <Modal open={!!handoff} title="Private gateway credential handoff" onClose={()=>setHandoff(null)}><p>Download once and install privately on the approved gateway. These credentials authorize only the staged binding. Never share this file in chat.</p><button onClick={download}>Download private gateway credentials</button><button className="secondary" onClick={()=>setHandoff(null)}>Close without downloading</button></Modal>
 </main>
}
