'use strict';
const { managedModeEnabled } = require('./managedWireGuardRelay');
function enabled(env=process.env){
  return managedModeEnabled(env)&&env.WG_MANAGED_ENROLLMENT_ENABLED==='true'&&env.WG_MANAGED_WAKE_ENABLED==='true';
}
// Delivery is not peer confirmation. A failed wake does not roll back an
// already committed approval/revocation; the gateway's boot/recovery check
// or a platform-only explicit retry will reconcile the authoritative state.
async function signal({env=process.env,transport,log=console}={}){
  if(!enabled(env))return 'disabled';
  try{
    const notify=transport||require('../utils/wireguardSshRelay').probeManagedTransport;
    const result=await notify({env,wake:true});
    const queued=result.ok===true&&result.code==='WG_MANAGED_WAKE_QUEUED';
    if(!queued)log.warn('Managed enrollment wake unconfirmed');
    return queued?'queued':'unconfirmed';
  }catch{
    log.warn('Managed enrollment wake unconfirmed');
    return 'unconfirmed';
  }
}
async function forRouter(tenantId,routerId,{env=process.env,Route,notify=signal}={}){
  if(!enabled(env))return 'disabled';
  try{
    const model=Route||require('../models/ManagedWireGuardRoute');
    if(!await model.exists({tenantId,routerId,origin:'enrollment',enabled:true,revokedAt:null}))return 'not_required';
    return await notify({env});
  }catch{return 'unconfirmed';}
}
module.exports={enabled,signal,forRouter};
