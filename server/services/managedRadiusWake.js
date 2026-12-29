'use strict';
const {managedModeEnabled,id}=require('./managedWireGuardRelay');
function enabled(env=process.env){return managedModeEnabled(env)&&env.MANAGED_RADIUS_SYNC_ENABLED==='true'&&env.MANAGED_RADIUS_WAKE_ENABLED==='true';}
async function notify(bindingId,{env=process.env,transport,log=console}={}){
 if(!enabled(env)||!id(bindingId))return 'disabled';
 try{
  const probe=transport||require('../utils/wireguardSshRelay').probeManagedTransport;
  const result=await probe({env,radiusBinding:String(bindingId)});
  if(result.ok===true&&result.code==='WG_RADIUS_WAKE_QUEUED')return 'queued';
 }catch{}
 log.warn('Managed RADIUS wake unconfirmed; durable payment intent retained');
 return 'unconfirmed';
}
module.exports={enabled,notify};
